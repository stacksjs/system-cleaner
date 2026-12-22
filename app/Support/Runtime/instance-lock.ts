import * as fs from 'node:fs'
import * as path from 'node:path'
import process from 'node:process'

/**
 * Single-instance launcher lock and orphan-agent parent watchdog.
 *
 * Kept outside `app/Desktop/launcher.ts` (for the same reason as
 * `agent-port.ts`): importing `launcher.ts` starts an agent and opens a
 * window, so the pure lifecycle primitives live here where unit tests can
 * exercise stale-lock recovery, live-PID handoff, and watchdog teardown.
 */

export interface InstanceLockResult {
  acquired: boolean
  existingPid: number | null
  release: () => void
}

export type ProcessAliveCheck = (pid: number) => boolean

/**
 * Probe whether `pid` is still alive in the OS process table.
 *
 * `kill(pid, 0)` sends no signal: it succeeds if the process exists and we may
 * signal it, throws `EPERM` if it exists under another UID, and throws `ESRCH`
 * once the process is gone.
 */
export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0)
    return false
  try {
    process.kill(pid, 0)
    return true
  }
  catch (err) {
    // Only ESRCH definitively means the process is gone; EPERM (or any
    // unexpected platform errno) conservatively assumes it is still alive.
    return (err as NodeJS.ErrnoException)?.code !== 'ESRCH'
  }
}

export function parseParentPid(raw: string | undefined): number | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const pid = Number(trimmed)
  return Number.isSafeInteger(pid) && pid > 1 ? pid : null
}

function readLockPid(lockFile: string): number | null {
  let raw: string
  try {
    raw = fs.readFileSync(lockFile, 'utf8').trim()
  }
  catch {
    return null
  }
  if (!raw) return null
  if (/^\d+$/.test(raw)) {
    const pid = Number(raw)
    return Number.isSafeInteger(pid) && pid > 0 ? pid : null
  }
  try {
    const parsed = JSON.parse(raw) as { pid?: unknown }
    if (typeof parsed?.pid === 'number' && Number.isSafeInteger(parsed.pid) && parsed.pid > 0)
      return parsed.pid
  }
  catch {
    return null
  }
  return null
}

function createLockFileExclusive(lockFile: string, pid: number): boolean {
  const fd = fs.openSync(lockFile, 'wx')
  try {
    fs.writeFileSync(fd, `${JSON.stringify({ pid, startedAt: Date.now() })}\n`, 'utf8')
  }
  finally {
    fs.closeSync(fd)
  }
  return true
}

/**
 * Claim exclusive ownership of `lockFile` for `pid`.
 *
 * Recovers automatically from stale locks left behind by a force-quit
 * (`SIGKILL`) or power loss, and fails open on read-only filesystems so a
 * permission issue on the lock path never prevents launching the app.
 */
export function acquireInstanceLock(
  lockFile: string,
  pid: number = process.pid,
  isAlive: ProcessAliveCheck = isProcessAlive,
): InstanceLockResult {
  let released = false
  const release = (): void => {
    if (released) return
    released = true
    try {
      // Only remove the lock if we still own it.
      const holder = readLockPid(lockFile)
      if (holder === pid)
        fs.unlinkSync(lockFile)
    }
    catch {
      // Already removed or unreachable.
    }
  }

  try {
    fs.mkdirSync(path.dirname(lockFile), { recursive: true })
  }
  catch {
    return { acquired: true, existingPid: null, release: () => {} }
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      createLockFileExclusive(lockFile, pid)
      return { acquired: true, existingPid: null, release }
    }
    catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code
      if (code !== 'EEXIST')
        return { acquired: true, existingPid: null, release: () => {} }

      const existingPid = readLockPid(lockFile)
      if (existingPid !== null && existingPid !== pid && isAlive(existingPid))
        return { acquired: false, existingPid, release: () => {} }

      // Stale or corrupt lockfile: clear it and retry once.
      try {
        fs.unlinkSync(lockFile)
      }
      catch {
        // Another instance may have just cleared or replaced it.
      }
    }
  }

  return {
    acquired: false,
    existingPid: readLockPid(lockFile),
    release: () => {},
  }
}

export interface HandoffOptions {
  lockFile: string
  port: number
  pid?: number
  /** Wait briefly before handing off so `craft.app.relaunch()` can finish quitting. */
  relaunchGraceMs?: number
  pollIntervalMs?: number
  isAlive?: ProcessAliveCheck
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>
}

