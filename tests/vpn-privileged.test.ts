import type { CommandOptions, ConnectRequest } from '../app/Support/Vpn/control'
import type { VpnReleaseAsset } from '../app/Support/Vpn/install'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'
import { buildAuthorizationScript, buildConnectCommand, buildDisconnectCommand, formatOsaError } from '../app/Support/Vpn/control'
import { vpnReleaseAsset } from '../app/Support/Vpn/install'
import {
  AUTH_KEY_UNREADABLE,
  CORE_ARCHIVE_MISSING,
  CORE_INTEGRITY_FAILED,
  CORE_UNPACK_FAILED,
  withAuthKeyFile,
} from '../app/Support/Vpn/privileged'

/**
 * What the elevated shell runs, and how the auth key gets to it.
 *
 * The real script is executed here, start to finish, with nothing elevated:
 * the state directory is a temporary one owned by this user, the "as the
 * signed-in user" prefix is empty, and the core is a shell script that reports
 * what it was given instead of opening a tunnel.
 */

const URL = 'ws://coordinator.example:51821'
// Random, so finding it in the process list can only mean this run leaked it.
const SECRET = `k_${crypto.randomUUID()}`
const FILENAME = 'localtunnels-darwin-test'
const macOS = process.platform === 'darwin'

// Every path the script handles carries these, so quoting is always in play.
const AWKWARD = 'a b\'c"d$HOME`id`;e'

// Records its arguments, its own `ps` line, stdin and environment in $HOME,
// which is the state directory.
const FAKE_CORE = `#!/bin/sh
echo "$0 $*" >> "$HOME/ran"
[ "$1" = vpn:down ] && { /bin/rm -f "$HOME/vpn/restore.json"; exit 0; }
/bin/ps -axww -o args= > "$HOME/ps"
/usr/bin/env > "$HOME/env"
/bin/cat > "$HOME/stdin"
echo "  Interface: utun9 (100.100.0.2/16, mtu 1420)"
exec /bin/sleep 20
`

let base: string
let state: string
let archive: string
let asset: VpnReleaseAsset

function sha256(file: string): string {
  return new Bun.CryptoHasher('sha256').update(fs.readFileSync(file)).digest('hex')
}

function writeArchive(file: string, core: string): void {
  const build = fs.mkdtempSync(path.join(base, 'build-'))
  fs.writeFileSync(path.join(build, FILENAME), core, { mode: 0o755 })
  fs.writeFileSync(path.join(build, 'libltvpn.dylib'), 'library')
  fs.rmSync(file, { force: true })
  const zip = Bun.spawnSync(['/usr/bin/zip', '-q', file, FILENAME, 'libltvpn.dylib'], { cwd: build })
  expect(zip.exitCode).toBe(0)
}

function options(extra: CommandOptions = {}): CommandOptions {
  return { asset, context: { state, owner: process.getuid!(), asUser: '' }, ...extra }
}

function run(command: string, env: Record<string, string> = {}): { exitCode: number, stderr: string } {
  const result = Bun.spawnSync(['/bin/sh', '-c', command], { env: { PATH: '/usr/bin:/bin', ...env }, stdin: 'ignore' })
  return { exitCode: result.exitCode, stderr: result.stderr.toString() }
}

function connect(request: Partial<ConnectRequest> = {}, extra: CommandOptions = {}, env = {}): { exitCode: number, stderr: string } {
  return run(buildConnectCommand(archive, { coordinatorUrl: URL, ...request }, options(extra)), env)
}

function inState(name: string): string {
  return path.join(state, name)
}

function sessionPid(): number {
  return Number(fs.readFileSync(inState('session'), 'utf8').split('\n')[0])
}

beforeEach(() => {
  if (!macOS) return
  base = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'sc-vpn-root-'))
  state = path.join(base, `state ${AWKWARD}`)
  const installed = path.join(base, `installed ${AWKWARD}`)
  fs.mkdirSync(installed)
  archive = path.join(installed, 'release.zip')
  writeArchive(archive, FAKE_CORE)
  asset = { filename: FILENAME, sha256: sha256(archive) }
})

afterEach(() => {
  if (!macOS) return
  try {
    process.kill(sessionPid(), 'SIGKILL')
  }
  catch {
    // Nothing was started.
  }
  fs.rmSync(base, { recursive: true, force: true })
})

