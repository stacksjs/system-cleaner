import * as fs from 'node:fs'
import * as path from 'node:path'
import process from 'node:process'
import { buildLinuxPaths, formatBytes, freeSpaceOf, isCleanable, isLinux, isPathSafe, isWithin, measureDirSize } from '@system-cleaner/core'
import type { CleanOptions, CleanResult, CleanTarget } from './types'
import { CLEAN_TARGETS } from './categories'
import type { PreserveRule } from './preserve'
import { PRESERVE_RULES, preservedFor, removeContentsAsync } from './preserve'
import { scanExistingTargets } from './scanner'

const PERMISSION_DENIED_MESSAGE = 'Protected by macOS — grant Full Disk Access in System Settings › Privacy & Security to clean this folder'

function errCode(err: unknown): string | undefined {
  return (err as NodeJS.ErrnoException | undefined)?.code
}

function isPermError(err: unknown): boolean {
  const code = errCode(err)
  return code === 'EPERM' || code === 'EACCES'
}

/**
 * Partition a set of targets into non-overlapping `roots` and `covered` entries
 * whose path sits inside (or equals) one of those roots.
 *
 * Quick Clean lists both `~/Library/Caches` and 30+ child caches beneath it.
 * Cleaning both concurrently causes the child targets to race with their parent
 * and fail with `ENOENT` / `Path does not exist` for folders that were already
 * cleaned. Deduplicating up front guarantees each tree is cleaned once.
 */
export function dedupeNestedPaths<T>(
  items: T[],
  getPath: (item: T) => string,
): { roots: T[], covered: Array<{ item: T, coveredBy: T }> } {
  const entries = items.map((item, idx) => ({ item, idx, resolved: path.resolve(getPath(item)) }))
  const byShortest = entries.slice().sort((a, b) => a.resolved.length - b.resolved.length || a.idx - b.idx)
  const roots: T[] = []
  const covered: Array<{ item: T, coveredBy: T }> = []

  for (const current of entries) {
    const ancestor = byShortest.find(other =>
      other.idx !== current.idx
      && isWithin(current.resolved, other.resolved)
      && (other.resolved !== current.resolved || other.idx < current.idx),
    )
    if (ancestor)
      covered.push({ item: current.item, coveredBy: ancestor.item })
    else
      roots.push(current.item)
  }

  return { roots, covered }
}

/**
 * Clean a single target by removing its contents
 */
