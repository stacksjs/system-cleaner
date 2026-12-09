import type { SizeRecord } from '@system-cleaner/core'
import type { DiskEntry, ScanOptions, ScanResult } from './types'
import { spawn } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { measureTreeAsync, NEEDS_PORTABLE_SIZER } from '@system-cleaner/core'

const DEFAULT_MAX_DEPTH = 6
const DEFAULT_TIMEOUT_MS = 15_000

/**
 * How deep the JavaScript walk goes before `du` takes over.
 *
 * Three levels of a home directory is a few thousand `readdir` calls — under a
 * second — and it buys the two things the walk is actually for: the files
 * sitting near the top, and a wide set of independent subtrees to hand to
 * `du`. Everything below this is measured by `du`, which is both faster per
 * inode and, unlike this process, something we can run sixteen of at once.
 */
const DEFAULT_STRUCTURE_DEPTH = 3

/**
 * How many `du` processes run at once.
 *
 * Measured on a 294 GB home directory: one `du -x -d 3` took 233s, eight in
 * parallel over its second-level directories took 75s, and sixteen over its
 * third-level directories took 46s. The work is a stat per inode and it spends
 * nearly all of that in the kernel at ~1% CPU, so the only lever that moves is
 * how many of those waits overlap.
 */
const DEFAULT_CONCURRENCY = 16

/**
 * How often progress is reported, in milliseconds.
 *
 * Throttled by wallclock rather than entry count: entries are visited at wildly
 * different rates depending on the directory, so every-Nth-entry reporting goes
 * quiet exactly where the user most wants to see movement — and floods the pipe
 * where the walk is cheap.
 */
const PROGRESS_INTERVAL_MS = 250

/**
 * Cap on total entries (files + folders) processed in a single scan.
 * Prevents heap exhaustion on directories with millions of entries —
 * `timeoutMs` alone isn't enough because `readdirSync` loads each
 * directory's entries synchronously before the timer can fire.
 */
const DEFAULT_MAX_ENTRIES = 750_000

/**
 * Hard cap on children kept on each directory, and on directory nodes taken
 * from a single `du` run. `du -d 6` under a project directory reports every
 * package inside `node_modules`; the sizes are wanted, the tens of thousands
 * of nodes are not.
 */
const MAX_CHILDREN_PER_DIR = 5_000
const MAX_NODES_PER_MEASURE = 20_000

/**
 * How many frontier directories sharing the same `reportDepth` are passed to a
 * single `du` invocation. A home directory's depth-3 frontier routinely holds
 * 3,000+ folders; batching cuts subprocess spawns by ~16x while keeping each
 * `du` unit small enough that all 16 parallel workers stay saturated.
 */
const DU_BATCH_SIZE = 16
const DU_BATCH_ARG_BYTES = 32_768

/**
 * Directories reported whole and never descended into. Their size still
 * counts — `du` measures the whole subtree — but the tree does not carry a
 * node per package inside `node_modules`.
 */
const FOLDED_DIRS = new Set([
  'node_modules', '.git', '__pycache__', '.cache', 'vendor', 'DerivedData',
  '.Spotlight-V100', '.fseventsd', 'CachedData', 'GPUCache', 'ShaderCache',
  '.npm', '.bun', '.Trash', '.next', '.nuxt', '.turbo',
  '.parcel-cache', 'target', '.zig-cache', 'zig-cache', 'zig-out',
  '.gradle', 'Pods', '.dart_tool', '.venv',
  'venv', '.tox', '.mypy_cache', '.pytest_cache', 'dist', 'build',
  '.angular', '.svelte-kit', 'coverage', '.nyc_output', '.stx',

  // Cloud providers (iCloud Drive, Dropbox, OneDrive, Google Drive). Folded
  // rather than skipped, because whatever has actually been downloaded does
  // occupy the disk — and `du` reports allocated blocks, so a dataless
  // placeholder correctly counts as nothing while `lstat` would report its
  // full logical size.
  //
  // Recursing was worse than inaccurate: stat-ing a placeholder asks macOS to
  // materialise it, and a walk through iCloud blocked in the kernel for minutes
  // past the scan's own deadline. That is why Scan Disk could sit at
  // "Scanning disk…" until the request timed out.
  'CloudStorage', 'Mobile Documents',
])

