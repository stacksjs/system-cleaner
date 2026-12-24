import * as fs from 'node:fs'
import * as path from 'node:path'
import process from 'node:process'
import { execFile, HOME, isSystemProtectedCache, isWithin, SANDBOXED } from '@system-cleaner/core'

const RM_BIN = process.platform !== 'win32' && !SANDBOXED && fs.existsSync('/bin/rm') ? '/bin/rm' : null
const RM_BATCH_SIZE = 48
const RM_ARG_BYTES = 32_768
const IS_HOME_APP = typeof (globalThis as Record<string, unknown>).__zigjs_require === 'function'
  || (typeof Bun !== 'undefined' && (Bun as unknown as { revision?: string }).revision === 'home-zig-js')

/** Says whether one entry of a folder stays. */
type EntryTest = (name: string, full: string) => boolean

/**
 * Folders that survive a clean even when a target or a raw path covers them.
 *
 * `~/.claude/projects` holds two different things. Each project folder has its
 * session transcripts, which "Claude Code Session History" exists to remove,
 * and a `memory/` folder: the notes Claude Code keeps about the user and the
 * project across sessions. Nothing rebuilds those, and nothing about the row
 * said they would go. On 2026-11-23 one Quick Clean of that row took every
 * project's memory with the transcripts.
 *
 * A rule here is enforced wherever deletion happens - `cleanTarget`,
 * `cleanDirectory` and so `/clean-dir` - so it holds whichever path a clean
 * starts from: the target, `~/.claude`, or a single project folder.
 */
export interface PreserveRule {
  /** Absolute folder the pattern is relative to. */
  root: string
  /**
   * Path segments below `root`. `*` matches any one folder; a RegExp matches
   * entries of any kind by name, and a function makes the test for one clean.
   */
  pattern: Array<string | RegExp | (() => EntryTest)>
  /** Why it is kept, for the next person reading this list. */
  why: string
}

/** Written to this recently means a session is probably still running. */
export const SESSION_ACTIVE_MS = 10 * 60_000

/** Sessions a running Claude Code process says it has open. */
export function openClaudeSessions(home = HOME): Set<string> {
  const open = new Set<string>()
  const root = path.join(home, '.claude', 'sessions')
  let entries: string[]
  try { entries = fs.readdirSync(root) }
  catch { return open }
  for (const entry of entries) {
    if (!/^\d+\.json$/.test(entry)) continue
    try {
      const { pid, sessionId } = JSON.parse(fs.readFileSync(path.join(root, entry), 'utf8'))
      if (typeof sessionId !== 'string') continue
      try { process.kill(pid, 0) }
      catch (error) { if (errCode(error) === 'ESRCH') continue }
      open.add(sessionId)
    }
    catch { /* Written while it was being read. The date check still applies. */ }
  }
  return open
}

function writtenRecently(file: string): boolean {
  return Date.now() - (fs.lstatSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0) < SESSION_ACTIVE_MS
}

/** A session is a transcript and often a folder of the same name; both stay while it is in use. */
export function sessionInUse(home = HOME): EntryTest {
  const open = openClaudeSessions(home)
  return (name, full) => {
    const session = name.replace(/\.jsonl$/, '')
    return open.has(session) || writtenRecently(full) || writtenRecently(path.join(path.dirname(full), `${session}.jsonl`))
  }
}

export const PRESERVE_RULES: PreserveRule[] = [
  {
    root: path.join(HOME, '.claude', 'projects'),
    pattern: ['*', 'memory'],
    why: 'Claude Code memory: notes kept across sessions that nothing rebuilds',
  },
  {
    // The recents lists and the Finder sidebar share this folder. Anything not
    // named as a recents list is something the user arranged by hand.
    root: path.join(HOME, 'Library/Application Support/com.apple.sharedfilelist'),
    pattern: [/^(?!.*Recent)/],
    why: 'Finder sidebar favourites, servers and tags, which nothing rebuilds',
  },
  {
    root: path.join(HOME, '.claude', 'projects'),
    pattern: ['*', () => sessionInUse()],
    why: 'Claude Code sessions open right now, which would lose their transcript mid-run',
  },
  {
    root: path.join(HOME, '.codex', 'sessions'),
    pattern: ['*', '*', '*', () => (_name, full) => writtenRecently(full)],
    why: 'Codex sessions running right now',
  },
]

