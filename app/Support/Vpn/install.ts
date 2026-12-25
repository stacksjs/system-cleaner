import * as fsSync from 'node:fs'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'
import { exec, isMacOS } from '@system-cleaner/core'
import { dataDir } from '../../Desktop/bundle'

export const VPN_CORE_RELEASE = 'v0.3.11'
const VERSION_FOLDER = /^v?\d+\.\d+\.\d+$/
const ASSETS = {
  arm64: '4f05a3f7b096c46788f3dfcdbd69cfc0c5a12365904801b6755af3671465b916',
  x64: 'bbabb2621d88c44dc8423d8ae1b31cda46e32d9fda7329f32af25a7833a4c0e7',
}

/** A release download, and the digest it must have. */
export interface VpnReleaseAsset {
  /** Name of the executable inside the archive. */
  filename: string
  /** SHA-256 of the archive. Part of this app, never read from disk. */
  sha256: string
}

/** The pinned release for macOS, or null when there is no build for this platform/arch. */
export function vpnReleaseAsset(
  arch: string = process.arch,
  platform: NodeJS.Platform = process.platform,
): VpnReleaseAsset | null {
  if (platform !== 'darwin')
    return null
  return arch === 'arm64' || arch === 'x64'
    ? { filename: `localtunnels-darwin-${arch}`, sha256: ASSETS[arch] }
    : null
}

export function vpnInstallRoot(
  platform: NodeJS.Platform = process.platform,
  home: string = os.homedir(),
  env: Record<string, string | undefined> = process.env,
): string {
  if (platform === 'win32')
    return path.win32.join(dataDir('win32', 'SystemCleaner', home, env), 'Localtunnels')
  if (platform === 'darwin')
    return path.posix.join(dataDir('darwin', 'SystemCleaner', home, env), 'Localtunnels')
  return path.posix.join(dataDir('linux', 'SystemCleaner', home, env), 'Localtunnels')
}

function installRoot(): string {
  return vpnInstallRoot()
}

export function installedVpnCli(release = VPN_CORE_RELEASE): string {
  return path.join(installRoot(), release, 'localtunnels')
}

/**
 * The release archive, kept beside the unpacked core. Connecting verifies and
 * unpacks it again as root, since the unpacked copy is writable by the user.
 */
export function installedVpnArchive(release = VPN_CORE_RELEASE): string {
  return path.join(installRoot(), release, 'release.zip')
}

async function sha256File(file: string): Promise<string> {
  const digest = new Bun.CryptoHasher('sha256')
  for await (const chunk of Bun.file(file).stream())
    digest.update(chunk)
  return digest.digest('hex')
}

/**
 * Whether the archive needed to connect is present and unmodified. This only
 * lets the panel offer a repair early. The check that counts runs as root.
 */
export async function vpnArchiveIntact(archive = installedVpnArchive(), asset = vpnReleaseAsset()): Promise<boolean> {
  try {
    return asset !== null && await sha256File(archive) === asset.sha256
  }
  catch {
    return false
  }
}

function parseVersionTuple(tag: string): [number, number, number] | null {
  const m = tag.match(/v?(\d+)\.(\d+)\.(\d+)/)
  if (!m) return null
  return [Number(m[1]), Number(m[2]), Number(m[3])]
}

/** True when `version` is strictly older than `target` (e.g. `0.3.2` < `0.3.11`). */
export function isOlderVersion(version: string, target = VPN_CORE_RELEASE): boolean {
  const a = parseVersionTuple(version)
  const b = parseVersionTuple(target)
  if (!a || !b) return false
  if (a[0] !== b[0]) return a[0] < b[0]
  if (a[1] !== b[1]) return a[1] < b[1]
  return a[2] < b[2]
}

/** All installed Localtunnels binaries under App Support, newest version first. */
export function listInstalledVpnClis(): string[] {
  const root = installRoot()
  try {
    const dirs = fsSync.readdirSync(root, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && VERSION_FOLDER.test(entry.name))
      .map(entry => entry.name)
      .sort((a, b) => {
        const va = parseVersionTuple(a) ?? [0, 0, 0]
        const vb = parseVersionTuple(b) ?? [0, 0, 0]
        return (vb[0] - va[0]) || (vb[1] - va[1]) || (vb[2] - va[2])
      })
    return dirs.map(dir => path.join(root, dir, 'localtunnels'))
  }
  catch {
    return []
  }
}

/**
 * Paths of everything running, plus the developer override, any of which may
 * point into a version folder. Null when the process list could not be read.
 */