export async function cleanTarget(target: CleanTarget, options: CleanOptions = {}): Promise<CleanResult> {
  const result: CleanResult = {
    targetId: target.id,
    targetName: target.name,
    freedBytes: 0,
    freedFormatted: '0 B',
    reclaimedBytes: null,
    heldOpen: false,
    errors: [],
    skipped: [],
    success: false,
  }

  // Safety check
  const safety = target.contentsOnly ? isCleanable(target.path) : isPathSafe(target.path)
  if (!safety.safe) {
    result.errors.push(safety.reason || 'Path is not safe to clean')
    return result
  }

  // Measure size before cleaning
  const before = await sizeWithin(target.path)
  const sizeBefore = before ?? 0
  result.measured = before !== null
  // The PARENT, not the target. A contentsOnly:false target removes its own
  // directory, so statfs on it answers ENOENT afterwards, reclaimedBytes came
  // back null and the detection could never fire for exactly the targets that
  // free the most. The parent is on the same filesystem and survives.
  const measureAt = path.dirname(target.path)
  const freeBefore = freeSpaceOf(measureAt)

  if (options.dryRun) {
    result.freedBytes = sizeBefore
    result.freedFormatted = formatBytes(sizeBefore)
    result.success = true
    return result
  }

  if (target.requiresSudo) {
    result.errors.push('This target requires elevated privileges. Run with sudo.')
    return result
  }

  options.onProgress?.(target.id, 'cleaning')

  // Folders nothing rebuilds that sit inside this target (Claude Code memory
  // inside its session history). A target that would remove them is cleaned
  // around them instead, whether it removes its contents or itself.
  const keep = preservedFor(target.path)
  const protectedSkipped: string[] = []
  let removedCount = 0

  let isRegularFile = false
  try {
    isRegularFile = (await fs.promises.lstat(target.path)).isFile()
  }
  catch { /* fall through */ }

  if (!isRegularFile && (target.contentsOnly || keep.length > 0)) {
    // Clean contents only — keep the directory itself
    try {
      // Pre-compile skip patterns once (not per-entry)
      const skipRegexes = target.skipPatterns?.map(p => new RegExp(p)) ?? []
      const out = { errors: result.errors, kept: result.skipped, protectedSkipped, removedCount: 0 }
      await removeContentsAsync(target.path, keep, out, skipRegexes)
      removedCount = out.removedCount
    }
    catch (err) {
      if (errCode(err) !== 'ENOENT') {
        result.errors.push(isPermError(err) ? PERMISSION_DENIED_MESSAGE : (err instanceof Error ? err.message : String(err)))
        return result
      }
    }
    if (protectedSkipped.length > 0 && removedCount === 0 && result.skipped.length === 0 && result.errors.length === 0)
      result.errors.push(PERMISSION_DENIED_MESSAGE)
  }
  else {
    // Remove the entire path (or single file)
    try {
      await fs.promises.rm(target.path, { recursive: true, force: true })
    }
    catch (err) {
      if (errCode(err) !== 'ENOENT') {
        result.errors.push(isPermError(err) ? PERMISSION_DENIED_MESSAGE : (err instanceof Error ? err.message : String(err)))
        return result
      }
    }
  }

  // Honest freed-bytes accounting:
  //   - Fast path: if the directory is gone or now empty (no errors/skips),
  //     avoid spawning a redundant post-clean `du` subprocess while matching
  //     the surviving empty directory's allocated blocks on ext4/APFS.
  //   - Partial failure or kept/protected folders: re-walk surviving size and
  //     report only the real delta.
  const fastAfter = (result.errors.length === 0 && result.skipped.length === 0 && protectedSkipped.length === 0)
    ? await emptyOrGoneSize(target.path)
    : null
  let sizeAfter = fastAfter ?? 0
  if (fastAfter === null) {
    // What is left could not be sized, so neither can what went.
    const after = await sizeWithin(target.path)
    if (after === null) result.measured = false
    sizeAfter = after ?? sizeBefore
  }
  result.freedBytes = Math.max(0, sizeBefore - sizeAfter)
  result.freedFormatted = formatBytes(result.freedBytes)

  // Same reasoning as cleanDirectory: compare what the filesystem reports
  // before and after, because a directory walk cannot see a file that has
  // been unlinked while a process still holds it open. Service logs are the
  // ordinary way to hit this - deleting one a running daemon writes to frees
  // nothing until it restarts, and without saying so the app reports the full
  // size and Disk Free does not move.
  const freeAfter = freeSpaceOf(measureAt)
  result.reclaimedBytes = freeBefore !== null && freeAfter !== null ? freeAfter - freeBefore : null
  result.heldOpen = isHeldOpen(result.freedBytes, result.reclaimedBytes)

  result.success = result.errors.length === 0

  options.onProgress?.(target.id, 'done')
  return result
}

/**
 * Clean multiple targets
 */
