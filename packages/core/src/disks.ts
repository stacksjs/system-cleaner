import type { DiskInfo } from './types'
import * as fs from 'node:fs'
import process from 'node:process'
import { isMacOS, isWindows } from './platform'

/**
 * Mounted volumes and how full they are, without a shell.
 *
 * Two problems, one fix.
 *
 * **The shell.** This came from `exec('df -k')`, and `exec` runs everything
 * through `sh -c`. Windows has no `sh`. It is on the PATH of a developer
 * machine with Git for Windows installed and absent from everyone else's, so
 * the dashboard's disk figures worked for the person who built it and silently
 * came back empty for everyone else — which is the shape of a bug that passes
 * CI and ships.
 *
 * **The arithmetic.** The numbers were read out of `df`'s columns, and on APFS
 * two of those columns describe different things. Measured on the machine this
 * was written against:
 *
 *     df   total 460.4 GB   used 11.6 GB   avail 67.2 GB   (df itself: 15%)
 *     code usedPercent = used / total                       ->  2%
 *     real 460.4 - 67.2 = 393.3 GB used                     -> 85%
 *
 * `/` is a sealed system volume inside a volume group, so `df`'s *used* is
 * that one volume's 11.6 GB while *total* is the whole container's 460 GB.
 * Dividing one by the other is not a percentage of anything. A disk-cleaning
 * app whose dashboard reports 2% full on an 85% full disk is arguing against
 * its own reason to exist.
 *
 * So the sizes come from `statfs`, which answers about one filesystem and
 * cannot mix scopes, and `df` or `mount` is reduced to enumerating mount
 * points and naming devices, which is the part `statfs` cannot do.
 */

/** Below this a volume is a recovery or boot partition, not storage. */
const MIN_INTERESTING_BYTES = 1024 * 1024 * 1024

/** Mount points that exist but are not storage anyone cleans. */
function isUninteresting(mountPoint: string): boolean {
  return mountPoint.startsWith('/System/Volumes/')
    || mountPoint === '/dev'
    || mountPoint.startsWith('/private/var/vm')
    // Simulator runtimes and other sealed images the OS mounts for itself.
    // They are read-only and built to be full, so each one read as a disk
    // that had run out of space.
    || mountPoint.startsWith('/private/var/run/com.apple.security.cryptexd/')
    || mountPoint.startsWith('/Library/Developer/CoreSimulator/')
}

/**
 * How long to wait for one volume to describe itself.
 *
 * A disconnected network mapping answers `statfs` only when it times out at
 * the SMB layer, which can take tens of seconds. The async form plus this
 * deadline keeps one dead drive letter from holding the dashboard — and
 * `statfsSync` would have held the whole agent.
 */
const PROBE_TIMEOUT_MS = 2000

/** How long the mount table itself may take. See {@link readMountTable}. */
const MOUNT_TABLE_TIMEOUT_MS = 3000

export interface VolumeUsage {
  totalBytes: number
  usedBytes: number
  freeBytes: number
}

/**
 * One filesystem's sizes, or null when it will not answer.
 *
 * `bavail` rather than `bfree` for free space: the difference is the reserve
 * only root may write into, and offering it as reclaimable space would be a
 * lie to every caller that is not root. `used` is then derived as total minus
 * free, which is the only definition consistent with the other two — and the
 * one `df`'s own percentage column uses.
 */
export async function usageOf(mountPoint: string): Promise<VolumeUsage | null> {
  let stat: fs.StatsFs
  try {
    stat = await withTimeout(fs.promises.statfs(mountPoint), PROBE_TIMEOUT_MS)
  }
  catch {
    return null
  }

  const blockSize = Number(stat.bsize)
  const totalBytes = Number(stat.blocks) * blockSize
  const freeBytes = Number(stat.bavail) * blockSize
  if (!Number.isFinite(totalBytes) || totalBytes <= 0)
    return null

  return {
    totalBytes,
    freeBytes,
    usedBytes: Math.max(0, totalBytes - freeBytes),
  }
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timed out')), ms)
    work.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (err) => {
        clearTimeout(timer)
        reject(err)
      },
    )
  })
}

/** A mount point to describe, and the device name to show beside it. */
interface Mount {
  mountPoint: string
  filesystem: string
}

/**
 * Run a command that lists mounts, for no longer than `timeoutMs`.
 *
 * `df` asks every filesystem for its sizes before it prints, so one network
 * drive that has gone away blocks it, and with it every screen that shows a
 * disk. The kill may not land while the process is stuck in the kernel, so the
 * deadline is raced rather than trusted to end the read.
 *
 * Null when the command failed or ran out of time.
 */
export async function readMountTable(argv: string[], timeoutMs: number = MOUNT_TABLE_TIMEOUT_MS): Promise<string | null> {
  try {
    const proc = Bun.spawn(argv, { env: { ...process.env }, stdout: 'pipe', stderr: 'ignore' })
    try {
      return await withTimeout(
        new Response(proc.stdout).text().then(async (stdout) => {
          await proc.exited
          return stdout
        }),
        timeoutMs,
      )
    }
    catch {
      try { proc.kill('SIGKILL') }
      catch { /* Already gone. */ }
      return null
    }
  }
  catch {
    return null
  }
}

