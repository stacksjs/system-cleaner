import * as os from 'node:os'
import * as path from 'node:path'
import { exec, isLinux, isWindows } from '@system-cleaner/core'
import type { ProcessInfo } from './types'
import { parseTasklist, toProcessInfo } from './processes-windows'

/**
 * Get top processes by CPU and memory usage
 */
export async function getTopProcesses(count = 20): Promise<ProcessInfo[]> {
  return parseProcessList(true, count)
}

/**
 * Get all running processes (no filter)
 */
export async function getAllProcesses(): Promise<ProcessInfo[]> {
  return parseProcessList(false)
}

/**
 * The busiest processes, with the CPU total of everything that is running.
 *
 * One reading for both. The short list leaves out hundreds of small processes
 * that together can use more than any one of the rows it shows.
 */
export async function getProcessOverview(count = 20): Promise<{ top: ProcessInfo[], totalCpuPercent: number }> {
  return overviewOf(await getAllProcesses(), count)
}

export function overviewOf(all: ProcessInfo[], count: number): { top: ProcessInfo[], totalCpuPercent: number } {
  return {
    top: all.filter(p => !isQuiet(p)).sort((a, b) => b.cpuPercent - a.cpuPercent).slice(0, count),
    // Windows lists the time nothing was running as a process of its own.
    totalCpuPercent: summarizeProcesses(all.filter(p => p.name !== 'System Idle Process')).totalCpuPercent,
  }
}

/** Too little CPU and memory to be worth a row. Apple's helpers stay out however much memory they hold. */
function isQuiet(p: Pick<ProcessInfo, 'fullCommand' | 'cpuPercent' | 'memoryPercent'>): boolean {
  return p.cpuPercent < 0.1 && (p.memoryPercent < 0.3 || p.fullCommand.startsWith('/usr/libexec/'))
}

/** How long to wait between the two Windows readings. */
const WINDOWS_CPU_WINDOW_MS = 400

/**
 * Two `tasklist` readings, far enough apart to measure CPU between them.
 *
 * Spawned directly rather than through `exec`, which wraps everything in
 * `sh -c` — the shell Windows does not have, and the reason this returned an
 * empty list there.
 */
async function windowsProcesses(): Promise<ProcessInfo[]> {
  const read = async (): Promise<string | null> => {
    try {
      const proc = Bun.spawn(['tasklist.exe', '/FO', 'CSV', '/NH', '/V'], { env: { ...process.env }, stdout: 'pipe', stderr: 'ignore' })
      const timer = setTimeout(() => proc.kill(), 8000)
      const stdout = await new Response(proc.stdout).text()
      const code = await proc.exited
      clearTimeout(timer)
      return code === 0 && stdout.trim() ? stdout : null
    }
    catch {
      return null
    }
  }

  const first = await read()
  if (first === null)
    return []

  const startedAt = Date.now()
  await new Promise(resolve => setTimeout(resolve, WINDOWS_CPU_WINDOW_MS))
  const second = await read()
  if (second === null)
    return []

  // The real elapsed time, not the nominal one: the second `tasklist` takes
  // long enough on a busy machine that assuming 400ms would overstate every
  // percentage.
  return toProcessInfo(parseTasklist(first), parseTasklist(second), Date.now() - startedAt, os.totalmem())
}

async function parseProcessList(filterLowUsage: boolean, limit?: number): Promise<ProcessInfo[]> {
  if (isWindows) {
    const all = await windowsProcesses()
    const kept = filterLowUsage
      ? all.filter(p => !isQuiet(p))
      : all
    kept.sort((a, b) => b.cpuPercent - a.cpuPercent)
    return limit ? kept.slice(0, limit) : kept
  }

  // On macOS `comm=` is the executable's full path, spaces and all, and it is
  // only cut short when it is not the last column. The `-c` this used to pass
  // reduced it to a bare file name, which lost the app a helper belongs to and
  // meant the `/System/` and `/usr/libexec/` filters below never matched.
  // Arguments are left out: they carry access tokens and file names, and this
  // ends up on screen and in the CSV export.
  //
  // GNU `ps` rejects the BSD flags and cuts `comm` to 15 characters, so Linux
  // asks for `args=` instead.
  const psCmd = isLinux
    ? 'ps -eo user=,pid=,pcpu=,pmem=,rss=,args= --sort=-pcpu 2>/dev/null'
    : 'ps -Awwr -o user=,pid=,pcpu=,pmem=,rss=,comm= 2>/dev/null'

  const result = await exec(psCmd, { timeout: 3000 })
  if (!result.ok)
    return []

  return parseUnixPsOutput(result.stdout, filterLowUsage, limit, isLinux ? 'args' : 'executable')
}