async function coresInUse(): Promise<string | null> {
  const running = await exec('/bin/ps -axww -o args=', { timeout: 5000 })
  if (!running.ok || !running.stdout.trim())
    return null
  const override = path.resolve(process.env.LOCALTUNNELS_BIN || '/')
  return [running.stdout, override, await fs.realpath(override).catch(() => '')].join('\n')
}

/**
 * Remove version folders older than `release`, about 90 MB each.
 *
 * Keeps `release` itself, anything newer, any version a process is running
 * from, and everything that is not a real version folder. When it is unclear
 * what is running, nothing is removed. Returns the names it removed.
 */
export async function removeOlderVpnCores(root = installRoot(), release = VPN_CORE_RELEASE, inUse = coresInUse): Promise<string[]> {
  const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => [])
  // `isDirectory` is false for a symlink, so one is never followed or removed.
  const older = entries
    .filter(entry => entry.isDirectory() && VERSION_FOLDER.test(entry.name) && isOlderVersion(entry.name, release))
    .map(entry => entry.name)
  if (!older.length)
    return []
  const active = await inUse().catch(() => null)
  if (active === null)
    return []

  const removed: string[] = []
  for (const name of older) {
    const folder = path.join(root, name)
    if (active.includes(`${folder}${path.sep}`))
      continue
    try {
      await fs.rm(folder, { recursive: true })
      removed.push(name)
    }
    catch {
      // Leftovers cost disk space, not a working install.
    }
  }
  return removed
}

export interface InstallOptions {
  root?: string
  asset?: VpnReleaseAsset | null
  download?: (url: string) => Promise<Response>
  inUse?: typeof coresInUse
}

export async function installVpnCore(options: InstallOptions = {}): Promise<void> {
  const asset = options.asset === undefined ? vpnReleaseAsset() : options.asset
  if (!isMacOS || !asset)
    throw new Error('VPN setup is available on macOS.')

  const root = options.root ?? installRoot()
  const download = options.download ?? (url => fetch(url, { signal: AbortSignal.timeout(90_000) }))
  await fs.mkdir(root, { recursive: true, mode: 0o700 })
  const staging = await fs.mkdtemp(path.join(root, 'download-'))
  const { filename } = asset
  try {
    const response = await download(`https://github.com/stacksjs/localtunnels/releases/download/${VPN_CORE_RELEASE}/${filename}.zip`)
    if (!response.ok || !response.body)
      throw new Error(`VPN core download failed (HTTP ${response.status}).`)
    const archive = path.join(staging, 'release.zip')
    await Bun.write(archive, response)
    if (await sha256File(archive) !== asset.sha256)
      throw new Error('The VPN core download failed its integrity check.')

    const payload = path.join(staging, 'payload')
    await fs.mkdir(payload)
    const unpack = Bun.spawn(['/usr/bin/unzip', '-q', archive, filename, 'libltvpn.dylib', '-d', payload], {
      env: { ...process.env },
      stderr: 'pipe',
    })
    const stderr = await new Response(unpack.stderr).text()
    if (await unpack.exited !== 0)
      throw new Error(stderr.trim() || 'Could not unpack the VPN core.')
    const cli = path.join(payload, 'localtunnels')
    await fs.rename(path.join(payload, filename), cli)
    await fs.chmod(cli, 0o755)
    const check = Bun.spawn([cli, 'vpn:selftest'], { env: { ...process.env }, cwd: staging, stdout: 'pipe', stderr: 'ignore' })
    let checkTimedOut = false
    const checkTimer = setTimeout(() => {
      checkTimedOut = true
      check.kill()
    }, 25_000)
    let output = ''
    let exitCode = 1
    try {
      output = await new Response(check.stdout).text()
      exitCode = await check.exited
    }
    finally {
      clearTimeout(checkTimer)
    }
    if (checkTimedOut || exitCode !== 0 || !output.includes('VPN core is healthy.'))
      throw new Error('The downloaded VPN core failed its self-test.')

    // Connecting verifies this again as root and runs what it contains.
    await fs.rename(archive, path.join(payload, 'release.zip'))

    const target = path.join(root, VPN_CORE_RELEASE)
    // Publish only after the executable and its adjacent library both work.
    await fs.rename(payload, target).catch(async (error) => {
      if (error.code !== 'EEXIST' && error.code !== 'ENOTEMPTY')
        throw error
      // Repairs a previous installation without removing it until the replacement is ready.
      const backup = path.join(staging, 'previous')
      await fs.rename(target, backup)
      try {
        await fs.rename(payload, target)
      }
      catch (error) {
        await fs.rename(backup, target)
        throw error
      }
    })
    await removeOlderVpnCores(root, VPN_CORE_RELEASE, options.inUse)
  }
  finally {
    await fs.rm(staging, { recursive: true, force: true })
  }
}