/**
 * Interpret macOS `mount`, one `<device> on <path> (<type>, <flags>)` a line.
 *
 * `nobrowse` is the OS saying a volume is its own and should not be shown to
 * people, which is how Recovery is told apart from a drive someone plugged in:
 * both sit under `/Volumes`. The boot volume never carries it. Being read-only
 * is not the test, because the sealed boot volume is read-only as well.
 */
export function parseMacMounts(stdout: string): Array<{ mountPoint: string, filesystem: string }> {
  const mounts: Mount[] = []
  const seen = new Set<string>()

  for (const line of stdout.split('\n')) {
    const match = /^(.+?) on (\/.*) \(([^()]*)\)$/.exec(line.trim())
    if (!match)
      continue
    const [, filesystem, mountPoint, flags] = match
    if (flags.split(', ').includes('nobrowse') || isUninteresting(mountPoint) || seen.has(filesystem))
      continue

    seen.add(filesystem)
    mounts.push({ mountPoint, filesystem })
  }

  return mounts
}

/**
 * The POSIX mount table, spawned directly.
 *
 * Directly, not through `exec`: the shell was the portability problem, not
 * the command. On macOS it is `mount`, which carries the flags that separate
 * the OS's own volumes from storage and never waits for a network drive to
 * answer. Elsewhere it is `df`, and only the device and mount-point columns
 * are read — the size columns are the ones that disagree with themselves on
 * APFS.
 *
 * `-P` is the whole reason the `df` form parses at all. The previous version
 * ran plain `df -k` while reading the mount point as the sixth column, which
 * is the POSIX layout `-P` produces. Without it macOS prints three inode
 * columns first, so every mount point came back as the string
 * `455008 702793320 0% /` — which matched none of the skip rules, was never
 * equal to `/`, and left `getPrimaryDiskInfo` silently falling back to
 * whichever volume happened to be listed first.
 */
async function posixMounts(): Promise<Mount[]> {
  // The boot volume is there whatever the table says, and `usageOf` can size
  // it without one.
  const bootOnly: Mount[] = [{ mountPoint: '/', filesystem: '/' }]

  if (isMacOS) {
    const mounts = parseMacMounts(await readMountTable(['/sbin/mount']) ?? '')
    return mounts.length > 0 ? mounts : bootOnly
  }

  const stdout = await readMountTable(['df', '-P', '-k'])
  if (stdout === null)
    return bootOnly

  const mounts: Mount[] = []
  const seen = new Set<string>()

  for (const line of stdout.split('\n').slice(1)) {
    const parts = line.trim().split(/\s+/)
    if (parts.length < 6)
      continue

    // The mount point is the last column and may contain spaces, so it is
    // whatever follows the fixed six.
    const mountPoint = parts.slice(5).join(' ')
    if (!mountPoint.startsWith('/') || isUninteresting(mountPoint) || seen.has(parts[0]))
      continue

    seen.add(parts[0])
    mounts.push({ mountPoint, filesystem: parts[0] })
  }

  return mounts
}

/**
 * The drive letters that answer, probed concurrently.
 *
 * There is no portable way to ask Windows for its volume list — `GetLogicalDrives`
 * needs FFI and `Get-PSDrive` needs a PowerShell launch on every dashboard
 * refresh — so all twenty-six are asked at once and the ones that answer are
 * the ones that exist. A letter that is a dead network mapping simply misses
 * its deadline instead of holding up the others.
 */
async function windowsVolumes(): Promise<Mount[]> {
  const letters = Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i))

  const probes = await Promise.all(letters.map(async (letter) => {
    const mountPoint = `${letter}:\\`
    const usage = await usageOf(mountPoint)
    return usage ? { mountPoint, filesystem: `${letter}:` } : null
  }))

  return probes.filter((m): m is Mount => m !== null)
}

/**
 * Every mounted volume worth showing, with sizes that agree with each other.
 */
export async function listDisks(): Promise<DiskInfo[]> {
  const mounts = isWindows ? await windowsVolumes() : await posixMounts()

  const described = await Promise.all(mounts.map(async (mount) => {
    const usage = await usageOf(mount.mountPoint)
    if (!usage || usage.totalBytes < MIN_INTERESTING_BYTES)
      return null

    return {
      mountPoint: mount.mountPoint,
      filesystem: mount.filesystem,
      totalBytes: usage.totalBytes,
      usedBytes: usage.usedBytes,
      freeBytes: usage.freeBytes,
      usedPercent: Math.round((usage.usedBytes / usage.totalBytes) * 100),
    } satisfies DiskInfo
  }))

  return described.filter((d): d is DiskInfo => d !== null)
}

/**
 * The volume the OS booted from.
 *
 * `/` on POSIX, `%SystemDrive%\` on Windows — which is usually `C:\` and is
 * not guaranteed to be.
 */
export function bootMountPoint(): string {
  if (!isWindows)
    return '/'
  const drive = process.env.SystemDrive || 'C:'
  return drive.endsWith('\\') ? drive : `${drive}\\`
}
