import * as fsSync from 'node:fs'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'
import { isMacOS } from '@system-cleaner/core'

export const VPN_CORE_RELEASE = 'v0.3.11'
const ASSETS = {
  arm64: '4f05a3f7b096c46788f3dfcdbd69cfc0c5a12365904801b6755af3671465b916',
  x64: 'bbabb2621d88c44dc8423d8ae1b31cda46e32d9fda7329f32af25a7833a4c0e7',
}

function installRoot(): string {
  return path.join(os.homedir(), 'Library', 'Application Support', 'SystemCleaner', 'Localtunnels')
}

export function installedVpnCli(release = VPN_CORE_RELEASE): string {
  return path.join(installRoot(), release, 'localtunnels')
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
      .filter(entry => entry.isDirectory() && /^v?\d+\.\d+\.\d+$/.test(entry.name))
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

export async function installVpnCore(): Promise<void> {
  const arch = process.arch
  if (!isMacOS || (arch !== 'arm64' && arch !== 'x64'))
    throw new Error('Localtunnels setup is available on macOS.')

  const root = installRoot()
  await fs.mkdir(root, { recursive: true, mode: 0o700 })
  const staging = await fs.mkdtemp(path.join(root, 'download-'))
  const filename = `localtunnels-darwin-${arch}`
  try {
    const response = await fetch(`https://github.com/stacksjs/localtunnels/releases/download/${VPN_CORE_RELEASE}/${filename}.zip`, {
      signal: AbortSignal.timeout(90_000),
    })
    if (!response.ok || !response.body)
      throw new Error(`Localtunnels download failed (HTTP ${response.status}).`)
    const archive = path.join(staging, 'release.zip')
    await Bun.write(archive, response)
    const digest = new Bun.CryptoHasher('sha256')
    for await (const chunk of Bun.file(archive).stream())
      digest.update(chunk)
    if (digest.digest('hex') !== ASSETS[arch])
      throw new Error('The Localtunnels download failed its integrity check.')

    const payload = path.join(staging, 'payload')
    await fs.mkdir(payload)
    const unpack = Bun.spawn(['/usr/bin/unzip', '-q', archive, filename, 'libltvpn.dylib', '-d', payload], {
      stderr: 'pipe',
    })
    const stderr = await new Response(unpack.stderr).text()
    if (await unpack.exited !== 0)
      throw new Error(stderr.trim() || 'Could not unpack Localtunnels.')
    const cli = path.join(payload, 'localtunnels')
    await fs.rename(path.join(payload, filename), cli)
    await fs.chmod(cli, 0o755)
    const check = Bun.spawn([cli, 'vpn:selftest'], { cwd: staging, stdout: 'pipe', stderr: 'ignore' })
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
      throw new Error('The downloaded Localtunnels core failed its self-test.')

    const target = path.dirname(installedVpnCli())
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
  }
  finally {
    await fs.rm(staging, { recursive: true, force: true })
  }
}
