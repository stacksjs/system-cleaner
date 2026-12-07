import { execFile } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'
import { appleScriptEscape, exec, SANDBOXED } from '@system-cleaner/core'
import { recycle } from './recycle-windows'
import { moveManyToFreeDesktopTrash, moveToFreeDesktopTrash } from './trash-linux'
import { trashWithFoundation } from './trash-native'

/**
 * Which recoverable-deletion mechanism this platform has.
 *
 * macOS uses `/usr/bin/trash` (or Finder/Foundation in sandbox). Windows uses
 * the Recycle Bin shell API. Linux implements the FreeDesktop.org Trash
 * specification (`$XDG_DATA_HOME/Trash/{files,info}`).
 */
const IS_WINDOWS = process.platform === 'win32'
const IS_LINUX = process.platform === 'linux'
const SYSTEM_TRASH = '/usr/bin/trash'
const hasSystemTrash = process.platform === 'darwin' && fs.existsSync(SYSTEM_TRASH)
const runFile = promisify(execFile)

export interface MoveToTrashOptions {
  /**
   * If true, fall back to a permanent `rm -rf` when AppleScript can't move
   * to Trash (e.g. headless / SSH sessions where Finder is unavailable).
   *
   * Default `false` — historically the function silently fell back to
   * permanent deletion any time osascript failed, violating the API's
   * "recoverable" contract. Now you must opt in explicitly.
   */
  permanent?: boolean
}

/**
 * Move a path to Trash (recoverable deletion).
 * Path validation rejects empty, root, relative, null-byte, and traversal
 * paths.
 */
// eslint-disable-next-line pickier/no-unused-vars
export async function moveToTrash(
  targetPath: string,
  options: MoveToTrashOptions = {},
): Promise<{ success: boolean, error?: string, permanentlyDeleted?: boolean }> {
  const check = validateTrashPath(targetPath)
  if (!check.ok)
    return { success: false, error: check.error }

  const { absPath } = check

  const outcome = IS_WINDOWS
    ? await recycle([absPath], 30_000)
    : IS_LINUX
      ? await moveToFreeDesktopTrash(absPath)
      : await viaFinder(absPath)

  if (outcome.ok)
    return { success: true }

  if (!options.permanent) {
    return {
      success: false,
      error: `Could not move to ${IS_WINDOWS ? 'the Recycle Bin' : 'Trash'}: ${outcome.error || 'failed'}. `
        + 'Pass { permanent: true } to delete permanently.',
    }
  }

  try {
    fs.rmSync(absPath, { recursive: true, force: true })
    return { success: true, permanentlyDeleted: true }
  }
  catch (err) {
    return { success: false, error: err instanceof Error ? err.message : 'Failed to delete' }
  }
}

async function viaSystemTrash(paths: string[]): Promise<{ ok: boolean, error?: string }> {
  try {
    const timeout = paths.length > 1 ? 60_000 : 30_000
    await runFile(SYSTEM_TRASH, paths.map(target => path.resolve(target)), { timeout })
    return { ok: true }
  }
  catch (error) {
    const failure = error as Error & { stderr?: string }
    return { ok: false, error: failure.stderr?.trim() || failure.message }
  }
}

/** Use the native Trash command where available, with Finder on older macOS. */
async function viaFinderBatch(batch: string[]): Promise<{ ok: boolean, error?: string }> {
  // The sandbox refuses Apple Events to Finder. Foundation moves one item per
  // call, so a batch is a loop that stops at the first failure, which sends
  // the caller to its per-path retry exactly as a failed AppleScript would.
  if (SANDBOXED) {
    for (const p of batch) {
      const moved = trashWithFoundation(path.resolve(p))
      if (!moved.ok) return moved
    }
    return { ok: true }
  }
  if (hasSystemTrash) return viaSystemTrash(batch)

  const list = batch
    .map(p => `POSIX file "${appleScriptEscape(path.resolve(p))}"`)
    .join(', ')
  const script = `tell application "Finder" to delete {${list}}`
  const result = await exec(`osascript -e ${shellSafe(script)}`, { timeout: 120_000 })
  return result.ok ? { ok: true } : { ok: false, error: result.stderr || 'osascript failed' }
}

/** Finder's Trash, via AppleScript. macOS only. */
async function viaFinder(absPath: string): Promise<{ ok: boolean, error?: string }> {
  if (SANDBOXED) return trashWithFoundation(absPath)
  if (hasSystemTrash) return viaSystemTrash([absPath])
  // AppleScript escape order matters: escape backslashes first, then double
  // quotes — otherwise an injected `\"` smuggles a quote through.
  const script = `tell application "Finder" to delete POSIX file "${appleScriptEscape(absPath)}"`
  const result = await exec(`osascript -e ${shellSafe(script)}`, { timeout: 30_000 })
  return result.ok ? { ok: true } : { ok: false, error: result.stderr || 'osascript failed' }
}

/**
 * Wrap a string in shell-safe single quotes (POSIX `'...'`). Used to pass
 * an AppleScript program as a single arg through `sh -c`. Embedded single
 * quotes are encoded as `'\''`.
 */