function real(p: string): string {
  try {
    return fs.realpathSync(p)
  }
  catch {
    return path.resolve(p)
  }
}

/** Every existing folder a rule names, as real paths. */
function expand(rule: PreserveRule): string[] {
  let found = [real(rule.root)]
  for (const segment of rule.pattern) {
    const next: string[] = []
    const test = typeof segment === 'function' ? segment() : null
    for (const dir of found) {
      if (segment === '*' || typeof segment !== 'string') {
        let entries: fs.Dirent[] = []
        try {
          entries = fs.readdirSync(dir, { withFileTypes: true })
        }
        catch {
          continue
        }
        for (const e of entries) {
          if (test ? test(e.name, path.join(dir, e.name)) : segment instanceof RegExp ? segment.test(e.name) : e.isDirectory())
            next.push(path.join(dir, e.name))
        }
      }
      else if (fs.existsSync(path.join(dir, segment))) {
        next.push(path.join(dir, segment))
      }
    }
    found = next
  }
  return found
}

/**
 * The preserved folders a clean of `dir` could reach: those inside it, and the
 * one it sits in when `dir` is itself inside a preserved folder.
 */
export function preservedFor(dir: string, rules: PreserveRule[] = PRESERVE_RULES): string[] {
  const target = real(dir)
  return rules
    .flatMap(expand)
    .filter(kept => isWithin(kept, target) || isWithin(target, kept))
}

export interface RemoveContentsReport {
  errors: string[]
  kept: string[]
  /** Entries skipped because macOS protects them (Data Vaults, TCC, SIP). */
  protectedSkipped?: string[]
  /** Number of entries successfully removed. */
  removedCount?: number
}

function errCode(err: unknown): string | undefined {
  return (err as NodeJS.ErrnoException | undefined)?.code
}

function isPermErr(err: unknown): boolean {
  const code = errCode(err)
  return code === 'EPERM' || code === 'EACCES'
}

/**
 * Remove everything inside `dir` except the `keep` folders.
 *
 * An entry that holds a kept folder is opened and cleaned one level down
 * instead of removed, so the transcripts beside a `memory/` folder still go.
 * Entries matching `skip` (a target's skipPatterns) are left alone at the top
 * level, as before.
 */