export async function cleanTargets(
  targets: CleanTarget[],
  options: CleanOptions = {},
): Promise<{ results: CleanResult[], totalFreed: number, totalFreedFormatted: string }> {
  const results: CleanResult[] = []
  let totalFreed = 0

  if (options.dryRun) {
    // Each row still shows its own size, but a folder inside another target is
    // added once: a real run frees it once.
    const { roots } = dedupeNestedPaths(targets, t => t.path)
    const counted = new Set(roots.map(t => t.id))
    for (const target of targets) {
      const result = await cleanTarget(target, options)
      results.push(result)
      if (counted.has(target.id))
        totalFreed += result.freedBytes
    }
    return {
      results,
      totalFreed,
      totalFreedFormatted: formatBytes(totalFreed),
    }
  }

  // Avoid cleaning nested child targets that are already covered by a parent
  // target in the same sweep (e.g. `~/Library/Caches/bun` under `~/Library/Caches`).
  const { roots, covered } = dedupeNestedPaths(targets, t => t.path)

  const rootResults = new Map<string, CleanResult>()
  for (const target of roots) {
    const result = await cleanTarget(target, options)
    rootResults.set(target.id, result)
    results.push(result)
    totalFreed += result.freedBytes
  }

  for (const entry of covered) {
    const parentResult = rootResults.get(entry.coveredBy.id)
    results.push({
      targetId: entry.item.id,
      targetName: entry.item.name,
      freedBytes: 0,
      freedFormatted: '0 B',
      reclaimedBytes: null,
      heldOpen: false,
      errors: [],
      skipped: [`Covered by ${entry.coveredBy.name}`],
      success: parentResult ? parentResult.success : true,
    })
  }

  return {
    results,
    totalFreed,
    totalFreedFormatted: formatBytes(totalFreed),
  }
}

/**
 * Run a full clean across all targets matching the given categories
 */
// eslint-disable-next-line pickier/no-unused-vars
export async function cleanAll(options: CleanOptions = {}): Promise<{
  results: CleanResult[]
  totalFreed: number
  totalFreedFormatted: string
}> {
  let targets = CLEAN_TARGETS

  if (options.categories && options.categories.length > 0)
    targets = targets.filter(t => options.categories!.includes(t.category))

  if (options.skipTargets && options.skipTargets.length > 0)
    targets = targets.filter(t => !options.skipTargets!.includes(t.id))

  // A bulk clean leaves real content alone unless asked, the same rule the
  // app's Select All follows. It used to clean every caution target too.
  if (!options.includeCaution)
    targets = targets.filter(t => t.risk !== 'caution')

  // Separate sudo targets (can't run without elevation)
  const sudoTargets = targets.filter(t => t.requiresSudo)
  targets = targets.filter(t => !t.requiresSudo)

  // First scan to find existing targets with data
  const scanResults = await scanExistingTargets(targets)
  const existingTargets = scanResults.map(r => r.target)

  const result = await cleanTargets(existingTargets, options)

  // Report skipped sudo targets so callers know they were excluded
  if (sudoTargets.length > 0) {
    for (const t of sudoTargets) {
      result.results.push({
        targetId: t.id,
        targetName: t.name,
        freedBytes: 0,
        freedFormatted: '0 B',
        reclaimedBytes: null,
        heldOpen: false,
        errors: ['Requires elevated privileges (sudo)'],
        skipped: [],
        success: false,
      })
    }
  }

  return result
}

/**
 * Empty the user's Trash
 */
export async function emptyTrash(): Promise<CleanResult> {
  const trashTarget = CLEAN_TARGETS.find(t => t.id === 'trash')
  if (!trashTarget) {
    return { targetId: 'trash', targetName: 'Trash', freedBytes: 0, freedFormatted: '0 B', reclaimedBytes: null, heldOpen: false, errors: ['Trash target not found'], skipped: [], success: false }
  }
  const result = await cleanTarget(trashTarget)
  // On Linux, also remove FreeDesktop `.trashinfo` metadata alongside `Trash/files`.
  if (isLinux && result.success) {
    const infoDir = buildLinuxPaths().trashInfo
    try {
      const entries = await fs.promises.readdir(infoDir)
      for (const entry of entries) {
        await fs.promises.rm(path.join(infoDir, entry), { force: true }).catch(() => {})
      }
    }
    catch { /* Trash/info may not exist yet */ }
  }
  return result
}

/**
 * Clean a directory's contents or remove a single cleanable file (used by API routes)
 */
