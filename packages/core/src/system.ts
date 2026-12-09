import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import type { DiskInfo, SystemInfo } from './types'
import { bootMountPoint, listDisks } from './disks'
import { NEEDS_PORTABLE_SIZER, sizeOfTree, sizeOfTreeAsync } from './dirsize'
import { exec, execFile, execSync } from './exec'

const DU_BIN = fs.existsSync('/usr/bin/du') ? '/usr/bin/du' : 'du'
const DU_SIZE_BATCH = 8
const DU_SIZE_ARG_BYTES = 32_768
const DU_SIZE_CONCURRENCY = 16

let cachedMacOSVersion: string | undefined
let cachedPhysicalCores: number | undefined

function getCachedMacOSVersionSync(): string {
  if (cachedMacOSVersion === undefined)
    cachedMacOSVersion = execSync('sw_vers -productVersion') || 'Unknown'
  return cachedMacOSVersion
}

async function getCachedMacOSVersion(): Promise<string> {
  if (cachedMacOSVersion === undefined) {
    const res = await exec('sw_vers -productVersion')
    cachedMacOSVersion = res.ok && res.stdout ? res.stdout : 'Unknown'
  }
  return cachedMacOSVersion
}

function getCachedPhysicalCoresSync(fallback: number): number {
  if (cachedPhysicalCores === undefined)
    cachedPhysicalCores = Number.parseInt(execSync('sysctl -n hw.physicalcpu') || '0') || fallback
  return cachedPhysicalCores
}

async function getCachedPhysicalCores(fallback: number): Promise<number> {
  if (cachedPhysicalCores === undefined) {
    const res = await exec('sysctl -n hw.physicalcpu')
    cachedPhysicalCores = res.ok ? Number.parseInt(res.stdout) || fallback : fallback
  }
  return cachedPhysicalCores
}

/**
 * Get comprehensive system information
 */
export async function getSystemInfo(): Promise<SystemInfo> {
  const cpus = os.cpus()

  // Single system_profiler call for both serial and model (was two separate calls)
  const [macosVersion, hwInfo, physicalCores] = await Promise.all([
    getCachedMacOSVersion(),
    exec('system_profiler SPHardwareDataType 2>/dev/null').then(r => r.ok ? r.stdout : ''),
    getCachedPhysicalCores(cpus.length),
  ])

  const serialNumber = hwInfo.match(/Serial Number.*?:\s*(.+)/)?.[1]?.trim() || ''
  const modelName = hwInfo.match(/Model Name:\s*(.+)/)?.[1]?.trim() || ''

  return {
    hostname: os.hostname(),
    username: os.userInfo().username,
    macosVersion,
    cpuModel: cpus[0]?.model || 'Unknown',
    cpuCores: cpus.length,
    cpuPhysicalCores: physicalCores,
    totalMemoryBytes: os.totalmem(),
    totalMemoryGB: Math.round(os.totalmem() / 1e9),
    uptimeSeconds: os.uptime(),
    serialNumber,
    modelName,
  }
}

/**
 * Get synchronous basic system info (for SSR contexts)
 */
export function getSystemInfoSync(): SystemInfo {
  const cpus = os.cpus()
  return {
    hostname: os.hostname(),
    username: os.userInfo().username,
    macosVersion: getCachedMacOSVersionSync(),
    cpuModel: cpus[0]?.model || 'Unknown',
    cpuCores: cpus.length,
    cpuPhysicalCores: getCachedPhysicalCoresSync(cpus.length),
    totalMemoryBytes: os.totalmem(),
    totalMemoryGB: Math.round(os.totalmem() / 1e9),
    uptimeSeconds: os.uptime(),
    serialNumber: '',
    modelName: '',
  }
}

/**
 * Get disk usage information for all mounted volumes.
 *
 * The implementation moved to ./disks, which reads the sizes from `statfs`
 * rather than out of `df`'s columns. Two reasons, both load-bearing: `exec`
 * runs every command through `sh -c` and Windows has no `sh`, and on APFS the
 * `used` and `total` columns describe different scopes, so dividing one by the
 * other reported this 85%-full disk as 2% full.
 */
export async function getDiskInfo(): Promise<DiskInfo[]> {
  return await listDisks()
}

/**
 * Get the primary disk info (boot volume)
 */
export async function getPrimaryDiskInfo(): Promise<DiskInfo | null> {
  const disks = await getDiskInfo()
  const boot = bootMountPoint()
  // Matched against the platform's own boot mount rather than a literal '/',
  // which no Windows volume is ever called.
  return disks.find(d => d.mountPoint === boot) || disks[0] || null
}

function parseDuSingle(stdout: string): number {
  const line = stdout.trim()
  if (!line) return 0
  const tab = line.indexOf('\t')
  const kib = Number.parseInt(tab >= 0 ? line.slice(0, tab) : line, 10)
  return Number.isFinite(kib) && kib >= 0 ? kib * 1024 : 0
}

function parseDuBatch(stdout: string): Map<string, number> {
  const sizes = new Map<string, number>()
  for (const line of stdout.split('\n')) {
    if (!line) continue
    const tab = line.indexOf('\t')
    if (tab <= 0) continue
    const kib = Number.parseInt(line.slice(0, tab), 10)
    if (!Number.isFinite(kib) || kib < 0) continue
    sizes.set(line.slice(tab + 1), kib * 1024)
  }
  return sizes
}