export function removeContents(
  dir: string,
  keep: string[],
  out: RemoveContentsReport,
  skip: RegExp[] = [],
): void {
  const base = real(dir)
  const realKeep = keep.map(real)
  let entries: string[]
  try {
    entries = fs.readdirSync(dir)
  }
  catch (err) {
    if (errCode(err) === 'ENOENT') return
    if (out.protectedSkipped && isPermErr(err))
      out.protectedSkipped.push(path.basename(dir))
    else
      out.errors.push(`${path.basename(dir)}: ${err instanceof Error ? err.message : String(err)}`)
    return
  }
  for (const entry of entries) {
    if (skip.some(r => r.test(entry))) {
      out.kept.push(entry)
      continue
    }
    const entryPath = path.join(dir, entry)
    const realEntry = path.join(base, entry)
    if (isSystemProtectedCache(realEntry)) {
      out.protectedSkipped?.push(entry)
      continue
    }
    if (realKeep.some(kept => isWithin(realEntry, kept))) {
      out.kept.push(realEntry)
      continue
    }
    if (realKeep.some(kept => isWithin(kept, realEntry))) {
      try {
        removeContents(entryPath, realKeep, out)
      }
      catch (err) {
        if (errCode(err) === 'ENOENT') continue
        if (out.protectedSkipped && isPermErr(err))
          out.protectedSkipped.push(entry)
        else
          out.errors.push(`${entry}: ${err instanceof Error ? err.message : String(err)}`)
      }
      continue
    }
    try {
      fs.rmSync(entryPath, { recursive: true, force: true })
      out.removedCount = (out.removedCount ?? 0) + 1
    }
    catch (err) {
      if (errCode(err) === 'ENOENT') continue
      if (out.protectedSkipped && isPermErr(err))
        out.protectedSkipped.push(entry)
      else
        out.errors.push(`${entry}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
}

const REMOVE_CONCURRENCY = 8

/**
 * Async version of {@link removeContents} so cleaning large directories
 * (`Xcode DerivedData`, `node_modules`, Trash) never blocks the agent thread.
 */
export async function removeContentsAsync(
  dir: string,
  keep: string[],
  out: RemoveContentsReport,
  skip: RegExp[] = [],
): Promise<void> {
  const base = real(dir)
  const realKeep = keep.map(real)
  let entries: string[]
  try {
    entries = await fs.promises.readdir(dir)
  }
  catch (err) {
    if (errCode(err) === 'ENOENT') return
    if (out.protectedSkipped && isPermErr(err))
      out.protectedSkipped.push(path.basename(dir))
    else
      out.errors.push(`${path.basename(dir)}: ${err instanceof Error ? err.message : String(err)}`)
    return
  }
  const toRemove: Array<{ entry: string, entryPath: string }> = []

  for (const entry of entries) {
    if (skip.some(r => r.test(entry))) {
      out.kept.push(entry)
      continue
    }
    const entryPath = path.join(dir, entry)
    const realEntry = path.join(base, entry)
    if (isSystemProtectedCache(realEntry)) {
      out.protectedSkipped?.push(entry)
      continue
    }
    if (realKeep.some(kept => isWithin(realEntry, kept))) {
      out.kept.push(realEntry)
      continue
    }
    if (realKeep.some(kept => isWithin(kept, realEntry))) {
      try {
        await removeContentsAsync(entryPath, realKeep, out)
      }
      catch (err) {
        if (errCode(err) === 'ENOENT') continue
        if (out.protectedSkipped && isPermErr(err))
          out.protectedSkipped.push(entry)
        else
          out.errors.push(`${entry}: ${err instanceof Error ? err.message : String(err)}`)
      }
      continue
    }
    toRemove.push({ entry, entryPath })
  }

  async function removeEntriesFallback(items: Array<{ entry: string, entryPath: string }>): Promise<void> {
    for (let i = 0; i < items.length; i += REMOVE_CONCURRENCY) {
      await Promise.all(items.slice(i, i + REMOVE_CONCURRENCY).map(async ({ entry, entryPath }) => {
        try {
          await fs.promises.rm(entryPath, { recursive: true, force: true })
          out.removedCount = (out.removedCount ?? 0) + 1
        }
        catch (err) {
          if (errCode(err) === 'ENOENT') return
          if (out.protectedSkipped && isPermErr(err))
            out.protectedSkipped.push(entry)
          else
            out.errors.push(`${entry}: ${err instanceof Error ? err.message : String(err)}`)
        }
      }))
    }
  }

  // On non-sandboxed POSIX, run `/bin/rm -rf -- ...` in a native child process
  // whenever running in `home-app` (where `fs.promises.rm` executes synchronously
  // on the HTTP server thread) or on larger directories under Bun, so deleting
  // 100k+ file trees (`node_modules`, `.zig-cache`, `DerivedData`) never freezes
  // the agent or causes WKWebView `Load failed` drops and `git` timeouts.
  if (RM_BIN && toRemove.length > 0 && (IS_HOME_APP || toRemove.length >= 8)) {
    const chunks: Array<Array<{ entry: string, entryPath: string }>> = []
    let current: Array<{ entry: string, entryPath: string }> = []
    let argBytes = 0
    for (const item of toRemove) {
      const len = Buffer.byteLength(item.entryPath) + 1
      if (current.length >= RM_BATCH_SIZE || (current.length > 0 && argBytes + len > RM_ARG_BYTES)) {
        chunks.push(current)
        current = []
        argBytes = 0
      }
      current.push(item)
      argBytes += len
    }
    if (current.length > 0) chunks.push(current)

    for (const chunk of chunks) {
      const res = await execFile([RM_BIN, '-rf', '--', ...chunk.map(c => c.entryPath)], { timeout: 120_000 })
      if (res.ok) {
        out.removedCount = (out.removedCount ?? 0) + chunk.length
        continue
      }
      // Partial failure (e.g. macOS Data Vault EPERM on one sibling): count
      // every item already removed and only fall back to per-entry fs.promises.rm
      // on survivors so protectedSkipped and per-entry error messages stay exact.
      const survivors: Array<{ entry: string, entryPath: string }> = []
      for (const item of chunk) {
        try {
          await fs.promises.lstat(item.entryPath)
          survivors.push(item)
        }
        catch {
          out.removedCount = (out.removedCount ?? 0) + 1
        }
      }
      if (survivors.length > 0)
        await removeEntriesFallback(survivors)
    }
    return
  }

  await removeEntriesFallback(toRemove)
}
