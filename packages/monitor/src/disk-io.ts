import { exec, getDiskInfo, SANDBOXED } from '@system-cleaner/core'
import type { DiskIoMetrics, DiskPartitionMetrics } from '@system-cleaner/core'
import type { CollectorState } from './types'

/**
 * Collect disk I/O metrics using RAW df values plus per-direction byte
 * counters from `ioreg -rc IOBlockStorageDriver`.
 *
 * Earlier versions parsed `iostat -d` and split the total MB/s 50/50
 * into `readBytesPerSec` and `writeBytesPerSec` — those numbers were
 * fabricated. `ioreg` exposes cumulative `Bytes (Read)` and
 * `Bytes (Write)` per disk; sample twice with a short gap and diff to
 * get an honest rate (the same approach Activity Monitor uses).
 */
export async function getDiskIoMetrics(state: CollectorState): Promise<DiskIoMetrics> {
  const [diskInfo, counters] = await Promise.all([getDiskInfo(), readIoCounters()])
  const now = Date.now()
  const ioRates = new Map<string, IoCounters>()

  for (const [name, current] of counters) {
    const prev = state.lastDiskSnapshot.get(name)
    if (prev) {
      const elapsedSec = (now - prev.timestamp) / 1000
      if (elapsedSec > 0) {
        ioRates.set(name, {
          read: Math.max(0, (current.read - prev.readBytes) / elapsedSec),
          write: Math.max(0, (current.write - prev.writeBytes) / elapsedSec),
        })
      }
    }
    state.lastDiskSnapshot.set(name, {
      readBytes: current.read,
      writeBytes: current.write,
      timestamp: now,
    })
  }

  const partitions: DiskPartitionMetrics[] = diskInfo.map((disk) => {
    // Match by leading disk identifier (e.g. `disk0s5` → `disk0`).
    const diskKey = disk.filesystem.match(/disk\d+/)?.[0] ?? ''
    const rate = ioRates.get(diskKey) ?? { read: 0, write: 0 }

    return {
      name: disk.filesystem,
      mountPoint: disk.mountPoint,
      totalBytes: disk.totalBytes,
      usedBytes: disk.usedBytes,
      freeBytes: disk.freeBytes,
      usedPercent: disk.usedPercent,
      readBytesPerSec: rate.read,
      writeBytesPerSec: rate.write,
    }
  })

  return { partitions }
}

/**
 * Get APFS purgeable space for the boot volume.
 * This is space macOS CAN free (caches, snapshots) but hasn't yet.
 * Useful as supplementary info but NOT a replacement for actual free space.
 */
export async function getPurgeableSpace(): Promise<{ purgeableBytes: number, finderFreeBytes: number } | null> {
  // Finder answers over Apple Events, which the App Sandbox refuses.
  if (SANDBOXED) return null
  const result = await exec(
    `osascript -e 'tell application "Finder" to return {free space of startup disk, capacity of startup disk}' 2>/dev/null`,
    { timeout: 5000 },
  )

  if (!result.ok)
    return null

  const parts = result.stdout.split(',').map(s => Number.parseInt(s.trim()))
  if (parts.length !== 2 || parts[0] <= 0 || parts[1] <= 0)
    return null

  const finderFreeBytes = parts[0]

  const dfResult = await exec('df -k / 2>/dev/null | tail -1', { timeout: 3000 })
  if (!dfResult.ok)
    return null

  const dfParts = dfResult.stdout.split(/\s+/)
  const rawFreeBytes = (Number.parseInt(dfParts[3]) || 0) * 1024

  const purgeableBytes = Math.max(0, finderFreeBytes - rawFreeBytes)

  return { purgeableBytes, finderFreeBytes }
}

interface IoCounters { read: number, write: number }

/**
 * Read cumulative read/write byte counters per physical disk from ioreg.
 * Returns a map keyed by `BSD Name` (e.g. "disk0").
 */
async function readIoCounters(): Promise<Map<string, IoCounters>> {
  // `-d 2 -l` includes the child IOMedia node carrying `"BSD Name"` alongside
  // IOBlockStorageDriver's `"Statistics"` counters.
  const r = await exec(
    `ioreg -rc IOBlockStorageDriver -d 2 -l 2>/dev/null`,
    { timeout: 5000 },
  )
  if (!r.ok)
    return new Map()

  return parseIoCounters(r.stdout)
}

/** Interpret ioreg counters without a regex lookahead over the entire report. */
export function parseIoCounters(stdout: string): Map<string, IoCounters> {
  const out = new Map<string, IoCounters>()
  // A zero-width lookahead split takes seconds in the shipped JS runtime and
  // blocks unrelated collectors until their deadlines expire. ioreg starts
  // each driver at this literal line boundary, so no regex search is needed.
  const blocks = stdout.split('\n+-o IOBlockStorageDriver')
  for (const block of blocks) {
    const name = block.match(/"BSD Name"\s*=\s*"([^"]+)"/)?.[1]
    if (!name)
      continue
    const read = Number(block.match(/"Bytes \(Read\)"\s*=\s*(\d+)/)?.[1] ?? 0)
    const write = Number(block.match(/"Bytes \(Write\)"\s*=\s*(\d+)/)?.[1] ?? 0)
    if (read > 0 || write > 0)
      out.set(name, { read, write })
  }
  return out
}