const SYSTEM_SKIP = new Set([
  '.Spotlight-V100', '.fseventsd', '.vol', '.file',
  '.DocumentRevisions-V100', '.PKInstallSandboxManager', '.Trashes',
])

/** Smallest folder worth a node of its own, as a fraction of the whole scan. */
const PRUNE_FRACTION = 1 / 2000
/** …and never prune anything above this, however large the scan root is. */
const PRUNE_CEILING_BYTES = 2 * 1024 * 1024

/** A leftover this small is not worth its own arc. */
const REMAINDER_MIN_FRACTION = 0.01

const DU_BIN = fs.existsSync('/usr/bin/du') ? '/usr/bin/du' : 'du'

/**
 * `du -k` output as records, so the grafting code has one input shape.
 *
 * Lines are `<KiB>\t<path>`. A line killed mid-write is dropped rather than
 * half-parsed: `du` reports a directory only once everything under it is
 * counted, so a truncated run still yields complete subtrees for every line
 * that did arrive, and the partial last line is the only casualty.
 */
function parseDuRecords(output: string): SizeRecord[] {
  const records: SizeRecord[] = []
  for (const line of output.split('\n')) {
    if (!line) continue
    const tab = line.indexOf('\t')
    if (tab <= 0) continue
    const kib = Number.parseInt(line.slice(0, tab), 10)
    if (!Number.isFinite(kib)) continue
    records.push({ path: line.slice(tab + 1), bytes: kib * 1024 })
  }
  return records
}

interface Pending { entry: DiskEntry, depth: number }

/**
 * Scan a directory tree, building a size-annotated tree.
 *
 * Two phases, because measuring a home directory and describing its shape are
 * different jobs with different costs.
 *
 * **The walk** reads the top few levels itself. That is where the loose files
 * live, it is cheap, and it produces the list of subtrees the second phase
 * fans out over.
 *
 * **The measure** hands every directory the walk stopped at to `du`, several
 * at a time, and asks for sizes down to `maxDepth`. `du` is the same job in C
 * with none of the per-entry cost of `lstat` through a JavaScript boundary,
 * and running sixteen of them overlaps the kernel waits that dominate the
 * whole exercise.
 *
 * The property that matters is that a directory's size no longer depends on
 * whether the walk got to it. Walking a 294 GB home directory within any
 * budget a person will sit through is not possible — the previous version of
 * this scanner reached 39.9 GB of it in 45 seconds and reported that as the
 * total, with `~/Code` at 35 GB against its real 166 GB and `~/.local` at
 * 500 MB against its real 92 GB. Everything it had not reached read as zero,
 * so the chart was not merely incomplete: its proportions were false.
 *
 * Now a folder is either measured exactly or marked `unmeasured`, and the
 * result says how many of the latter there are.
 */
