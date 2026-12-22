import * as fs from 'node:fs'
import * as os from 'node:os'
import { exec, formatBytes, getDirSize, isLinux, isPathSafe, isWindows } from '@system-cleaner/core'
import { parseTasklist, parseUnixPsOutput } from '@system-cleaner/monitor'
import type { AppInfo, UninstallOptions, UninstallResult } from './types'
import { moveToTrash } from '@system-cleaner/disk'
import { findRemnants } from './remnants'

/**
 * Fully uninstall an application and all its remnants
 */
export async function uninstallApp(app: AppInfo, options: UninstallOptions = {}): Promise<UninstallResult> {
  const result: UninstallResult = {
    app,
    removedPaths: [],
    errors: [],
    totalFreed: 0,
    totalFreedFormatted: '0 B',
    success: false,
  }

  options.onProgress?.('Scanning for remnants...')
  const mode = options.mode ?? 'trash'
  const removePath = options.removePath ?? removeFromDisk
  const remnants = options.deep !== false
    ? (await findRemnants(app, { installedBundleIds: options.installedBundleIds }))
        .filter(remnant => options.includeUserData || !remnant.holdsUserData)
    : []

  // The app goes first, and nothing else is touched if it cannot go. In the
  // other order a permission error on the bundle left an app that still
  // launched and had lost everything it knew. The rest are deepest first, so a
  // child is never looked for after its parent went.
  const removalPaths = [
    app.path,
    ...remnants.map(r => r.path).sort((a, b) => b.split('/').length - a.split('/').length),
  ]

  for (const targetPath of removalPaths) {
    const isApp = targetPath === app.path
    const safety = isPathSafe(targetPath)
    if (!safety.safe) {
      result.errors.push(`Skipped ${targetPath}: ${safety.reason}`)
      if (isApp) break
      continue
    }

    const size = await getSafeDirSize(targetPath)
    if (options.dryRun) {
      result.totalFreed += size
      result.removedPaths.push(targetPath)
      continue
    }

    options.onProgress?.(`Removing ${targetPath}`)
    const removal = await removePath(targetPath, mode)
    if (!removal.success) {
      result.errors.push(`${targetPath}: ${removal.error ?? 'Could not be removed'}`)
      if (isApp) break
      continue
    }
    result.totalFreed += size
    result.removedPaths.push(targetPath)
  }

  result.totalFreedFormatted = formatBytes(result.totalFreed)
  // Success only if all paths were removed without errors
  result.success = result.errors.length === 0
  return result
}

async function removeFromDisk(target: string, mode: 'trash' | 'permanent'): Promise<{ success: boolean, error?: string }> {
  if (mode === 'trash')
    return moveToTrash(target)
  try {
    await fs.promises.rm(target, { recursive: true, force: true })
    return { success: true }
  }
  catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) }
  }
}

/** How long a process gets to quit on its own, and then to go once killed. */
const QUIT_GRACE_MS = 1500
const KILL_WAIT_MS = 1000

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  }
  catch (err) {
    return (err as NodeJS.ErrnoException)?.code === 'EPERM'
  }
}

async function gone(pid: number, withinMs: number): Promise<boolean> {
  const deadline = Date.now() + withinMs
  while (isRunning(pid)) {
    if (Date.now() >= deadline) return false
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  return true
}

/**
 * Stop one of the current user's own processes.
 *
 * It is asked to quit first and killed only if it does not. Success means it is
 * gone: a process that ignored the request used to be reported as stopped.
 *
 * `expectedName` is the name the person was looking at. A pid is handed out
 * again once its process ends, so without it a slow click can stop something
 * else entirely.
 */
export async function killProcess(pid: number, expectedName?: string): Promise<{ success: boolean, error?: string }> {
  if (!Number.isInteger(pid) || pid <= 0)
    return { success: false, error: 'Invalid PID' }

  const owned = isWindows ? await ownedOnWindows(pid) : await ownedOnPosix(pid)
  if (!owned.ok)
    return { success: false, error: owned.error }
  if (expectedName !== undefined && owned.name !== expectedName)
    return { success: false, error: `${expectedName} has already quit. Its number now belongs to ${owned.name}, which was left alone.` }

  try {
    // Node maps SIGTERM onto TerminateProcess on Windows, so the same call
    // works on both.
    process.kill(pid, 'SIGTERM')
    if (await gone(pid, QUIT_GRACE_MS)) return { success: true }
    process.kill(pid, 'SIGKILL')
    return await gone(pid, KILL_WAIT_MS) ? { success: true } : { success: false, error: 'It did not quit' }
  }
  catch (err) {
    // It went between the look and the signal, which is what was asked for.
    if ((err as NodeJS.ErrnoException)?.code === 'ESRCH') return { success: true }
    return { success: false, error: err instanceof Error ? err.message : String(err) }
  }
}

type Owned = { ok: true, name: string } | { ok: false, error: string }

/** Whether this pid belongs to the current user, by uid. */
async function ownedOnPosix(pid: number): Promise<Owned> {
  // The columns, and so the name, are the ones the Processes screen shows.
  const command = isLinux ? 'args' : 'comm'
  const [uid, listed] = await Promise.all([
    exec(`ps -p ${pid} -o uid=`, { timeout: 3000 }),
    exec(`ps -ww -p ${pid} -o user=,pid=,pcpu=,pmem=,rss=,${command}=`, { timeout: 3000 }),
  ])
  const [row] = parseUnixPsOutput(listed.stdout, false, 1, isLinux ? 'args' : 'executable')
  if (!uid.ok || !row)
    return { ok: false, error: 'Process not found' }

  return Number.parseInt(uid.stdout.trim()) === os.userInfo().uid
    ? { ok: true, name: row.name }
    : { ok: false, error: 'Can only kill your own processes' }
}

/**
 * The same ownership check, by account name.
 *
 * Windows has no uid to compare, so `tasklist` is asked for the one process
 * and its owner is matched against the current account. Without this the
 * check ran `ps`, which is not there — so every kill came back "Process not
 * found", including for a process plainly listed on the screen beside the
 * button.
 *
 * Spawned directly rather than through `exec`, which wraps everything in
 * `sh -c`.
 */
async function ownedOnWindows(pid: number): Promise<Owned> {
  let stdout: string
  try {
    const proc = Bun.spawn(['tasklist.exe', '/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH', '/V'], {
      env: { ...process.env },
      stdout: 'pipe',
      stderr: 'ignore',
    })
    const timer = setTimeout(() => proc.kill(), 5000)
    stdout = await new Response(proc.stdout).text()
    const code = await proc.exited
    clearTimeout(timer)
    if (code !== 0)
      return { ok: false, error: 'Could not read the process list' }
  }
  catch {
    return { ok: false, error: 'Could not read the process list' }
  }

  // A filter that matches nothing prints an INFO line rather than failing, so
  // an empty parse is the "no such process" signal.
  const row = parseTasklist(stdout).get(pid)
  if (!row)
    return { ok: false, error: 'Process not found' }

  // The domain prefix varies by machine and is localised, so only the account
  // name is compared.
  const owner = (row.user.split('\\').pop() || row.user).trim().toLowerCase()
  return owner === os.userInfo().username.trim().toLowerCase()
    ? { ok: true, name: row.name }
    : { ok: false, error: 'Can only kill your own processes' }
}

/** Get directory size with safe fallback to stat */
async function getSafeDirSize(targetPath: string): Promise<number> {
  try {
    return await getDirSize(targetPath)
  }
  catch {
    try {
      return fs.statSync(targetPath).size
    }
    catch {
      return 0
    }
  }
}