export async function cleanDirectory(dirPath: string, rules: PreserveRule[] = PRESERVE_RULES): Promise<{
  freedBytes: number
  measured: boolean
  reclaimedBytes: number | null
  heldOpen: boolean
  errors: string[]
  /** Folders left in place because a preserve rule covers them. */
  kept: string[]
  /** Entries skipped because macOS protects them (Data Vaults, TCC, SIP). */
  protectedSkipped: number
  /** True when the target itself could not be accessed due to macOS permissions. */
  permissionDenied: boolean
}> {
  const resolvedPath = path.resolve(dirPath)
  const check = isCleanable(resolvedPath)
  if (!check.safe) {
    return { freedBytes: 0, measured: true, reclaimedBytes: null, heldOpen: false, errors: [check.reason || 'Path is not safe'], kept: [], protectedSkipped: 0, permissionDenied: false }
  }

  let stat: fs.Stats
  try {
    stat = await fs.promises.lstat(resolvedPath)
  }
  catch (err) {
    const permissionDenied = isPermError(err)
    const missing = errCode(err) === 'ENOENT'
    const message = permissionDenied
      ? PERMISSION_DENIED_MESSAGE
      : missing
        ? 'Path does not exist'
        : (err instanceof Error && err.message ? err.message : 'Unable to inspect path')
    return {
      freedBytes: 0,
      measured: true,
      reclaimedBytes: null,
      heldOpen: false,
      errors: [message],
      kept: [],
      protectedSkipped: 0,
      permissionDenied,
    }
  }

  // Single-file targets (e.g. ~/.zcompdump, ~/.lesshst, ~/.wget-hsts): unlink
  // the file directly rather than passing it to `readdir` (which threw ENOTDIR).
  if (stat.isFile()) {
    const sizeBefore = stat.size
    const freeBefore = freeSpaceOf(path.dirname(resolvedPath))
    const errors: string[] = []
    let permissionDenied = false
    try {
      await fs.promises.rm(resolvedPath, { force: true })
    }
    catch (err) {
      if (errCode(err) !== 'ENOENT') {
        permissionDenied = isPermError(err)
        errors.push(permissionDenied ? PERMISSION_DENIED_MESSAGE : (err instanceof Error ? err.message : String(err)))
      }
    }
    const removed = errors.length === 0 ? sizeBefore : 0
    const freeAfter = freeSpaceOf(path.dirname(resolvedPath))
    const reclaimed = freeBefore !== null && freeAfter !== null ? freeAfter - freeBefore : null
    return {
      freedBytes: removed,
      measured: true,
      reclaimedBytes: reclaimed,
      heldOpen: isHeldOpen(removed, reclaimed),
      errors,
      kept: [],
      protectedSkipped: 0,
      permissionDenied,
    }
  }

  // Bounded: `getDirSize` shells out to `du`, whose own timeout cannot kill a
  // process blocked in a syscall macOS will not return from. Measuring
  // ~/Library/Caches hung indefinitely, and because the measurement came first,
  // the clean never happened at all — the button did nothing, silently, on the
  // largest category the app offers. Nothing may block the delete.
  const sizeBefore = await sizeWithin(resolvedPath)
  const errors: string[] = []

  // What the filesystem says before we touch anything. Compared afterwards,
  // this is the only number that reflects space the disk actually gave back -
  // see freeSpaceOf for why a directory walk cannot tell.
  const freeBefore = freeSpaceOf(resolvedPath)

  // This is the path the Quick Clean screen takes, with a raw path and no
  // target, so the preserve rules have to be applied here as well.
  const kept: string[] = []
  const protectedSkipped: string[] = []
  let removedCount = 0
  let permissionDenied = false
  try {
    const out = { errors, kept, protectedSkipped, removedCount: 0 }
    await removeContentsAsync(resolvedPath, preservedFor(resolvedPath, rules), out)
    removedCount = out.removedCount
  }
  catch (err) {
    if (errCode(err) !== 'ENOENT') {
      permissionDenied = isPermError(err)
      errors.push(permissionDenied ? PERMISSION_DENIED_MESSAGE : (err instanceof Error ? err.message : String(err)))
    }
  }

  // If every single entry inside the directory was blocked by macOS permissions
  // and nothing could be cleaned, report the permission block clearly rather
  // than pretending the clean succeeded. When a broad folder like
  // `~/Library/Caches` cleans 80+ app caches and skips 10 macOS Data Vaults,
  // those protected items are reported via `protectedSkipped`, not as failures.
  if (protectedSkipped.length > 0 && removedCount === 0 && kept.length === 0 && errors.length === 0) {
    permissionDenied = true
    errors.push(PERMISSION_DENIED_MESSAGE)
  }

  // Fast path: skip the second `du` walk when the clean succeeded cleanly and
  // the directory is now empty or gone, matching ext4/APFS empty-dir blocks.
  const fastAfter = (errors.length === 0 && kept.length === 0 && protectedSkipped.length === 0)
    ? await emptyOrGoneSize(resolvedPath)
    : null
  // Something is left and could not be sized: what went is unknown, and
  // counting the leftovers as freed would overstate it.
  const sizeAfter = fastAfter ?? await sizeWithin(resolvedPath)
  const measured = sizeBefore !== null && sizeAfter !== null
  const removed = measured ? Math.max(0, sizeBefore - sizeAfter) : 0

  const freeAfter = freeSpaceOf(resolvedPath)
  const reclaimed = freeBefore !== null && freeAfter !== null ? freeAfter - freeBefore : null

  return {
    freedBytes: removed,
    // False when the directory could not be measured in time. The clean still
    // happened; the byte count is the part we do not know, and reporting an
    // unmeasured clean as "0 B freed" reads as a failure when it was not.
    measured,
    // What the filesystem gave back. Null when it could not be read, and
    // noisy by nature - other processes write while we work - so it is
    // reported beside `freedBytes` rather than replacing it.
    reclaimedBytes: reclaimed,
    // True when a substantial delete freed almost nothing, which on Unix
    // means something still holds those files open: the directory entries are
    // gone and the blocks are not. Deleting a log a running service writes to
    // is the ordinary way to hit this, and without saying so the app reports
    // hundreds of megabytes while Disk Free sits still.
    heldOpen: isHeldOpen(removed, reclaimed),
    errors,
    kept,
    protectedSkipped: protectedSkipped.length,
    permissionDenied,
  }
}