export async function scanDirectory(rootPath: string, options: ScanOptions = {}): Promise<ScanResult> {
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES
  const skipPatterns = options.skipPatterns ?? FOLDED_DIRS
  const structureDepth = Math.min(options.structureDepth ?? DEFAULT_STRUCTURE_DEPTH, maxDepth)
  const concurrency = Math.max(1, options.concurrency ?? DEFAULT_CONCURRENCY)

  const scanStart = Date.now()
  const deadline = scanStart + timeoutMs
  const onProgress = options.onProgress

  let nextProgressAt = (onProgress || options.onSnapshot) ? scanStart + PROGRESS_INTERVAL_MS : Number.POSITIVE_INFINITY
  let aborted = false
  let totalFiles = 0
  let totalFolders = 0
  let unreadableFolders = 0
  let measuredBytes = 0
  let currentPath = rootPath

  function report(now: number, dirPath: string): void {
    if (now < nextProgressAt) return
    currentPath = dirPath
    onProgress?.(totalFiles + totalFolders, dirPath, measuredBytes)
    // Schedule the next tick *after* the callback finishes so a slow write can
    // never turn the per-entry loop into an O(N^2) reporting storm.
    nextProgressAt = Date.now() + PROGRESS_INTERVAL_MS
  }

  const rootEntry: DiskEntry = {
    name: path.basename(rootPath) || '/',
    path: rootPath,
    sizeBytes: 0,
    isDirectory: true,
    children: [],
  }

  function publishSnapshot(): void {
    if (!options.onSnapshot) return
    // Project without mutating the in-flight tree. Bound the wire payload and
    // preserve omitted bytes in the parent, just as the final chart does.
    const sizes = new WeakMap<DiskEntry, number>()
    function knownSize(entry: DiskEntry, depth: number): number {
      const children = entry.children
      if (!entry.isDirectory || !children || children.length === 0) {
        sizes.set(entry, entry.sizeBytes)
        return entry.sizeBytes
      }
      // Snapshots only render 3 levels deep; once `du` has reported a deeper
      // subtree's own total, re-walking tens of thousands of grafted nodes
      // underneath it only burns CPU without changing any ancestor size.
      if (depth >= 3 && entry.sizeBytes > 0) {
        sizes.set(entry, entry.sizeBytes)
        return entry.sizeBytes
      }
      let sum = 0
      for (let i = 0; i < children.length; i++)
        sum += knownSize(children[i], depth + 1)
      const bytes = entry.sizeBytes > sum ? entry.sizeBytes : sum
      sizes.set(entry, bytes)
      return bytes
    }
    knownSize(rootEntry, 0)
    const rootKnown = sizes.get(rootEntry) ?? 0
    if (rootKnown > measuredBytes) measuredBytes = rootKnown
    function copy(entry: DiskEntry): DiskEntry {
      return { name: entry.name, path: entry.path, isDirectory: entry.isDirectory,
        sizeBytes: sizes.get(entry)!, aggregate: entry.aggregate, children: [] }
    }
    const snapshot = copy(rootEntry)
    const pending = [{ source: rootEntry, target: snapshot, depth: 0 }]
    let remaining = 1999
    for (let i = 0; i < pending.length && remaining > 0; i++) {
      const { source, target, depth } = pending[i]
      if (depth >= 3) continue
      const candidates = (source.children ?? []).filter(child => sizes.get(child)! > 0)
        .sort((a, b) => sizes.get(b)! - sizes.get(a)! || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
        .slice(0, depth === 0 ? 80 : 12)
      for (const child of candidates) {
        if (remaining-- <= 0) break
        const node = copy(child)
        target.children!.push(node)
        pending.push({ source: child, target: node, depth: depth + 1 })
      }
    }
    tidy(snapshot, Math.min(PRUNE_CEILING_BYTES, snapshot.sizeBytes * PRUNE_FRACTION), 0)
    options.onSnapshot(snapshot)
  }

  /**
   * Directories the walk stopped at, for `du` to size.
   *
   * The walk is breadth-first, and that is the whole point. Depth-first spends
   * its budget on whatever it happens to enter first: a scan of `~/Code` that
   * ran out of time inside `Code/Home` returned Home at 36 GB and every one of
   * its siblings at zero, so the chart said all the space was in one folder
   * when it simply had not looked anywhere else.
   */
  const toMeasure: Pending[] = []
  const queue: Pending[] = [{ entry: rootEntry, depth: 0 }]
  let head = 0

  while (head < queue.length) {
    const { entry: parent, depth } = queue[head]
    head++

    const now = Date.now()
    if (now > deadline || totalFiles + totalFolders > maxEntries) {
      // Hand this one back: it was dequeued but never read, so it belongs with
      // the directories `du` still has to size rather than being dropped on the
      // floor at zero bytes.
      head--
      aborted = true
      break
    }
    report(now, parent.path)

    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(parent.path, { withFileTypes: true })
    }
    catch {
      unreadableFolders++
      continue
    }

    const children: DiskEntry[] = []

    for (const entry of entries) {
      // Per-entry guards: the cap must trip on flat directories with millions
      // of children, and `readdirSync` cannot yield, so wallclock is checked
      // inside the loop too.
      const tick = Date.now()
      if (tick > deadline || totalFiles + totalFolders > maxEntries) {
        aborted = true
        break
      }
      report(tick, parent.path)

      // Hidden directories are not decoration: `~/Library/Caches`'s dot-named
      // neighbours, a project's `.git`, `~/.local` at 92 GB. Skipping them
      // below the top level is how a scan quietly loses tens of gigabytes.
      if (SYSTEM_SKIP.has(entry.name))
        continue

      const fullPath = path.join(parent.path, entry.name)

      try {
        // Fast path via Dirent: avoid an lstatSync syscall for symlinks and
        // directories when the filesystem already reported d_type.
        if (entry.isSymbolicLink())
          continue

        if (entry.isDirectory()) {
          totalFolders++
          const child: DiskEntry = {
            name: entry.name,
            path: fullPath,
            sizeBytes: 0,
            isDirectory: true,
            children: [],
          }
          children.push(child)

          // Folded directories, and everything past the walk's own depth, are
          // handed whole to `du`. Nothing is descended into twice.
          if (skipPatterns.has(entry.name) || depth + 1 >= structureDepth)
            toMeasure.push({ entry: child, depth: depth + 1 })
          else
            queue.push({ entry: child, depth: depth + 1 })
          continue
        }

        const stats = fs.lstatSync(fullPath)
        if (stats.isSymbolicLink())
          continue

        if (stats.isDirectory()) {
          totalFolders++
          const child: DiskEntry = {
            name: entry.name,
            path: fullPath,
            sizeBytes: 0,
            isDirectory: true,
            children: [],
          }
          children.push(child)

          if (skipPatterns.has(entry.name) || depth + 1 >= structureDepth)
            toMeasure.push({ entry: child, depth: depth + 1 })
          else
            queue.push({ entry: child, depth: depth + 1 })
        }
        else {
          totalFiles++
          children.push({
            name: entry.name,
            path: fullPath,
            sizeBytes: stats.size,
            isDirectory: false,
            modifiedAt: stats.mtime,
          })
        }
      }
      catch {
        // Skip inaccessible
      }
    }

    parent.fileCount = children.filter(c => !c.isDirectory).length
    parent.children = children
  }

  // Directories the walk queued but never dequeued still need a size. They are
  // measured like any other frontier directory rather than left at zero.
  for (let i = head; i < queue.length; i++)
    toMeasure.push(queue[i])

  const graftIndexes = new WeakMap<DiskEntry, Map<string, DiskEntry>>()
  const measured = await measureAll(toMeasure)
  totalFolders += measured.folders
  unreadableFolders += measured.unreadable
  if (measured.aborted) aborted = true

  rollUp(rootEntry)
  publishSnapshot()
  tidy(rootEntry, Math.min(PRUNE_CEILING_BYTES, rootEntry.sizeBytes * PRUNE_FRACTION), 0)

  return {
    tree: rootEntry,
    totalFiles,
    totalFolders,
    unmeasuredFolders: countUnmeasured(rootEntry),
    unreadableFolders,
    scanTimeMs: Date.now() - scanStart,
    aborted,
  }

  /**
   * Interleave frontier directories round-robin across top-level folders so
   * parallel workers populate Library, Code, Downloads, etc. together instead
   * of draining thousands of subdirectories under one folder first.
   */
  function interleaveByTopFolder(items: Pending[]): Pending[] {
    if (items.length <= 2) return items
    const rootPrefix = rootPath.endsWith(path.sep) ? rootPath : rootPath + path.sep
    const buckets = new Map<string, Pending[]>()
    for (const item of items) {
      const rel = item.entry.path.startsWith(rootPrefix)
        ? item.entry.path.slice(rootPrefix.length)
        : item.entry.path
      const sep = rel.indexOf(path.sep)
      const key = sep >= 0 ? rel.slice(0, sep) : rel
      let bucket = buckets.get(key)
      if (!bucket) {
        bucket = []
        buckets.set(key, bucket)
      }
      bucket.push(item)
    }
    const lists = [...buckets.values()]
    const interleaved: Pending[] = []
    let round = 0
    while (interleaved.length < items.length) {
      let progressed = false
      for (const list of lists) {
        if (round < list.length) {
          interleaved.push(list[round])
          progressed = true
        }
      }
      if (!progressed) break
      round++
    }
    return interleaved
  }

  /** Group interleaved items by their `du -d` report depth into compact batches. */
  function buildDuBatches(items: Pending[]): Array<{ reportDepth: number, items: Pending[] }> {
    const byDepth = new Map<number, Pending[]>()
    for (const item of items) {
      const reportDepth = skipPatterns.has(item.entry.name) ? 0 : Math.max(0, maxDepth - item.depth)
      let group = byDepth.get(reportDepth)
      if (!group) {
        group = []
        byDepth.set(reportDepth, group)
      }
      group.push(item)
    }

    const batches: Array<{ reportDepth: number, items: Pending[] }> = []
    for (const [reportDepth, group] of byDepth) {
      let current: Pending[] = []
      let argBytes = 0
      for (const item of group) {
        const len = Buffer.byteLength(item.entry.path) + 1
        if (current.length >= DU_BATCH_SIZE || (current.length > 0 && argBytes + len > DU_BATCH_ARG_BYTES)) {
          batches.push({ reportDepth, items: current })
          current = []
          argBytes = 0
        }
        current.push(item)
        argBytes += len
      }
      if (current.length > 0)
        batches.push({ reportDepth, items: current })
    }
    return batches
  }

  /**
   * Size every frontier directory with `du`, `concurrency` batches at a time.
   *
   * Results are attached as each process streams back, so a run that hits the
   * deadline still carries everything measured up to that moment — and the
   * directories it never reached are marked, not silently zero.
   */
  async function measureAll(items: Pending[]): Promise<{ folders: number, unreadable: number, aborted: boolean }> {
    let folders = 0
    let unreadable = 0
    let ranOut = false

    if (items.length === 0)
      return { folders, unreadable, aborted: ranOut }

    const ordered = interleaveByTopFolder(items)

    // A single `du` under a large directory can run for tens of seconds
    // without any of the counters below moving. The UI reads a count that has
    // stopped as a scan that has stopped, so progress ticks on its own clock
    // and counts the directory lines `du` is streaming back.
    // Use a self-rescheduling setTimeout rather than setInterval so a slow
    // snapshot serialization can never overlap or starve `du` stdout drains.
    publishSnapshot()
    onProgress?.(totalFiles + totalFolders + folders, currentPath, measuredBytes)
    let tickStopped = false
    let tickTimer: ReturnType<typeof setTimeout> | undefined
    const scheduleTick = (): void => {
      if (tickStopped || (!onProgress && !options.onSnapshot)) return
      tickTimer = setTimeout(() => {
        if (tickStopped) return
        publishSnapshot()
        onProgress?.(totalFiles + totalFolders + folders, currentPath, measuredBytes)
        scheduleTick()
      }, 450)
    }
    scheduleTick()
    const stopTicker = (): void => {
      tickStopped = true
      if (tickTimer) clearTimeout(tickTimer)
    }

    if (NEEDS_PORTABLE_SIZER) {
      let next = 0
      async function portableWorker(): Promise<void> {
        while (true) {
          if (Date.now() >= deadline) {
            if (next < ordered.length) ranOut = true
            return
          }
          const index = next++
          if (index >= ordered.length)
            return

          const item = ordered[index]
          currentPath = item.entry.path
          const outcome = await measureOnePortable(item.entry, item.depth)
          folders += outcome.folders
          unreadable += outcome.unreadable
          if (outcome.timedOut) ranOut = true
          measuredBytes += item.entry.sizeBytes
        }
      }

      try {
        await Promise.all(Array.from({ length: Math.min(concurrency, ordered.length) }, portableWorker))
      }
      finally {
        stopTicker()
      }

      for (let i = Math.min(next, ordered.length); i < ordered.length; i++)
        ordered[i].entry.unmeasured = true

      return { folders, unreadable, aborted: ranOut }
    }

    const batches = buildDuBatches(ordered)
    let nextBatch = 0

    async function duWorker(): Promise<void> {
      while (true) {
        if (Date.now() >= deadline) {
          if (nextBatch < batches.length) ranOut = true
          return
        }
        const index = nextBatch++
        if (index >= batches.length)
          return

        const batch = batches[index]
        currentPath = batch.items[0].entry.path
        const outcome = await measureDuBatch(batch.reportDepth, batch.items)
        folders += outcome.folders
        unreadable += outcome.unreadable
        if (outcome.timedOut) ranOut = true
      }
    }

    try {
      await Promise.all(Array.from({ length: Math.min(concurrency, batches.length) }, duWorker))
    }
    finally {
      stopTicker()
    }

    for (let i = Math.min(nextBatch, batches.length); i < batches.length; i++) {
      for (const item of batches[i].items)
        item.entry.unmeasured = true
    }

    return { folders, unreadable, aborted: ranOut }
  }

  /** Portable in-process measure for Windows and sandboxed builds without `du`. */
  async function measureOnePortable(entry: DiskEntry, depth: number): Promise<{ folders: number, unreadable: number, timedOut: boolean }> {
    const reportDepth = skipPatterns.has(entry.name) ? 0 : Math.max(0, maxDepth - depth)
    if (deadline - Date.now() <= 0) {
      entry.unmeasured = true
      return { folders: 0, unreadable: 0, timedOut: true }
    }

    const measured = await measureTreeAsync(entry.path, { maxDepth: reportDepth, deadline })
    const folders = graft(entry, measured.records)
    if (entry.sizeBytes === 0 && folders === 0 && measured.records.length === 0)
      entry.unmeasured = true
    return { folders, unreadable: measured.unreadable, timedOut: measured.timedOut }
  }

  /**
   * Measure a batch of directories sharing the same `reportDepth` in one `du`
   * process and graft each streamed line onto its owning `DiskEntry`.
   */
  async function measureDuBatch(reportDepth: number, batch: Pending[]): Promise<{ folders: number, unreadable: number, timedOut: boolean }> {
    return new Promise((resolve) => {
      const remaining = deadline - Date.now()
      if (remaining <= 0) {
        for (const item of batch) item.entry.unmeasured = true
        resolve({ folders: 0, unreadable: 0, timedOut: true })
        return
      }

      const exactMap = new Map<string, DiskEntry>()
      const prefixes: Array<{ entry: DiskEntry, prefix: string }> = []
      const paths: string[] = []
      for (const item of batch) {
        const p = item.entry.path
        exactMap.set(p, item.entry)
        prefixes.push({ entry: item.entry, prefix: p.endsWith(path.sep) ? p : p + path.sep })
        paths.push(p)
      }

      const seenRoot = new Set<string>()
      const child = spawn(DU_BIN, ['-x', '-k', '-d', String(reportDepth), '--', ...paths], {
        stdio: ['ignore', 'pipe', 'pipe'],
      })

      let pending = ''
      let folders = 0
      let unreadable = 0
      let timedOut = false

      function dispatchRecords(records: SizeRecord[]): void {
        if (records.length === 0) return
        if (batch.length === 1) {
          const owner = batch[0].entry
          for (const rec of records) {
            if (rec.path === owner.path) seenRoot.add(owner.path)
            currentPath = rec.path
          }
          folders += graft(owner, records)
          return
        }
        const grouped = new Map<DiskEntry, SizeRecord[]>()
        for (const rec of records) {
          let owner = exactMap.get(rec.path)
          if (owner) {
            seenRoot.add(rec.path)
          }
          else {
            for (const candidate of prefixes) {
              if (rec.path.startsWith(candidate.prefix)) {
                owner = candidate.entry
                break
              }
            }
          }
          if (!owner) continue
          currentPath = rec.path
          let list = grouped.get(owner)
          if (!list) {
            list = []
            grouped.set(owner, list)
          }
          list.push(rec)
        }
        for (const [owner, ownerRecords] of grouped)
          folders += graft(owner, ownerRecords)
      }

      child.stdout.setEncoding?.('utf8')
      child.stdout.on('data', (chunk: string | Uint8Array) => {
        pending += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8')
        const end = pending.lastIndexOf('\n')
        if (end < 0) return
        dispatchRecords(parseDuRecords(pending.slice(0, end)))
        pending = pending.slice(end + 1)
      })
      child.stderr.setEncoding?.('utf8')
      child.stderr.on('data', (chunk: string | Uint8Array) => {
        unreadable += countLines(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'))
      })

      const timer = setTimeout(() => {
        timedOut = true
        try { child.kill('SIGKILL') }
        catch { /* already gone */ }
      }, remaining)

      const finish = (): void => {
        clearTimeout(timer)
        if (pending.length > 0 && !timedOut)
          dispatchRecords(parseDuRecords(pending))
        for (const item of batch) {
          rollUp(item.entry)
          if (!seenRoot.has(item.entry.path) && item.entry.sizeBytes === 0 && (item.entry.children?.length ?? 0) === 0)
            item.entry.unmeasured = true
        }
        resolve({ folders, unreadable, timedOut })
      }

      child.on('error', () => {
        clearTimeout(timer)
        for (const item of batch) item.entry.unmeasured = true
        resolve({ folders: 0, unreadable: 0, timedOut: false })
      })
      child.on('close', finish)
    })
  }

  /**
   * Turn measured records into child nodes under `root`.
   *
   * Records arrive children-before-parents. One whose ancestry runs through a
   * folded directory is dropped — its bytes are already inside the folded
   * directory's own total, which is the level the tree stops at.
   *
   * Separators come from `path`, not from a literal '/'. A hardcoded slash
   * made every record fail the containment test on Windows, so nothing was
   * ever grafted and the tree stayed one node deep.
   */
  function graft(root: DiskEntry, records: SizeRecord[]): number {
    const byPath = graftIndexes.get(root) ?? new Map<string, DiskEntry>([[root.path, root]])
    graftIndexes.set(root, byPath)
    const prefix = root.path.endsWith(path.sep) ? root.path : root.path + path.sep
    let created = 0

    function ensure(target: string): DiskEntry | null {
      const existing = byPath.get(target)
      if (existing) return existing
      if (!target.startsWith(prefix)) return null
      if (byPath.size >= MAX_NODES_PER_MEASURE) return null

      const parent = ensure(path.dirname(target))
      if (!parent) return null

      const node: DiskEntry = {
        name: path.basename(target),
        path: target,
        sizeBytes: 0,
        isDirectory: true,
        children: [],
      }
      parent.children!.push(node)
      byPath.set(target, node)
      created++
      return node
    }

    for (const record of records) {
      const target = record.path

      if (target !== root.path) {
        if (!target.startsWith(prefix)) continue
        // Anything under a folded directory: counted, not listed.
        const segments = target.slice(prefix.length).split(path.sep)
        if (segments.slice(0, -1).some(s => FOLDED_DIRS.has(s))) continue
      }

      const node = ensure(target)
      if (!node) continue
      node.sizeBytes = record.bytes
    }

    return created
  }
}

/**
 * Roll sizes up from the leaves.
 *
 * A directory `du` reported carries the size of its whole subtree, including
 * the files in it and anything below `maxDepth`, so its own number wins. One
 * the walk built is the sum of its children, every one of which is either a
 * file it stat-ed or a directory `du` measured.
 */
function rollUp(entry: DiskEntry): number {
  if (!entry.isDirectory || !entry.children || entry.children.length === 0)
    return entry.sizeBytes

  let childTotal = 0
  for (const child of entry.children)
    childTotal += rollUp(child)

  // `du`'s own number is authoritative except when it is missing (a killed
  // run that got some children out first) or impossibly small.
  entry.sizeBytes = Math.max(entry.sizeBytes, childTotal)
  return entry.sizeBytes
}

/**
 * Sort, prune, and account for whatever the children do not cover.
 *
 * Pruning is about the size of the answer, not the accuracy of it: a 4 MB
 * folder is 0.001% of a 300 GB home directory, it cannot be seen on the chart,
 * and there are tens of thousands of them. Their bytes are not dropped — they
 * roll into the leftover node below, so every ring still adds up to its parent.
 */
function tidy(entry: DiskEntry, floorBytes: number, depth: number): void {
  const children = entry.children
  if (!children || children.length === 0) return

  for (const child of children)
    tidy(child, floorBytes, depth + 1)

  children.sort((a, b) => b.sizeBytes - a.sizeBytes)

  // The scan root's own children are always listed: they are the folders the
  // sidebar names, and there are a couple of dozen of them.
  let kept = children
  let foldedDirs = false
  if (depth >= 1) {
    kept = []
    for (const child of children) {
      if (child.sizeBytes < floorBytes) {
        foldedDirs ||= child.isDirectory
        continue
      }
      kept.push(child)
    }
  }
  if (kept.length > MAX_CHILDREN_PER_DIR) {
    foldedDirs = true
    kept = kept.slice(0, MAX_CHILDREN_PER_DIR)
  }

  // What the listed children do not account for: the files sitting directly in
  // this folder, plus anything pruned above. Without it a `du`-measured folder
  // draws an arc far wider than the children inside it, which reads as a bug.
  if (kept.length > 0) {
    let listed = 0
    for (const child of kept) listed += child.sizeBytes
    const remainder = entry.sizeBytes - listed
    if (remainder >= Math.max(floorBytes, entry.sizeBytes * REMAINDER_MIN_FRACTION)) {
      kept.push({
        name: foldedDirs ? 'Other items' : 'Files here',
        path: entry.path,
        sizeBytes: remainder,
        isDirectory: false,
        aggregate: true,
      })
      kept.sort((a, b) => b.sizeBytes - a.sizeBytes)
    }
  }

  entry.children = kept
}

function countUnmeasured(entry: DiskEntry): number {
  let total = entry.unmeasured ? 1 : 0
  for (const child of entry.children ?? [])
    total += countUnmeasured(child)
  return total
}

function countLines(chunk: string): number {
  let lines = 0
  for (let i = 0; i < chunk.length; i++) {
    if (chunk[i] === '\n') lines++
  }
  return lines
}

/**
 * Deep scan a specific directory with higher limits
 */
export function deepScanDirectory(dirPath: string, options: ScanOptions = {}): Promise<ScanResult> {
  return scanDirectory(dirPath, {
    ...options,
    maxDepth: options.maxDepth ?? 8,
    timeoutMs: options.timeoutMs ?? 30_000,
  })
}

/**
 * Get top N largest items from a scan result
 */
export function getTopItems(tree: DiskEntry, count: number): DiskEntry[] {
  const items: DiskEntry[] = []

  function collect(entry: DiskEntry): void {
    if (entry.children) {
      for (const child of entry.children) {
        items.push(child)
        if (child.isDirectory && child.children)
          collect(child)
      }
    }
  }

  collect(tree)
  items.sort((a, b) => b.sizeBytes - a.sizeBytes)
  return items.slice(0, count)
}

/**
 * Flatten a tree into a list of all entries
 */
export function flattenTree(tree: DiskEntry): DiskEntry[] {
  const result: DiskEntry[] = []

  function walk(entry: DiskEntry): void {
    result.push(entry)
    if (entry.children) {
      for (const child of entry.children)
        walk(child)
    }
  }

  walk(tree)
  return result
}

/** How many CPUs the machine has, for callers picking a `concurrency`. */
export function defaultConcurrency(): number {
  return Math.min(DEFAULT_CONCURRENCY, Math.max(4, os.cpus().length * 2))
}
