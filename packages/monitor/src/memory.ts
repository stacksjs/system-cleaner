import * as fs from 'node:fs'
import * as os from 'node:os'
import { exec, isLinux, isMacOS } from '@system-cleaner/core'
import type { MemoryMetrics } from './types'

/**
 * Parse Linux `/proc/meminfo` (values in kB) into `MemoryMetrics`.
 * Exported as a pure parser so unit tests can verify accounting on any OS.
 */
export function parseProcMeminfo(raw: string): MemoryMetrics | null {
  const kb = new Map<string, number>()
  for (const line of raw.split('\n')) {
    const m = /^(\w+):\s+(\d+)\s+kB/i.exec(line.trim())
    if (m) kb.set(m[1], Number.parseInt(m[2], 10) * 1024)
  }

  const totalBytes = kb.get('MemTotal') ?? 0
  if (totalBytes <= 0)
    return null

  const available = kb.get('MemAvailable')
  const free = available !== undefined
    ? available
    : (kb.get('MemFree') ?? 0) + (kb.get('Buffers') ?? 0) + (kb.get('Cached') ?? 0)
  const freeBytes = Math.min(totalBytes, Math.max(0, free))
  const usedBytes = Math.max(0, totalBytes - freeBytes)
  const usagePercent = Math.round((usedBytes / totalBytes) * 100)

  const swapTotalBytes = kb.get('SwapTotal') ?? 0
  const swapFreeBytes = kb.get('SwapFree') ?? swapTotalBytes
  const swapUsedBytes = Math.max(0, swapTotalBytes - swapFreeBytes)

  let pressure: 'nominal' | 'warning' | 'critical' = 'nominal'
  if (usagePercent > 90)
    pressure = 'critical'
  else if (usagePercent > 75)
    pressure = 'warning'

  return {
    totalBytes,
    usedBytes,
    freeBytes,
    activeBytes: kb.get('Active') ?? usedBytes,
    wiredBytes: kb.get('KernelStack') ?? 0,
    compressedBytes: 0,
    swapUsedBytes,
    swapTotalBytes,
    usagePercent,
    pressure,
  }
}

/**
 * Collect memory metrics:
 * - macOS: `vm_stat` + `sysctl` (Activity Monitor accounting: active + wired + compressed)
 * - Linux: `/proc/meminfo` directly (0 subprocesses)
 * - Windows: `os.totalmem()` / `os.freemem()` directly (0 subprocesses)
 */
export async function getMemoryMetrics(): Promise<MemoryMetrics> {
  if (isLinux) {
    try {
      const raw = await fs.promises.readFile('/proc/meminfo', 'utf8')
      const parsed = parseProcMeminfo(raw)
      if (parsed)
        return parsed
    }
    catch { /* fall back to os.totalmem/freemem */ }
  }

  const totalBytes = os.totalmem()

  if (!isMacOS) {
    const freeBytes = Math.min(totalBytes, Math.max(0, os.freemem()))
    const usedBytes = Math.max(0, totalBytes - freeBytes)
    const usagePercent = totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 100) : 0
    const pressure: 'nominal' | 'warning' | 'critical' = usagePercent > 90
      ? 'critical'
      : usagePercent > 75
        ? 'warning'
        : 'nominal'
    return {
      totalBytes,
      usedBytes,
      freeBytes,
      activeBytes: usedBytes,
      wiredBytes: 0,
      compressedBytes: 0,
      swapUsedBytes: 0,
      swapTotalBytes: 0,
      usagePercent,
      pressure,
    }
  }

  const [vmStat, swap, pressureResult] = await Promise.all([
    parseVmStat(),
    getSwapInfo(),
    // 1 = nominal, 2 = warning, 4 = critical on macOS
    exec('sysctl -n kern.memorystatus_vm_pressure_level 2>/dev/null', { timeout: 2000 }),
  ])

  // On macOS, `os.freemem()` excludes inactive/reclaimable cache pages and
  // routinely reports 95%+ used on a healthy Mac. Use Activity Monitor's
  // accounting (active + wired + compressed) whenever `vm_stat` succeeds.
  const vmUsed = vmStat.active + vmStat.wired + vmStat.compressed
  const usedBytes = vmUsed > 0
    ? Math.min(totalBytes, vmUsed)
    : Math.max(0, totalBytes - os.freemem())
  const freeBytes = Math.max(0, totalBytes - usedBytes)
  const usagePercent = totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 100) : 0

  let pressure: 'nominal' | 'warning' | 'critical' = 'nominal'
  const level = pressureResult.ok ? Number.parseInt(pressureResult.stdout.trim(), 10) : Number.NaN
  if (Number.isFinite(level)) {
    if (level >= 4)
      pressure = 'critical'
    else if (level >= 2)
      pressure = 'warning'
  }
  else {
    // Fallback to percentage-based estimation off macOS
    if (usagePercent > 90)
      pressure = 'critical'
    else if (usagePercent > 75)
      pressure = 'warning'
  }

  return {
    totalBytes,
    usedBytes,
    freeBytes,
    activeBytes: vmStat.active,
    wiredBytes: vmStat.wired,
    compressedBytes: vmStat.compressed,
    swapUsedBytes: swap.used,
    swapTotalBytes: swap.total,
    usagePercent,
    pressure,
  }
}