/**
 * Below this, the free-space comparison says nothing worth acting on.
 *
 * The delta is shared with every other process on the machine, so a small
 * delete can show almost any figure for reasons that have nothing to do with
 * held-open files.
 */
const HELD_OPEN_FLOOR = 50 * 1024 * 1024

/**
 * The share of a delete that must fail to materialise before we call it held.
 *
 * This started at half, which is far too loose: a browser writing its cache
 * while a 60 MB clean runs is enough to swallow the difference, and the app
 * would tell a user their space had not come back when it had. Five per cent
 * means the disk gave back essentially nothing, which concurrent writes have
 * to work much harder to fake.
 *
 * It errs the other way now - a genuinely held-open delete alongside heavy
 * concurrent freeing can slip past unflagged. That is the right direction to
 * be wrong in: the headline figure is `freedBytes` either way, and a missing
 * note is better than a false one.
 */
const HELD_OPEN_SHARE = 0.05

function isHeldOpen(removed: number, reclaimed: number | null): boolean {
  if (reclaimed === null || removed < HELD_OPEN_FLOOR)
    return false
  return reclaimed <= removed * HELD_OPEN_SHARE
}

/** How long a directory gets to report its size before the clean proceeds anyway. */
const SIZE_TIMEOUT_MS = 10_000

async function emptyOrGoneSize(dirPath: string): Promise<number | null> {
  try {
    const entries = await fs.promises.readdir(dirPath)
    if (entries.length > 0) return null
    if (process.platform === 'win32') return 0
    const st = await fs.promises.lstat(dirPath)
    return typeof st.blocks === 'number' && st.blocks >= 0 ? st.blocks * 512 : 0
  }
  catch (err) {
    return (err as NodeJS.ErrnoException)?.code === 'ENOENT' ? 0 : null
  }
}

/** The size of a folder, or null if it could not be measured in time. */
async function sizeWithin(dirPath: string): Promise<number | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      measureDirSize(dirPath).then(size => size.reason === 'timeout' ? null : size.bytes),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), SIZE_TIMEOUT_MS)
      }),
    ])
  }
  catch {
    return null
  }
  finally {
    if (timer) clearTimeout(timer)
  }
}