function shellSafe(s: string): string {
  return `'${s.replace(/'/g, '\'\\\'\'')}'`
}

/**
 * Largest number of paths handed to a single AppleScript call.
 *
 * The whole list is interpolated into one program string, so the cap keeps
 * that program well short of the length at which `osascript` starts to
 * struggle, while still turning a 500-file selection into three round trips
 * instead of five hundred.
 */
const TRASH_BATCH_SIZE = 100

/**
 * Validate a single path for deletion. Shared by the one-at-a-time and
 * batched paths so both reject exactly the same inputs.
 */
function validateTrashPath(targetPath: string): { ok: true, absPath: string } | { ok: false, error: string } {
  if (typeof targetPath !== 'string' || targetPath.length === 0)
    return { ok: false, error: 'Invalid path' }
  if (targetPath.includes('\0') || /(?:^|[\\/])\.\.(?:$|[\\/])/.test(targetPath))
    return { ok: false, error: 'Path traversal detected' }

  const absPath = path.resolve(targetPath)
  if (!absPath || absPath === '/' || path.parse(absPath).root === absPath)
    return { ok: false, error: 'Invalid path' }

  return { ok: true, absPath }
}

/**
 * Move many paths to Trash in as few Finder round trips as possible.
 *
 * `moveMultipleToTrash` issues one `osascript` per path, which is fine for a
 * handful and painful for the several hundred a bulk selection produces —
 * each spawn costs more than the deletion itself. This batches them into one
 * AppleScript per {@link TRASH_BATCH_SIZE} paths.
 *
 * A batch that fails is retried one path at a time, so a single undeletable
 * file (locked, permission-denied, already gone) costs its own error rather
 * than taking the other ninety-nine down with it.
 */
// eslint-disable-next-line pickier/no-unused-vars
export async function moveManyToTrash(
  paths: string[],
  options: MoveToTrashOptions = {},
): Promise<{
  succeeded: string[]
  failed: { path: string, error: string }[]
}> {
  const succeeded: string[] = []
  const failed: { path: string, error: string }[] = []

  // Deeper paths first, so a child is gone before its parent is considered.
  // Split on either separator: `split('/')` returns one segment for every
  // backslash path, so on Windows every depth compared equal and the ordering
  // this relies on silently stopped happening.
  const depth = (p: string): number => p.split(/[\\/]+/).length
  const sorted = [...paths].sort((a, b) => depth(b) - depth(a))

  const valid: string[] = []
  for (const p of sorted) {
    const check = validateTrashPath(p)
    if (!check.ok) {
      failed.push({ path: p, error: check.error })
      continue
    }
    try {
      await fs.promises.lstat(p)
      valid.push(p)
    }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENOENT' || code === 'ENOTDIR')
        failed.push({ path: p, error: 'Path does not exist' })
      else
        valid.push(p)
    }
  }

  for (let i = 0; i < valid.length; i += TRASH_BATCH_SIZE) {
    const batch = valid.slice(i, i + TRASH_BATCH_SIZE)

    const result = IS_WINDOWS
      ? await recycle(batch.map(p => path.resolve(p)))
      : IS_LINUX
        ? await moveManyToFreeDesktopTrash(batch)
        : await viaFinderBatch(batch)

    if (result.ok) {
      succeeded.push(...batch)
      continue
    }

    // A batch can fail *after* Finder has already moved some of the items —
    // an Automation consent prompt, for instance, errors the script while the
    // deletions before it stand. Retrying those would ask Finder to trash a
    // path that no longer exists, so the failure is reported against a file
    // that is in fact gone, and its bytes go uncounted. Check the disk first:
    // whatever is no longer there succeeded.
    const remaining: string[] = []
    for (const p of batch) {
      try {
        await fs.promises.lstat(p)
        remaining.push(p)
      }
      catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (code === 'ENOENT' || code === 'ENOTDIR') succeeded.push(p)
        else remaining.push(p)
      }
    }

    // Fall back to individual deletes so one bad path does not fail the batch.
    for (const p of remaining) {
      const single = await moveToTrash(p, options)
      if (single.success)
        succeeded.push(p)
      else
        failed.push({ path: p, error: single.error || 'Unknown error' })
    }
  }

  return { succeeded, failed }
}

/**
 * Move multiple paths to Trash, processing deeper paths first to avoid
 * parent/child conflicts.
 */
// eslint-disable-next-line pickier/no-unused-vars
export async function moveMultipleToTrash(
  paths: string[],
  options: MoveToTrashOptions = {},
): Promise<{
  succeeded: string[]
  failed: { path: string, error: string }[]
}> {
  const sorted = [...paths].sort((a, b) => b.split(/[\\/]+/).length - a.split(/[\\/]+/).length)

  const succeeded: string[] = []
  const failed: { path: string, error: string }[] = []

  for (const p of sorted) {
    const result = await moveToTrash(p, options)
    if (result.success) {
      succeeded.push(p)
    }
    else {
      failed.push({ path: p, error: result.error || 'Unknown error' })
    }
  }

  return { succeeded, failed }
}