/**
 * Get the size of a directory using `du` or a portable walk.
 *
 * Windows does not have `du`. In the Store edition, walk granted folders
 * from the agent that holds access to them. Other builds invoke `du` directly
 * (no `sh -c ... | cut` pipeline, saving 2 subprocesses per call).
 */
export async function getDirSize(dirPath: string, timeoutMs = 15_000): Promise<number> {
  // The async form on purpose. `du` ran in another process, so a 15-second
  // measure cost this one nothing; an in-process walk awaited from a request
  // handler would freeze the agent that serves the UI for the whole duration.
  if (NEEDS_PORTABLE_SIZER)
    return await sizeOfTreeAsync(dirPath, { deadline: Date.now() + timeoutMs })

  const result = await execFile([DU_BIN, '-sk', '--', dirPath], { timeout: timeoutMs })
  if (result.exitCode === -1)
    return 0
  return parseDuSingle(result.stdout)
}

/**
 * Get the size of a directory synchronously
 */
export function getDirSizeSync(dirPath: string): number {
  if (NEEDS_PORTABLE_SIZER)
    return sizeOfTree(dirPath, { deadline: Date.now() + 15_000 })

  const res = spawnSync(DU_BIN, ['-sk', '--', dirPath], { encoding: 'utf8', timeout: 15_000, stdio: ['ignore', 'pipe', 'ignore'] })
  return parseDuSingle(typeof res.stdout === 'string' ? res.stdout : '')
}

/**
 * Get multiple directory sizes concurrently.
 *
 * On POSIX, batches up to 24 directories per `du -sk -- ...` call so sizing
 * hundreds of project artifacts or app bundles uses a dozen spawns instead of
 * hundreds of `sh + du + cut` pipelines. If a batch times out, missing paths
 * fall back to individual measures so one huge folder cannot zero out siblings.
 */
export async function getDirSizes(paths: string[], timeoutMs = 15_000): Promise<Record<string, number>> {
  const results: Record<string, number> = {}
  if (paths.length === 0)
    return results

  if (NEEDS_PORTABLE_SIZER) {
    const BATCH = 8
    for (let i = 0; i < paths.length; i += BATCH) {
      const batch = paths.slice(i, i + BATCH)
      await Promise.all(
        batch.map(async (p) => {
          results[p] = await getDirSize(p, timeoutMs)
        }),
      )
    }
    return results
  }

  const chunks: string[][] = []
  let current: string[] = []
  let argBytes = 0
  for (const p of paths) {
    const len = Buffer.byteLength(p) + 1
    if (current.length >= DU_SIZE_BATCH || (current.length > 0 && argBytes + len > DU_SIZE_ARG_BYTES)) {
      chunks.push(current)
      current = []
      argBytes = 0
    }
    current.push(p)
    argBytes += len
  }
  if (current.length > 0)
    chunks.push(current)

  let next = 0
  const fallback: string[] = []
  await Promise.all(Array.from({ length: Math.min(DU_SIZE_CONCURRENCY, chunks.length) }, async () => {
    while (true) {
      const index = next++
      if (index >= chunks.length) return
      const chunk = chunks[index]
      const res = await execFile([DU_BIN, '-sk', '--', ...chunk], { timeout: timeoutMs })
      const parsed = parseDuBatch(res.stdout)
      const timedOut = res.exitCode === -1
      for (const p of chunk) {
        const bytes = parsed.get(p)
        if (bytes !== undefined) {
          results[p] = bytes
        }
        else if (timedOut) {
          fallback.push(p)
        }
        else {
          results[p] = 0
        }
      }
    }
  }))

  if (fallback.length > 0) {
    let fbNext = 0
    await Promise.all(Array.from({ length: Math.min(DU_SIZE_CONCURRENCY, fallback.length) }, async () => {
      while (true) {
        const index = fbNext++
        if (index >= fallback.length) return
        const p = fallback[index]
        results[p] = await getDirSize(p, timeoutMs)
      }
    }))
  }

  return results
}

/**
 * Check if running on Apple Silicon
 */
export function isAppleSilicon(): boolean {
  return os.arch() === 'arm64'
}

/**
 * Get the macOS major version number
 */
export function getMacOSMajorVersion(): number {
  const version = getCachedMacOSVersionSync()
  return Number.parseInt(version.split('.')[0]) || 0
}

/**
 * Free bytes on the filesystem that holds this path, or null if it cannot be
 * read.
 *
 * `statfs` rather than a directory walk, because the two disagree in exactly
 * the case that matters. Unlinking a file a process still holds open removes
 * its directory entry immediately but frees none of its blocks until the
 * holder closes it. `du` stops counting the file; the disk does not give the
 * space back. Measured on a 200 MB file held open by a live process:
 *
 *   du  delta: 200.0 MB freed
 *   df  delta:  -0.1 MB freed
 *   after the holder exited: the 200 MB came back
 *
 * So a clean that reports its `du` delta can claim hundreds of megabytes while
 * Disk Free does not move - which is the complaint this app has already had
 * once, for a different reason, in the words "its either misreading the size
 * or cleaning here does nothing, just fake stuff".
 *
 * One syscall, ~0.4ms, and it agrees with `df` to the byte.
 */
export function freeSpaceOf(target: string): number | null {
  try {
    const st = fs.statfsSync(target)
    return Number(st.bavail) * Number(st.bsize)
  }
  catch {
    return null
  }
}