describe('verified VPN core', () => {
  it('never names the user-writable executable, only the verified copy', () => {
    const release = { filename: 'localtunnels-darwin-arm64', sha256: 'f'.repeat(64) }
    for (const command of [
      buildConnectCommand('/Users/me/v1/release.zip', { coordinatorUrl: URL }, { asset: release }),
      buildDisconnectCommand(42, '/Users/me/v1/release.zip', { asset: release }),
    ]) {
      expect(command).toContain('state=\'/private/var/db/org.stacksjs.system-cleaner.vpn.')
      expect(command).toContain('core="$state/core"')
      expect(command).toContain('"$core/localtunnels"')
      expect(command).not.toContain('/Users/me/v1/localtunnels')
      // The user's file is read as the user, and only ever read.
      expect(command).toContain(`/usr/bin/sudo -n -u '#${process.getuid?.() ?? -1}' /bin/cat '/Users/me/v1/release.zip'`)
      expect(command.split('/Users/me/v1').length).toBe(2)
    }
  })

  it('takes the digest from the app, not from anything beside the download', () => {
    const pinned = vpnReleaseAsset('arm64', 'darwin')!
    expect(pinned.sha256).toMatch(/^[a-f0-9]{64}$/)
    expect(buildConnectCommand('/x/release.zip', { coordinatorUrl: URL }, { asset: pinned })).toContain(`= '${pinned.sha256}' ]`)
    expect(vpnReleaseAsset('ia32', 'darwin')).toBeNull()
  })

  it('does not load a library named by the environment', () => {
    const previous = process.env.LTVPN_LIB
    process.env.LTVPN_LIB = '/tmp/evil.dylib'
    try {
      const pinned = { asset: vpnReleaseAsset('arm64', 'darwin')! }
      expect(buildConnectCommand('/x/release.zip', { coordinatorUrl: URL }, pinned)).not.toContain('LTVPN_LIB')
      expect(buildDisconnectCommand(42, '/x/release.zip', pinned)).not.toContain('LTVPN_LIB')
    }
    finally {
      if (previous === undefined) delete process.env.LTVPN_LIB
      else process.env.LTVPN_LIB = previous
    }
  })

  it.skipIf(!macOS)('runs the copy it verified, from a private directory', () => {
    const result = connect()
    expect(result.stderr).toBe('')
    expect(result.exitCode).toBe(0)
    expect(fs.readFileSync(inState('ran'), 'utf8')).toBe(`${inState('core/localtunnels')} vpn:up --coordinator ${URL} --listen 0\n`)
    expect(fs.readdirSync(inState('core')).sort()).toEqual(['libltvpn.dylib', 'localtunnels'])
    expect(fs.statSync(inState('core')).mode & 0o777).toBe(0o700)
    expect(fs.existsSync(inState('core.new'))).toBe(false)
    expect(fs.existsSync(inState('starting'))).toBe(false)
    // The recorded process is the core itself, so disconnect signals the right one.
    expect(Bun.spawnSync(['/bin/ps', '-o', 'args=', '-p', String(sessionPid())]).stdout.toString()).toContain('/bin/sleep 20')
  })

  it.skipIf(!macOS)('refuses a changed download and keeps the last verified core', () => {
    expect(connect().exitCode).toBe(0)
    process.kill(sessionPid(), 'SIGKILL')
    const ran = fs.readFileSync(inState('ran'), 'utf8')

    writeArchive(archive, FAKE_CORE.replace('#!/bin/sh', '#!/bin/sh\n: > "$HOME/pwned"'))
    const result = connect()
    expect(result.exitCode).not.toBe(0)
    expect(formatOsaError(result.stderr).error).toBe(CORE_INTEGRITY_FAILED)
    expect(fs.existsSync(inState('pwned'))).toBe(false)
    expect(fs.readFileSync(inState('ran'), 'utf8')).toBe(ran)
    expect(fs.existsSync(inState('core.new'))).toBe(false)
    expect(sha256(inState('core/localtunnels'))).toBe(new Bun.CryptoHasher('sha256').update(FAKE_CORE).digest('hex'))
  })

  it.skipIf(!macOS)('refuses to run without the download', () => {
    fs.rmSync(archive)
    const result = connect()
    expect(result.exitCode).not.toBe(0)
    expect(formatOsaError(result.stderr).error).toBe(CORE_ARCHIVE_MISSING)
    expect(fs.existsSync(inState('ran'))).toBe(false)
    expect(fs.existsSync(inState('starting'))).toBe(false)
  })

  it.skipIf(!macOS)('refuses a verified download that does not hold the core', () => {
    const result = connect({}, { asset: { ...asset, filename: 'something-else' } })
    expect(formatOsaError(result.stderr).error).toBe(CORE_UNPACK_FAILED)
    expect(fs.existsSync(inState('ran'))).toBe(false)
  })

  it.skipIf(!macOS)('refuses a state directory owned by someone else', () => {
    const context = { state, owner: process.getuid!() + 1, asUser: '' }
    expect(connect({}, { context }).exitCode).not.toBe(0)
    expect(fs.existsSync(inState('core'))).toBe(false)
  })

  it.skipIf(!macOS)('restores the network with the verified core, even after the download is gone', () => {
    expect(connect().exitCode).toBe(0)
    const pid = sessionPid()
    fs.writeFileSync(inState('vpn/restore.json'), '{}')
    fs.rmSync(archive)

    const result = run(buildDisconnectCommand(pid, archive, options()))
    expect(result.stderr).toBe('')
    expect(result.exitCode).toBe(0)
    expect(fs.readFileSync(inState('ran'), 'utf8')).toContain(`${inState('core/localtunnels')} vpn:down\n`)
    expect(fs.existsSync(inState('vpn/restore.json'))).toBe(false)
  }, 15_000)

  it.skipIf(!macOS)('does not restore the network with an unverified core', () => {
    fs.mkdirSync(inState('vpn'), { recursive: true })
    fs.writeFileSync(inState('vpn/restore.json'), '{}')
    writeArchive(archive, `${FAKE_CORE}# changed\n`)
    const result = run(buildDisconnectCommand(null, archive, options()))
    expect(formatOsaError(result.stderr).error).toBe(CORE_INTEGRITY_FAILED)
    expect(fs.existsSync(inState('ran'))).toBe(false)
  })
})

