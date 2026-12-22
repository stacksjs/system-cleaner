import type { InstallOptions } from '../app/Support/Vpn/install'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'
import { installVpnCore, removeOlderVpnCores, VPN_CORE_RELEASE, vpnArchiveIntact } from '../app/Support/Vpn/install'

/**
 * Installing the core and clearing out the versions it replaces.
 *
 * Runs against a temporary folder and a small archive whose "core" is a shell
 * script, so nothing is downloaded and the real installation is not touched.
 */

const FILENAME = 'localtunnels-darwin-test'
const macOS = process.platform === 'darwin'
let base: string
let root: string

function folder(name: string): string {
  const dir = path.join(root, name)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'localtunnels'), name)
  return dir
}

const idle = async () => '/sbin/launchd'

beforeEach(() => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-vpn-install-'))
  root = path.join(base, 'Application Support $HOME \'q\'')
  fs.mkdirSync(root)
})

afterEach(() => {
  fs.rmSync(base, { recursive: true, force: true })
})

describe('removeOlderVpnCores', () => {
  it('removes older versions and keeps the installed and newer ones', async () => {
    for (const name of ['v0.3.1', 'v0.3.2', 'v0.3.11', 'v0.4.0'])
      folder(name)
    expect((await removeOlderVpnCores(root, 'v0.3.11', idle)).sort()).toEqual(['v0.3.1', 'v0.3.2'])
    expect(fs.readdirSync(root).sort()).toEqual(['v0.3.11', 'v0.4.0'])
  })

  it('leaves alone everything that is not exactly a version folder', async () => {
    const names = ['v0.3.1-backup', 'my v0.3.1', 'v0.3', 'v0.3.1.2', 'download-abc', 'notes']
    for (const name of names)
      folder(name)
    // A file and a symlink named like versions.
    fs.writeFileSync(path.join(root, 'v0.1.0'), 'file')
    const elsewhere = path.join(base, 'elsewhere')
    fs.mkdirSync(elsewhere)
    fs.writeFileSync(path.join(elsewhere, 'keep'), 'keep')
    if (process.platform !== 'win32')
      fs.symlinkSync(elsewhere, path.join(root, 'v0.2.0'))
    const before = fs.readdirSync(root).sort()

    expect(await removeOlderVpnCores(root, 'v0.3.11', idle)).toEqual([])
    expect(fs.readdirSync(root).sort()).toEqual(before)
    expect(fs.existsSync(path.join(elsewhere, 'keep'))).toBe(true)
  })

  it('keeps a version that is running', async () => {
    const running = folder('v0.3.1')
    folder('v0.3.10')
    // v0.3.1 is a prefix of v0.3.10, which must not count as running.
    const inUse = async () => `/sbin/launchd\n${path.join(running, 'localtunnels')} vpn:up --listen 0`
    expect(await removeOlderVpnCores(root, 'v0.3.11', inUse)).toEqual(['v0.3.10'])
    expect(fs.readdirSync(root)).toEqual(['v0.3.1'])
  })

  it('removes nothing when it cannot tell what is running', async () => {
    folder('v0.3.1')
    expect(await removeOlderVpnCores(root, 'v0.3.11', async () => null)).toEqual([])
    expect(await removeOlderVpnCores(root, 'v0.3.11', async () => {
      throw new Error('ps failed')
    })).toEqual([])
    expect(fs.readdirSync(root)).toEqual(['v0.3.1'])
  })

  it.skipIf(!macOS)('finds a really running version, and the developer override, by itself', async () => {
    const running = folder('v0.3.1')
    folder('v0.3.2')
    const override = folder('v0.3.3')
    // A script, because macOS kills a copy of one of its own programs within
    // milliseconds of starting it. It waits on stdin until it is stopped.
    fs.writeFileSync(path.join(running, 'localtunnels'), '#!/bin/sh\nread -r line\n', { mode: 0o755 })
    fs.chmodSync(path.join(running, 'localtunnels'), 0o755)
    const child = Bun.spawn([path.join(running, 'localtunnels'), '20'], { stdin: 'pipe' })
    const previous = process.env.LOCALTUNNELS_BIN
    process.env.LOCALTUNNELS_BIN = path.join(override, 'localtunnels')
    try {
      expect(await removeOlderVpnCores(root, 'v0.3.11')).toEqual(['v0.3.2'])
      expect(child.exitCode ?? child.signalCode).toBeNull()
    }
    finally {
      child.kill()
      await child.exited
      if (previous === undefined) delete process.env.LOCALTUNNELS_BIN
      else process.env.LOCALTUNNELS_BIN = previous
    }
  })
})