export type HandoffOutcome =
  | { action: 'launch', lock: InstanceLockResult }
  | { action: 'handed-off', existingPid: number | null }

/**
 * Coordinate a launch against any already-running instance.
 *
 * - Normal first launch or post-crash launch: claims the lock immediately.
 * - Relaunch (`craft.app.relaunch()` / `--updated`), where the old process
 *   exits shortly after spawning the new one: waits briefly for the old PID to
 *   exit, claims the lock, and launches cleanly on the same remembered port.
 * - Duplicate launch while another copy is genuinely alive: pings `/__focus`
 *   on the existing agent so the running window comes forward, then exits.
 */
export async function coordinateSingleInstance(options: HandoffOptions): Promise<HandoffOutcome> {
  const pid = options.pid ?? process.pid
  const isAlive = options.isAlive ?? isProcessAlive
  const fetchImpl = options.fetchImpl ?? fetch
  const relaunchGraceMs = options.relaunchGraceMs ?? 400
  const pollIntervalMs = options.pollIntervalMs ?? 60

  const first = acquireInstanceLock(options.lockFile, pid, isAlive)
  if (first.acquired)
    return { action: 'launch', lock: first }

  // Wait briefly in case the previous launcher is mid-relaunch and exiting now.
  const graceDeadline = Date.now() + relaunchGraceMs
  while (Date.now() < graceDeadline) {
    if (first.existingPid !== null && !isAlive(first.existingPid)) {
      const retry = acquireInstanceLock(options.lockFile, pid, isAlive)
      if (retry.acquired)
        return { action: 'launch', lock: retry }
    }
    await new Promise(resolve => setTimeout(resolve, pollIntervalMs))
  }

  // The other instance is still alive: ask its agent to focus the existing app.
  if (options.port > 0) {
    const ok = await notifyExistingInstance(options.port, fetchImpl)
    if (ok)
      return { action: 'handed-off', existingPid: first.existingPid }
  }

  // If the agent wasn't reachable, the previous instance may still be shutting
  // down (e.g. a slow graceful exit during update). Wait up to 2s to see if it
  // disappears; if it does, take over cleanly.
  const shutdownDeadline = Date.now() + 2000
  while (Date.now() < shutdownDeadline) {
    if (first.existingPid === null || !isAlive(first.existingPid)) {
      const retry = acquireInstanceLock(options.lockFile, pid, isAlive)
      if (retry.acquired)
        return { action: 'launch', lock: retry }
    }
    await new Promise(resolve => setTimeout(resolve, pollIntervalMs))
  }

  // Retry focus handoff once more in case the first instance just finished booting.
  if (options.port > 0)
    await notifyExistingInstance(options.port, fetchImpl)

  return { action: 'handed-off', existingPid: first.existingPid }
}

export async function notifyExistingInstance(
  port: number,
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response> = fetch,
  timeoutMs = 1500,
): Promise<boolean> {
  if (!Number.isInteger(port) || port < 1025 || port > 65535)
    return false
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetchImpl(`http://127.0.0.1:${port}/__focus`, {
      method: 'POST',
      signal: controller.signal,
    })
    return res.ok
  }
  catch {
    return false
  }
  finally {
    clearTimeout(timer)
  }
}

/**
 * Watch the launcher PID from the spawned agent process so an abrupt crash or
 * `SIGKILL` of the launcher never strands an orphan agent holding the port and
 * SQLite database open.
 */
export function startParentWatchdog(
  parentPid: number,
  onOrphan: () => void,
  options?: { intervalMs?: number, isAlive?: ProcessAliveCheck },
): () => void {
  const intervalMs = options?.intervalMs ?? 2500
  const isAlive = options?.isAlive ?? isProcessAlive
  let stopped = false

  const check = (): void => {
    if (stopped) return
    if (!isAlive(parentPid)) {
      stopped = true
      clearInterval(timer)
      onOrphan()
    }
  }

  const timer = setInterval(check, intervalMs)
  if (typeof (timer as { unref?: () => void }).unref === 'function')
    (timer as { unref: () => void }).unref()

  // Also check promptly on the next tick in case the parent died during boot.
  const initial = setTimeout(check, Math.min(intervalMs, 250))
  if (typeof (initial as { unref?: () => void }).unref === 'function')
    (initial as { unref: () => void }).unref()

  return () => {
    stopped = true
    clearInterval(timer)
    clearTimeout(initial)
  }
}
