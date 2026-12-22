import * as os from 'node:os'
import { getPrimaryDiskInfo } from '@system-cleaner/core'
import { getMemoryMetrics, sampleCpuUsage } from '@system-cleaner/monitor'

export interface SystemStatus {
  sampledAt: number
  hostname: string
  cpu: { percent: number, model: string, cores: number }
  memory: { totalBytes: number, usedBytes: number, availableBytes: number, usedPercent: number }
  disk: { totalBytes: number, usedBytes: number, freeBytes: number, usedPercent: number } | null
  uptimeSeconds: number
}

export function memoryUsage(totalBytes: number, freeBytes: number): SystemStatus['memory'] {
  const availableBytes = Math.max(0, Math.min(totalBytes, freeBytes))
  const usedBytes = Math.max(0, totalBytes - availableBytes)
  return { totalBytes, availableBytes, usedBytes, usedPercent: totalBytes > 0 ? Math.round(usedBytes / totalBytes * 100) : 0 }
}

/**
 * Memory in use, for every screen that shows it.
 *
 * `os.freemem()` leaves reclaimable file cache out of "free" on macOS, which
 * makes a healthy Mac look 99% full, so there it is only the fallback.
 */
export async function readMemory(): Promise<SystemStatus['memory']> {
  if (process.platform === 'darwin') {
    try {
      const info = await getMemoryMetrics()
      return memoryUsage(info.totalBytes, info.freeBytes)
    }
    catch { /* fall back to os.freemem */ }
  }
  return memoryUsage(os.totalmem(), os.freemem())
}

let pending: Promise<SystemStatus> | undefined
let diskRead: ReturnType<typeof getPrimaryDiskInfo> | undefined
let diskReadAt = 0

export function invalidateSystemStatusDiskCache(): void {
  diskRead = undefined
  diskReadAt = 0
}

/** No process listings, cleanup walks, or startup-item scans for a tray refresh. */
export function getSystemStatus(): Promise<SystemStatus> {
  if (pending) return pending
  if (!diskRead || Date.now() - diskReadAt > 15000) {
    diskReadAt = Date.now()
    diskRead = getPrimaryDiskInfo().catch(() => {
      diskRead = undefined
      diskReadAt = 0
      return null
    })
  }
  pending = Promise.all([sampleCpuUsage(), diskRead, readMemory()]).then(([cpu, disk, memory]) => {
    const cpus = os.cpus()
    return {
      sampledAt: Date.now(), hostname: os.hostname(),
      cpu: { percent: cpu.usagePercent, model: cpus[0]?.model || 'Processor', cores: cpus.length },
      memory,
      disk: disk ? { totalBytes: disk.totalBytes, usedBytes: disk.usedBytes, freeBytes: disk.freeBytes, usedPercent: disk.usedPercent } : null,
      uptimeSeconds: os.uptime(),
    }
  }).finally(() => { pending = undefined })
  return pending
}