describe('VPN auth key', () => {
  const request = { coordinatorUrl: URL, authKey: SECRET }

  it('is not part of the command, which any user can read with ps', () => {
    const command = buildConnectCommand('/x/release.zip', request, { authKeyFile: '/private/tmp/k/authkey', asset: vpnReleaseAsset('arm64', 'darwin')! })
    expect(command).not.toContain(SECRET)
    expect(buildAuthorizationScript(command)).not.toContain(SECRET)
    expect(command).not.toContain('--auth-key')
  })

  it('refuses to build a command that would drop the key', () => {
    let message = ''
    try {
      buildConnectCommand('/x/release.zip', request, { asset: vpnReleaseAsset('arm64', 'darwin')! })
    }
    catch (error) {
      message = (error as Error).message
    }
    expect(message).toContain('must be passed in a file')
    expect(message).not.toContain(SECRET)
  })

  it.skipIf(!macOS)('reaches the core through its environment and no command line', async () => {
    const parent = path.join(base, `keys ${AWKWARD}`)
    fs.mkdirSync(parent)
    await withAuthKeyFile(SECRET, async (authKeyFile) => {
      const result = connect({ authKey: SECRET }, { authKeyFile })
      expect(result.stderr).toBe('')
      expect(result.exitCode).toBe(0)
      // Gone as soon as it was read, not only once the connection is up.
      expect(fs.existsSync(authKeyFile!)).toBe(false)
    }, parent)

    expect(fs.readFileSync(inState('env'), 'utf8').split('\n')).toContain(`LOCALTUNNELS_AUTH_KEY=${SECRET}`)
    expect(fs.readFileSync(inState('stdin'), 'utf8')).toBe('')
    const processes = fs.readFileSync(inState('ps'), 'utf8')
    expect(processes).toContain('vpn:up')
    expect(processes).not.toContain(SECRET)
    expect(fs.readFileSync(inState('tunnel.log'), 'utf8')).not.toContain(SECRET)
    expect(fs.readFileSync(inState('session'), 'utf8')).not.toContain(SECRET)
    expect(Bun.spawnSync(['/bin/ps', '-o', 'args=', '-p', String(sessionPid())]).stdout.toString()).toContain('/bin/sleep 20')
  })

  it.skipIf(!macOS)('stops without running the core, and without echoing the file, when the key is unusable', () => {
    const authKeyFile = path.join(base, 'authkey')
    for (const contents of [null, '', 'not a key; id', 'one\ntwo']) {
      if (contents !== null)
        fs.writeFileSync(authKeyFile, contents)
      const result = connect({ authKey: SECRET }, { authKeyFile })
      expect(result.exitCode).not.toBe(0)
      expect(result.stderr.trim()).toBe(AUTH_KEY_UNREADABLE)
      expect(formatOsaError(result.stderr).error).toBe(AUTH_KEY_UNREADABLE)
      expect(fs.existsSync(authKeyFile)).toBe(false)
    }
    expect(fs.existsSync(inState('ran'))).toBe(false)
  })

  it.skipIf(process.platform === 'win32')('keeps the key in a private file and deletes it on every outcome', async () => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-vpn-key-'))
    try {
      const seen: string[] = []
      const inspect = (file?: string) => {
        seen.push(file!)
        expect(fs.readFileSync(file!, 'utf8')).toBe(`${SECRET}\n`)
        expect(fs.statSync(file!).mode & 0o777).toBe(0o600)
        expect(fs.statSync(path.dirname(file!)).mode & 0o777).toBe(0o700)
      }
      // Success, and a cancelled prompt, which is a result rather than a throw.
      for (const outcome of [{ success: true }, { success: false, error: 'Cancelled' }]) {
        expect(await withAuthKeyFile(SECRET, async (file) => {
          inspect(file)
          return outcome
        }, parent)).toEqual(outcome)
        expect(fs.readdirSync(parent)).toEqual([])
      }
      // A failure.
      const failure = withAuthKeyFile(SECRET, async (file) => {
        inspect(file)
        throw new Error('osascript failed')
      }, parent)
      expect(failure).rejects.toThrow('osascript failed')
      await failure.catch(() => {})
      expect(fs.readdirSync(parent)).toEqual([])
      expect(seen.length).toBe(3)

      // No key, no file.
      expect(await withAuthKeyFile(undefined, async file => file, parent)).toBeUndefined()
      expect(fs.readdirSync(parent)).toEqual([])
    }
    finally {
      fs.rmSync(parent, { recursive: true, force: true })
    }
  })
})
