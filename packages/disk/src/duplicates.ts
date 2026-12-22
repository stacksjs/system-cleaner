import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { formatBytes, HOME } from '@system-cleaner/core'
import { allocatedBytes, datalessFiles, occupiesNothing } from './allocated'
import { BUNDLE_SUFFIXES, DEPENDENCY_DIRS, SKIP_DIRS } from './large-files'

/**
 * Duplicate file finder.
 *
 * The one feature in CCleaner's Mac build that had no counterpart here at all,
 * and the whole product Gemini sells on its own.
 *
 * Three passes, cheapest first, because the expensive one must never run on
 * more than it has to:
 *
 *   1. **Size.** Two files of different lengths cannot be duplicates. This
 *      pass is a `lstat` per file and discards the overwhelming majority.
 *   2. **Signature.** Head and tail of each same-size candidate. Files that
 *      differ usually differ in their first block — a header, a magic number,
 *      an EXIF timestamp — so this pass costs two reads and kills most of what
 *      pass one let through.
 *   3. **Full hash.** Only for files that survived both. This is the pass that
 *      makes the answer trustworthy, and the only one where deleting on a
 *      wrong result would lose data.
 *
 * A group is only ever reported once every one of its files has been hashed in
 * full. If the byte budget or the deadline stops that from happening, the
 * group is dropped and `truncated` is set — an unverified "duplicate" is worse
 * than a missing one, because the user acts on it.
 */
export interface DuplicateFile {
  path: string
  name: string
  directory: string
  sizeBytes: number
  /**
   * What deleting this copy can give back, at most. The same as `sizeBytes`
   * unless the file is sparse or compressed.
   */
  freeableBytes: number
  modifiedAt: string
  /** True for the copy the scan suggests keeping. */
  keep: boolean
}

export interface DuplicateGroup {
  /** The content hash, which is also a stable id for the group. */
  id: string
  sizeBytes: number
  sizeFormatted: string
  count: number
  /**
   * What deleting every copy but one would free, at most. See
   * {@link wastedIsUpperBound}.
   */
  wastedBytes: number
  wastedFormatted: string
  /**
   * True when the copies may share storage, so deleting them could free less
   * than `wastedBytes`, down to nothing.
   *
   * Finder's Duplicate and `cp -c` make APFS clones: separate files pointing
   * at the same blocks until one is edited. Whether two files are clones is
   * only answered by `getattrlist`, which needs native code, so this does not
   * claim to have detected any. It is false only when it cannot be the case,
   * because no two of the copies are on the same volume.
   */
  wastedIsUpperBound: boolean
  files: DuplicateFile[]
}

export interface DuplicateScanOptions {
  roots?: string[]
  /** Ignore files smaller than this. Defaults to 1 MB. */
  minSizeBytes?: number
  /** Maximum number of groups to return, most wasteful first. */
  limit?: number
  timeoutMs?: number
  maxEntries?: number
  /** Ceiling on bytes read during hashing. Defaults to 24 GB. */
  hashBudgetBytes?: number
  includeDependencies?: boolean
  /** Overridden only by the suite, which cannot create a file iCloud evicted. */
  findDataless?: (paths: string[]) => Set<string>
  onProgress?: (scanned: number, currentPath: string) => void
  onSnapshot?: (result: DuplicateScanResult) => void
}

export interface DuplicateScanResult {
  groups: DuplicateGroup[]
  /** Entries visited during the walk. */
  scanned: number
  /** Groups found, which may exceed `groups.length`. */
  groupCount: number
  /** Redundant copies found across every group. */
  duplicateCount: number
  wastedBytes: number
  wastedFormatted: string
  /** True when it is for any group. See {@link DuplicateGroup}. */
  wastedIsUpperBound: boolean
  truncated: boolean
  unreadableFolders: number
  scanTimeMs: number
}

const PROGRESS_INTERVAL_MS = 250
const DEFAULT_MIN_SIZE = 1024 * 1024
const DEFAULT_LIMIT = 200
const DEFAULT_TIMEOUT_MS = 45_000
const DEFAULT_MAX_ENTRIES = 2_000_000
const DEFAULT_HASH_BUDGET = 24 * 1024 * 1024 * 1024