interface VmStatData {
  active: number
  wired: number
  compressed: number
  inactive: number
  free: number
  pageSize: number
}

// Cache the kernel page size at module init so a vm_stat regex break
// doesn't fall back to the wrong default. Apple Silicon uses 16384, not
// 4096; reporting wrong page size 4× misreports memory metrics.
let cachedPageSize: number | null = null
async function getKernelPageSize(): Promise<number> {
  if (cachedPageSize !== null) return cachedPageSize
  const r = await exec('sysctl -n hw.pagesize', { timeout: 1000 })
  const parsed = Number.parseInt(r.stdout, 10)
  cachedPageSize = (r.ok && Number.isFinite(parsed) && parsed > 0) ? parsed : 16384
  return cachedPageSize
}

async function parseVmStat(): Promise<VmStatData> {
  const fallbackPageSize = await getKernelPageSize()
  const result = await exec('vm_stat', { timeout: 3000 })
  if (!result.ok) {
    return { active: 0, wired: 0, compressed: 0, inactive: 0, free: 0, pageSize: fallbackPageSize }
  }

  const output = result.stdout
  const pageSize = Number.parseInt(output.match(/page size of (\d+) bytes/)?.[1] || String(fallbackPageSize))

  const getPages = (label: string): number => {
    const match = output.match(new RegExp(`${label}:\\s+(\\d+)`))
    return match ? Number.parseInt(match[1]) * pageSize : 0
  }

  return {
    active: getPages('Pages active'),
    wired: getPages('Pages wired down'),
    compressed: getPages('Pages occupied by compressor'),
    inactive: getPages('Pages inactive'),
    free: getPages('Pages free'),
    pageSize,
  }
}

async function getSwapInfo(): Promise<{ used: number, total: number }> {
  const result = await exec('sysctl -n vm.swapusage', { timeout: 3000 })
  if (!result.ok)
    return { used: 0, total: 0 }

  // Format: "total = 2048.00M  used = 512.00M  free = 1536.00M"
  const parseVal = (label: string): number => {
    const match = result.stdout.match(new RegExp(`${label}\\s*=\\s*([\\d.]+)(\\w)`))
    if (!match)
      return 0
    const val = Number.parseFloat(match[1])
    if (Number.isNaN(val))
      return 0
    const unit = match[2].toUpperCase()
    if (unit === 'G')
      return val * 1e9
    if (unit === 'M')
      return val * 1e6
    if (unit === 'K')
      return val * 1e3
    return val
  }

  return {
    total: parseVal('total'),
    used: parseVal('used'),
  }
}