/** Longest command kept. A helper deep inside an app bundle passes 200. */
const MAX_COMMAND_LENGTH = 1024

/**
 * Parse `ps -o user=,pid=,pcpu=,pmem=,rss=,comm=` (macOS) or
 * `ps -eo user=,pid=,pcpu=,pmem=,rss=,args=` (Linux) into `ProcessInfo[]`.
 * Exported so unit tests can verify both macOS and Linux ps output on any OS.
 *
 * `lastColumn` says which of the two it is. An executable path may contain
 * spaces that belong to it, while in `args` the first space ends the command.
 *
 * Memory comes from `rss`, in KiB. `pmem` has one decimal place, and a tenth
 * of a percent of an 18 GB Mac is 19 MB, so every figure was a multiple of
 * that.
 */
export function parseUnixPsOutput(
  stdout: string,
  filterLowUsage: boolean,
  limit?: number,
  lastColumn: 'args' | 'executable' = 'args',
): ProcessInfo[] {
  const lines = stdout.split('\n').filter(Boolean)
  const procs: ProcessInfo[] = []

  for (const line of lines) {
    const columns = /^\s*(\S+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(\d+)\s+(.+)$/.exec(line)
    if (!columns)
      continue

    const user = columns[1]
    const pid = Number.parseInt(columns[2], 10)
    const cpu = Number.parseFloat(columns[3]) || 0
    const mem = Number.parseFloat(columns[4]) || 0
    const residentKiB = Number.parseInt(columns[5], 10)
    const command = columns[6].trim()

    if (filterLowUsage && isQuiet({ fullCommand: command, cpuPercent: cpu, memoryPercent: mem }))
      continue

    const executable = lastColumn === 'executable' ? command : command.split(' ')[0]
    const bundleMatch = command.match(/\/([^/]+)\.app\/Contents\/MacOS\//)
    // A login shell calls itself `-zsh`.
    const name = bundleMatch?.[1] || path.basename(executable).replace(/^-/, '') || `pid-${pid}`
    procs.push({
      pid,
      name,
      fullCommand: command.slice(0, MAX_COMMAND_LENGTH),
      user,
      cpuPercent: cpu,
      memoryPercent: mem,
      memoryMB: Math.round((residentKiB * 1024) / 1e6),
      isSystem: user === 'root' || user.startsWith('_'),
    })
  }

  procs.sort((a, b) => b.cpuPercent - a.cpuPercent)
  return limit ? procs.slice(0, limit) : procs
}

/**
 * Find processes that are consuming high CPU (potential runaways)
 */
export async function findHighCpuProcesses(thresholdPercent = 80): Promise<ProcessInfo[]> {
  const procs = await getTopProcesses(100)
  return procs.filter(p => p.cpuPercent >= thresholdPercent)
}

/**
 * Get summary stats from processes
 */
export function summarizeProcesses(procs: ProcessInfo[]): {
  totalCpuPercent: number
  totalMemoryMB: number
  count: number
  topCpu: ProcessInfo | null
  topMemory: ProcessInfo | null
} {
  const totalCpuPercent = procs.reduce((sum, p) => sum + p.cpuPercent, 0)
  const totalMemoryMB = procs.reduce((sum, p) => sum + p.memoryMB, 0)

  // Find max by each metric without mutating (avoids double-sort confusion)
  let topCpu: ProcessInfo | null = null
  let topMemory: ProcessInfo | null = null
  for (const p of procs) {
    if (!topCpu || p.cpuPercent > topCpu.cpuPercent) topCpu = p
    if (!topMemory || p.memoryMB > topMemory.memoryMB) topMemory = p
  }

  return {
    totalCpuPercent,
    totalMemoryMB,
    count: procs.length,
    topCpu,
    topMemory,
  }
}