/** Bytes read from each end of a file for its signature. */
const SIGNATURE_CHUNK = 64 * 1024

interface Candidate {
  path: string
  mtimeMs: number
  dev: number
  freeableBytes: number
}

/** Only files on one volume can be clones of each other. */
function mayShareStorage(files: Candidate[]): boolean {
  return new Set(files.map(file => file.dev)).size < files.length
}

function isBundle(name: string): boolean {
  const lower = name.toLowerCase()
  return BUNDLE_SUFFIXES.some(suffix => lower.endsWith(suffix))
}

/**
 * Hash the first and last {@link SIGNATURE_CHUNK} bytes.
 *
 * Returns null when the file cannot be read, which drops it from the run
 * rather than grouping it with whatever else failed the same way.
 */
function signature(file: string, size: number, scratch: Buffer): string | null {
  let fd: number | null = null
  try {
    fd = fs.openSync(file, 'r')
    const hash = crypto.createHash('sha1')
    const len = Math.min(SIGNATURE_CHUNK, size, scratch.length)

    const head = fs.readSync(fd, scratch, 0, len, 0)
    hash.update(scratch.subarray(0, head))

    if (size > SIGNATURE_CHUNK) {
      const tail = fs.readSync(fd, scratch, 0, len, Math.max(0, size - SIGNATURE_CHUNK))
      hash.update(scratch.subarray(0, tail))
    }

    return hash.digest('hex')
  }
  catch {
    return null
  }
  finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd)
      }
      catch {
        // Already closed.
      }
    }
  }
}

/** Hash a whole file in 1 MB blocks, so a 4 GB video does not become a 4 GB buffer. */
function fullHash(file: string, buffer: Buffer, deadline: number, onTick?: () => void): { hash: string | null, timedOut: boolean } {
  let fd: number | null = null
  try {
    fd = fs.openSync(file, 'r')
    const hash = crypto.createHash('sha256')

    for (;;) {
      if (Date.now() > deadline)
        return { hash: null, timedOut: true }
      const read = fs.readSync(fd, buffer, 0, buffer.length, null)
      if (read <= 0)
        break
      hash.update(buffer.subarray(0, read))
      onTick?.()
    }

    return { hash: hash.digest('hex'), timedOut: false }
  }
  catch {
    return { hash: null, timedOut: false }
  }
  finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd)
      }
      catch {
        // Already closed.
      }
    }
  }
}

/**
 * Which copy to keep.
 *
 * The oldest one, by modification time. It is the copy the others were made
 * from, so it is the one whose path other things are most likely to reference —
 * and on a tie the shallowest path wins, which prefers `~/Documents/tax.pdf`
 * over `~/Downloads/tax (3).pdf`.
 */
function chooseKeeper(files: Array<{ path: string, mtimeMs: number }>): string {
  let best = files[0]
  for (const file of files.slice(1)) {
    if (file.mtimeMs < best.mtimeMs) {
      best = file
      continue
    }
    if (file.mtimeMs === best.mtimeMs && depthOf(file.path) < depthOf(best.path))
      best = file
  }
  return best.path
}

/**
 * How deep a path sits, counted on either separator.
 *
 * This was `split('/')`, which on a backslash path returns one segment for
 * everything — so on Windows every depth compared equal, the tie-break never
 * fired, and which copy got called the original came down to iteration order.
 *
 * Both separators unconditionally, unlike `isPathSafe`, which gates that fold
 * on the platform. There a stray backslash in a macOS filename would change a
 * safety verdict; here the worst case is preferring one of two byte-identical
 * files over the other.
 */
function depthOf(p: string): number {
  return p.split(/[\\/]+/).length
}