describe('installVpnCore', () => {
  function release(core: string): InstallOptions {
    const build = fs.mkdtempSync(path.join(base, 'build-'))
    fs.writeFileSync(path.join(build, FILENAME), core, { mode: 0o755 })
    fs.writeFileSync(path.join(build, 'libltvpn.dylib'), 'library')
    const zip = path.join(build, 'release.zip')
    expect(Bun.spawnSync(['/usr/bin/zip', '-q', zip, FILENAME, 'libltvpn.dylib'], { cwd: build }).exitCode).toBe(0)
    const bytes = fs.readFileSync(zip)
    return {
      root,
      asset: { filename: FILENAME, sha256: new Bun.CryptoHasher('sha256').update(bytes).digest('hex') },
      download: async () => new Response(bytes),
      inUse: idle,
    }
  }
  const HEALTHY = '#!/bin/sh\necho "VPN core is healthy."\n'

  it.skipIf(!macOS)('keeps the verified archive for connecting, then removes older versions', async () => {
    folder('v0.3.1')
    folder('v0.3.2')
    const options = release(HEALTHY)
    await installVpnCore(options)

    expect(fs.readdirSync(root)).toEqual([VPN_CORE_RELEASE])
    expect(fs.readdirSync(path.join(root, VPN_CORE_RELEASE)).sort()).toEqual(['libltvpn.dylib', 'localtunnels', 'release.zip'])
    const archive = path.join(root, VPN_CORE_RELEASE, 'release.zip')
    expect(await vpnArchiveIntact(archive, options.asset!)).toBe(true)

    fs.appendFileSync(archive, 'x')
    expect(await vpnArchiveIntact(archive, options.asset!)).toBe(false)
    // Installing again repairs it in place.
    await installVpnCore(options)
    expect(await vpnArchiveIntact(archive, options.asset!)).toBe(true)
    fs.rmSync(archive)
    expect(await vpnArchiveIntact(archive, options.asset!)).toBe(false)
  })

  it.skipIf(!macOS)('removes nothing when the install fails', async () => {
    folder('v0.3.1')
    const tampered = release(HEALTHY)
    tampered.asset = { ...tampered.asset!, sha256: '0'.repeat(64) }
    for (const options of [release('#!/bin/sh\nexit 1\n'), tampered]) {
      const failure = await installVpnCore(options).then(() => '', error => error.message)
      expect(failure).toMatch(/self-test|integrity check/)
      expect(fs.readdirSync(root)).toEqual(['v0.3.1'])
    }
  })
})

describe('readCore', () => {
  it.skipIf(!macOS)('asks for a repair when the archive is missing, though the core itself works', async () => {
    const home = path.join(base, 'home')
    const dir = path.join(home, 'Library', 'Application Support', 'SystemCleaner', 'Localtunnels', VPN_CORE_RELEASE)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'localtunnels'), `#!/bin/sh\necho "localtunnels/${VPN_CORE_RELEASE.slice(1)} VPN core is healthy."\n`, { mode: 0o755 })
    // A separate process, because the home directory is what is being replaced.
    const child = Bun.spawn([process.execPath, '-e', `
      const { readCore } = await import(${JSON.stringify(path.resolve(import.meta.dir, '../app/Support/Vpn/status.ts'))})
      console.log(JSON.stringify(await readCore()))
    `], { env: { PATH: '/usr/bin:/bin', HOME: home }, stdout: 'pipe', stderr: 'pipe' })
    const output = await new Response(child.stdout).text()
    await child.exited
    const core = JSON.parse(output.trim().split('\n').at(-1)!)
    expect(core.cliPath).toBe(path.join(dir, 'localtunnels'))
    expect(core.updateRequired).toBe(false)
    expect(core.healthy).toBe(false)
    expect(core.detail).toContain('Repair the VPN core')
  }, 20_000)
})