export function findDuplicates(options: DuplicateScanOptions = {}): DuplicateScanResult {
  const roots = options.roots?.length ? options.roots : [HOME]
  const minSize = options.minSizeBytes ?? DEFAULT_MIN_SIZE
  const limit = options.limit ?? DEFAULT_LIMIT
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES
  const includeDependencies = options.includeDependencies ?? false
  let hashBudget = options.hashBudgetBytes ?? DEFAULT_HASH_BUDGET

  const started = Date.now()
  let nextSnapshotAt = started
  const deadline = started + timeoutMs
  const onProgress = options.onProgress
  let nextProgressAt = onProgress ? started + PROGRESS_INTERVAL_MS : Number.POSITIVE_INFINITY

  let scanned = 0
  let entriesLeft = maxEntries
  let truncated = false
  let unreadableFolders = 0

  // ── Pass 1: group by size ──────────────────────────────────
  const bySize = new Map<number, Candidate[]>()
  const withoutBlocks: string[] = []
  const stack: string[] = [...roots]
  const visitedDirs = new Set<string>()
  const seenInodes = new Set<string>()

  while (stack.length > 0) {
    if (Date.now() > deadline || entriesLeft <= 0) {
      truncated = true
      break
    }

    const dir = path.resolve(stack.pop()!)
    if (visitedDirs.has(dir))
      continue
    visitedDirs.add(dir)

    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    }
    catch (err: any) {
      if (err?.code === 'EACCES' || err?.code === 'EPERM')
        unreadableFolders++
      continue
    }

    for (const entry of entries) {
      if (--entriesLeft <= 0) {
        truncated = true
        break
      }

      const full = path.join(dir, entry.name)
      scanned++

      const now = Date.now()
      if (now >= nextProgressAt) {
        onProgress?.(scanned, full)
        nextProgressAt = Date.now() + PROGRESS_INTERVAL_MS
      }

      if (entry.isSymbolicLink())
        continue

      let stat: fs.Stats | null = null
      let isDir = entry.isDirectory()
      let isFile = entry.isFile()
      if (!isDir && !isFile) {
        // External exFAT/FUSE/network volumes often report DT_UNKNOWN from
        // readdir, so fall back to lstat before deciding whether to descend.
        try {
          stat = fs.lstatSync(full)
        }
        catch {
          continue
        }
        if (stat.isSymbolicLink())
          continue
        isDir = stat.isDirectory()
        isFile = stat.isFile()
      }

      if (isDir) {
        if (SKIP_DIRS.has(entry.name))
          continue
        if (!includeDependencies && DEPENDENCY_DIRS.has(entry.name))
          continue
        // A bundle is one document to the user. Its insides are identical
        // across two copies of the same app, which would bury every real
        // duplicate under a thousand framework headers.
        if (isBundle(entry.name))
          continue
        stack.push(full)
        continue
      }

      if (!isFile)
        continue

      if (!stat) {
        try {
          stat = fs.lstatSync(full)
        }
        catch {
          continue
        }
      }

      if (stat.size < minSize)
        continue

      // Hard links share the same blocks on disk, so deleting one frees zero
      // bytes and grouping them overstates wasted space.
      if (stat.nlink > 1) {
        const inodeKey = `${stat.dev}:${stat.ino}`
        if (seenInodes.has(inodeKey))
          continue
        seenInodes.add(inodeKey)
      }

      if (occupiesNothing(stat))
        withoutBlocks.push(full)

      const candidate = { path: full, mtimeMs: stat.mtimeMs, dev: stat.dev, freeableBytes: Math.min(stat.size, allocatedBytes(stat)) }
      const group = bySize.get(stat.size)
      if (group)
        group.push(candidate)
      else
        bySize.set(stat.size, [candidate])
    }
  }

  // Everything below opens files, and opening one whose contents are only in
  // iCloud downloads it: the scan would fill the disk it was asked to clear.
  const inCloud = (options.findDataless ?? datalessFiles)(withoutBlocks)

  // ── Pass 2: signature, then pass 3: full hash ──────────────
  // Reuse one signature buffer and one lazily allocated 1 MB full-hash buffer
  // across the entire scan instead of allocating per file.
  const sigBuffer = Buffer.allocUnsafe(SIGNATURE_CHUNK)
  let hashBuffer: Buffer | null = null
  const groups: DuplicateGroup[] = []
  let duplicateCount = 0
  let wastedBytes = 0
  let wastedIsUpperBound = false

  for (const [size, found] of bySize) {
    const candidates = found.filter(file => !inCloud.has(file.path))
    if (candidates.length < 2)
      continue
    if (Date.now() > deadline) {
      truncated = true
      break
    }

    const bySignature = new Map<string, Candidate[]>()
    for (const candidate of candidates) {
      if (Date.now() > deadline) {
        truncated = true
        break
      }
      const now = Date.now()
      if (now >= nextProgressAt) {
        onProgress?.(scanned, candidate.path)
        nextProgressAt = now + PROGRESS_INTERVAL_MS
      }
      const sig = signature(candidate.path, size, sigBuffer)
      if (!sig)
        continue
      const bucket = bySignature.get(sig)
      if (bucket)
        bucket.push(candidate)
      else
        bySignature.set(sig, [candidate])
    }

    if (truncated && Date.now() > deadline)
      break

    for (const bucket of bySignature.values()) {
      if (bucket.length < 2)
        continue
      if (Date.now() > deadline) {
        truncated = true
        break
      }

      // Hashing every file in this bucket costs `size * bucket.length`. If
      // that does not fit in what is left of the budget the bucket is dropped
      // whole: a half-hashed bucket cannot be reported honestly.
      const cost = size * bucket.length
      if (cost > hashBudget) {
        truncated = true
        continue
      }
      hashBudget -= cost

      hashBuffer ??= Buffer.allocUnsafe(1024 * 1024)
      const byHash = new Map<string, Candidate[]>()
      let timedOut = false
      for (const candidate of bucket) {
        if (Date.now() > deadline) {
          truncated = true
          timedOut = true
          break
        }
        const hashed = fullHash(candidate.path, hashBuffer, deadline, () => {
          const now = Date.now()
          if (now >= nextProgressAt) {
            onProgress?.(scanned, candidate.path)
            nextProgressAt = now + PROGRESS_INTERVAL_MS
          }
        })
        if (hashed.timedOut) {
          truncated = true
          timedOut = true
          break
        }
        if (!hashed.hash)
          continue
        const matched = byHash.get(hashed.hash)
        if (matched)
          matched.push(candidate)
        else
          byHash.set(hashed.hash, [candidate])

        const now = Date.now()
        if (now >= nextProgressAt) {
          onProgress?.(scanned, candidate.path)
          nextProgressAt = now + PROGRESS_INTERVAL_MS
        }
      }

      if (timedOut)
        break

      for (const [hash, identical] of byHash) {
        if (identical.length < 2)
          continue

        const keeper = chooseKeeper(identical)
        const wasted = identical.reduce((sum, file) => file.path === keeper ? sum : sum + file.freeableBytes, 0)
        const isUpperBound = mayShareStorage(identical)
        wastedIsUpperBound ||= isUpperBound
        duplicateCount += identical.length - 1
        wastedBytes += wasted

        groups.push({
          id: hash,
          sizeBytes: size,
          sizeFormatted: formatBytes(size),
          count: identical.length,
          wastedBytes: wasted,
          wastedFormatted: formatBytes(wasted),
          wastedIsUpperBound: isUpperBound,
          files: identical
            .slice()
            .sort((a, b) => a.mtimeMs - b.mtimeMs)
            .map(file => ({
              path: file.path,
              name: path.basename(file.path),
              directory: path.dirname(file.path),
              sizeBytes: size,
              freeableBytes: file.freeableBytes,
              modifiedAt: new Date(file.mtimeMs).toISOString(),
              keep: file.path === keeper,
            })),
        })
        if (Date.now() >= nextSnapshotAt) {
          options.onSnapshot?.({ groups: groups.slice().sort((a, b) => b.wastedBytes - a.wastedBytes).slice(0, limit), scanned,
          groupCount: groups.length, duplicateCount, wastedBytes, wastedFormatted: formatBytes(wastedBytes),
          wastedIsUpperBound,
          truncated: truncated || groups.length > limit, unreadableFolders, scanTimeMs: Date.now() - started })
          nextSnapshotAt = Date.now() + PROGRESS_INTERVAL_MS
        }
      }
    }
  }

  groups.sort((a, b) => b.wastedBytes - a.wastedBytes)
  const groupCount = groups.length

  return {
    groups: groups.slice(0, limit),
    scanned,
    groupCount,
    duplicateCount,
    wastedBytes,
    wastedFormatted: formatBytes(wastedBytes),
    wastedIsUpperBound,
    truncated: truncated || groupCount > limit,
    unreadableFolders,
    scanTimeMs: Date.now() - started,
  }
}
