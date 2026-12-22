import type { VpnReleaseAsset } from './install'
import type { PrivilegedContext } from './privileged'
import type { TunnelInterface, VpnIdentity } from './status'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { exec, isMacOS, shellEscape } from '@system-cleaner/core'
import { installedVpnArchive, vpnReleaseAsset } from './install'
import { AUTH_KEY_UNREADABLE, CORE_ARCHIVE_MISSING, CORE_INTEGRITY_FAILED, CORE_UNPACK_FAILED, EXPORT_AUTH_KEY, PRIVILEGED, readAuthKeyScript, stageCoreScript, VERIFIED_CLI, withAuthKeyFile } from './privileged'
import { invalidateVpnCache, readCore, readIdentity, readTunnels, vpnDir } from './status'

export const DNS_PRESETS = {
  cloudflare: '1.1.1.1,1.0.0.1',
  quad9: '9.9.9.9,149.112.112.112',
  google: '8.8.8.8,8.8.4.4',
} as const

export type DnsPreset = keyof typeof DNS_PRESETS

export const DNS_LABELS: Record<DnsPreset, string> = {
  cloudflare: 'Cloudflare (1.1.1.1)',
  quad9: 'Quad9 (9.9.9.9)',
  google: 'Google (8.8.8.8)',
}

export function isDnsPreset(value: unknown): value is DnsPreset {
  return typeof value === 'string' && value in DNS_PRESETS
}

export interface ConnectRequest {
  /** Coordinator WebSocket URL. */
  coordinatorUrl: string
  /** Shared secret, when the coordinator requires one. */
  authKey?: string
  /** Exit node: a base64 public key, or `auto`. */
  useExit?: string
  /** DNS resolver preset for full-tunnel exit mode. */
  dns?: DnsPreset
  /** Block traffic outside the tunnel in exit mode if the tunnel drops. */
  killSwitch?: boolean
  /** With `killSwitch`, still permit local network (LAN) traffic. */
  allowLan?: boolean
}

/**
 * A coordinator URL: scheme, host, optional port. Nothing else.
 *
 * Deliberately narrower than a URL parser would accept — no path, query,
 * fragment or userinfo, because none of them mean anything to the coordinator
 * and each is somewhere for a payload to hide.
 */
const COORDINATOR_URL = /^wss?:\/\/(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*|\[[a-f0-9:.]+\])(?::([0-9]{1,5}))?$/i

/** base64url, as `vpn:coordinator` mints auth keys. */
const AUTH_KEY = /^[\w-]{1,128}$/

/** A 32-byte key in standard base64, as every public key in this system is. */
const PUBLIC_KEY = /^[a-z0-9+/]{43}=$/i

export type Validated = { ok: true, request: Required<Pick<ConnectRequest, 'coordinatorUrl'>> & ConnectRequest } | { ok: false, error: string }

/** Check a connect request, rejecting anything that is not exactly in shape. */
export function validateConnectRequest(input: unknown): Validated {
  if (typeof input !== 'object' || input === null)
    return { ok: false, error: 'Expected a connection request' }
  const r = input as Record<string, unknown>

  const coordinatorUrl = typeof r.coordinatorUrl === 'string' ? r.coordinatorUrl.trim() : ''
  const match = COORDINATOR_URL.exec(coordinatorUrl)
  if (!match || coordinatorUrl.length > 270 || (match[1] && Number(match[1]) === 0) || !URL.canParse(coordinatorUrl))
    return { ok: false, error: 'Enter a ws:// or wss:// coordinator address with a valid host and port.' }

  if (r.authKey !== undefined && r.authKey !== '') {
    if (typeof r.authKey !== 'string' || !AUTH_KEY.test(r.authKey))
      return { ok: false, error: 'Auth key must be base64url text' }
  }

  if (r.useExit !== undefined && r.useExit !== '') {
    if (typeof r.useExit !== 'string')
      return { ok: false, error: 'Exit node must be a public key or "auto"' }
    if (r.useExit !== 'auto' && !PUBLIC_KEY.test(r.useExit))
      return { ok: false, error: 'Exit node must be a public key or "auto"' }
  }

  let dns: DnsPreset | undefined
  if (r.dns !== undefined && r.dns !== '') {
    if (!isDnsPreset(r.dns))
      return { ok: false, error: 'DNS resolver must be cloudflare, quad9, or google' }
    dns = r.dns
  }

  if (r.killSwitch !== undefined && typeof r.killSwitch !== 'boolean')
    return { ok: false, error: 'Kill switch must be true or false' }
  if (r.allowLan !== undefined && typeof r.allowLan !== 'boolean')
    return { ok: false, error: 'Allow LAN must be true or false' }

  const hasExit = Boolean(r.useExit)
  const killSwitch = hasExit && r.killSwitch === true
  const allowLan = killSwitch && r.allowLan === true

  return {
    ok: true,
    request: {
      coordinatorUrl,
      ...(r.authKey ? { authKey: r.authKey as string } : {}),
      ...(hasExit ? { useExit: r.useExit as string } : {}),
      ...(hasExit && dns ? { dns } : {}),
      ...(killSwitch ? { killSwitch: true } : {}),
      ...(allowLan ? { allowLan: true } : {}),
    },
  }
}

export interface ControlResult {
  success: boolean
  error?: string
}

export interface ManagedConnection {
  pid: number
  coordinatorUrl: string
  mode: 'mesh' | 'exit'
  tunnel: TunnelInterface | null
  uptimeSeconds: number | null
  dns: DnsPreset | null
  killSwitch: boolean
  allowLan: boolean
}

const ROOT = PRIVILEGED.state
const SESSION = path.join(ROOT, 'session')
const LOG = path.join(ROOT, 'tunnel.log')
const READY = path.join(ROOT, 'ready')
const PUBLIC = path.join(ROOT, 'publickey')
const RESTORE = path.join(ROOT, 'vpn', 'restore.json')
const PS = 'LC_ALL=C /bin/ps -o uid=,lstart= -p'
const FULL_TUNNEL_READY = 'full tunnel: default route and DNS via '
const INTERFACE_LINE = /^\s*Interface:\s+(utun\d+) \(([\d.]+)\/\d+,/m

/**
 * The elevated shell owns the process record and logs. The live process must
 * still have the recorded UID and start time when the shell sends a signal.
 */
function sessionScript(context: PrivilegedContext): string[] {
  return [
    `state=${shellEscape(context.state)}`,
    'session="$state/session"',
    'log="$state/tunnel.log"',
    'core="$state/core"',
    `check_session() { { IFS= read -r pid; IFS= read -r started; } 2>/dev/null < "$session" || return 1; case "$pid" in ""|*[!0-9]*) return 1;; esac; [ "$pid" -gt 1 ] && [ "$(${PS} "$pid" 2>/dev/null)" = "$started" ]; }`,
    'same_session() { check_session && [ "$pid" = "$expected" ]; }',
    'wait_for_exit() { attempt=0; while same_session && [ "$attempt" -lt "$1" ]; do /bin/sleep 0.25; attempt=$((attempt + 1)); done; }',
    'stop_session() { if same_session; then /bin/kill -TERM "$pid"; wait_for_exit 32; fi; if same_session; then /bin/kill -KILL "$pid"; wait_for_exit 8; fi; if same_session; then echo "The VPN process could not be stopped." >&2; return 1; fi; }',
  ]
}

/**
 * Run the verified core. `LTVPN_LIB` is deliberately not passed on: it names a
 * library to load into the root process, and the archive carries its own.
 */
function vpnCommand(args: string[], context: PrivilegedContext, hasAuthKey = false): string {
  const env = [
    'PATH=/usr/bin:/bin:/usr/sbin:/sbin',
    `HOME=${context.state}`,
    `LOCALTUNNELS_HOME=${context.state}`,
  ]
  return [
    '/usr/bin/env -i',
    ...env.map(shellEscape),
    ...(hasAuthKey ? [EXPORT_AUTH_KEY] : []),
    VERIFIED_CLI,
    ...args.map(shellEscape),
  ].join(' ')
}

function restoreNetwork(context: PrivilegedContext, prepare?: string): string {
  const restore = `cd "$state" && ${vpnCommand(['vpn:down'], context)} >> "$log" 2>&1`
  return `if [ -f "$state/vpn/restore.json" ]; then ${prepare ? `${prepare}; ` : ''}{ ${restore}; } || { echo "The previous VPN network settings could not be restored." >&2; exit 1; }; fi`
}

function lockScript(context: PrivilegedContext): string[] {
  return [
    '/bin/mkdir -p -m 755 "$state"',
    `[ "$( /usr/bin/stat -f %u "$state" )" = ${context.owner} ] && [ ! -L "$state" ] || exit 1`,
    // Reclaim a lock directory left behind by a crash or reboot (older than 5 minutes).
    'if [ -d "$state/starting" ] && [ ! -L "$state/starting" ] && [ -n "$(/usr/bin/find "$state/starting" -maxdepth 0 -mmin +5 2>/dev/null)" ]; then /bin/rmdir "$state/starting" 2>/dev/null || true; fi',
    '/bin/mkdir "$state/starting" || exit 1',
    'trap \'/bin/rm -rf "$core.new"; /bin/rmdir "$state/starting" 2>/dev/null || true\' EXIT',
  ]
}

export interface CommandOptions {
  /** File holding the auth key. Required when the request has one. */
  authKeyFile?: string
  /** Release archive the core must match. Defaults to the pinned release. */
  asset?: VpnReleaseAsset
  context?: PrivilegedContext
}

function requireAsset(options: CommandOptions): VpnReleaseAsset {
  const asset = options.asset ?? vpnReleaseAsset()
  if (!asset)
    throw new Error('No VPN core is available for this Mac.')
  return asset
}

/** `archive` is the downloaded release. Root verifies its own copy of it. */
export function buildConnectCommand(archive: string, request: ConnectRequest, options: CommandOptions = {}): string {
  const context = options.context ?? PRIVILEGED
  // Never drop the key silently, and never fall back to the command line.
  if (request.authKey && !options.authKeyFile)
    throw new Error('The VPN auth key must be passed in a file.')

  const args = ['vpn:up', '--coordinator', request.coordinatorUrl, '--listen', '0']
  if (request.useExit) {
    args.push('--use-exit', request.useExit, '--full-tunnel')
    if (request.dns && isDnsPreset(request.dns))
      args.push('--dns', DNS_PRESETS[request.dns])
    if (request.killSwitch) {
      args.push('--kill-switch')
      if (request.allowLan)
        args.push('--allow-lan')
    }
  }

  const sessionMeta = request.useExit
    ? `dns=${request.dns ?? 'cloudflare'} killSwitch=${request.killSwitch ? '1' : '0'} allowLan=${request.killSwitch && request.allowLan ? '1' : '0'}`
    : ''

  const hasAuthKey = Boolean(options.authKeyFile)
  const identity = path.join(context.state, 'vpn')
  const key = path.join(identity, 'privatekey')
  const userKey = path.join(vpnDir(), 'privatekey')
  const readAsUser = `${context.asUser}/bin/cat ${shellEscape(userKey)}`
  return [
    'umask 077',
    ...sessionScript(context),
    stageCoreScript(archive, requireAsset(options), context),
    ...(options.authKeyFile ? [readAuthKeyScript(options.authKeyFile, context)] : []),
    ...lockScript(context),
    'if check_session; then echo "A VPN session is already running." >&2; exit 1; fi',
    'cd "$state" || exit 1',
    'stage_core || exit 1',
    restoreNetwork(context),
    `/bin/mkdir -p -m 711 ${shellEscape(identity)}`,
    // Import the existing key as the signed-in user, while keeping the root
    // client's network-restore files in its own directory.
    `if [ ! -f ${shellEscape(key)} ] && key=$(${readAsUser} 2>/dev/null); then if printf '%s' "$key" | /usr/bin/grep -Eq '^[A-Za-z0-9+/]{43}=$'; then printf '%s\n' "$key" > ${shellEscape(key)}; fi; fi`,
    'ready="$state/ready"',
    'public="$state/publickey"',
    '/bin/rm -f "$ready"',
    ': > "$log" && /bin/chmod 644 "$log" || exit 1',
    // macOS nohup tries to detach from a console that the authorization
    // service does not have. Ignore SIGHUP and close its IO in the child.
    // `$!` is the last process of a pipeline, so it is the core either way.
    `${hasAuthKey ? 'printf \'%s\\n\' "$auth_key" | ' : ''}(trap '' HUP; exec ${vpnCommand(args, context, hasAuthKey)}) ${hasAuthKey ? '' : '< /dev/null '}> "$log" 2>&1 & pid=$!`,
    'unset auth_key',
    'expected=$pid',
    `started=$(${PS} "$pid")`,
    `printf '%s\n' "$pid" "$started" ${shellEscape(request.coordinatorUrl)} ${request.useExit ? 'exit' : 'mesh'} ${shellEscape(sessionMeta)} > "$session.new" && /bin/chmod 644 "$session.new" && /bin/mv -f "$session.new" "$session" || { kill "$pid"; exit 1; }`,
    'attempt=0',
    `while check_session && [ "$attempt" -lt 48 ]; do if /usr/bin/grep -q '^ *Interface: *utun' "$log"${request.useExit ? ` && /usr/bin/grep -Fq ${shellEscape(FULL_TUNNEL_READY)} "$log"` : ''}; then /usr/bin/grep -m 1 '^ *Interface: *utun' "$log" > "$ready" && /bin/chmod 644 "$ready" || exit 1; /usr/bin/awk '/^ *Public key: +[A-Za-z0-9+\\/]+=$/ {print $NF; exit}' "$log" > "$public" && /bin/chmod 644 "$public"; exit 0; fi; /bin/sleep 0.5; attempt=$((attempt + 1)); done`,
    'stop_session || exit 1',
    restoreNetwork(context),
    'exit 1',
  ].join('; ')
}

/**
 * Restoring the network also runs the core as root. The copy verified at
 * connect is still in the root-owned directory, so it is preferred, and the
 * archive is only needed when that copy is gone.
 */
export function buildDisconnectCommand(expectedPid: number | null, archive: string, options: CommandOptions = {}): string {
  const context = options.context ?? PRIVILEGED
  return [
    'umask 077',
    ...sessionScript(context),
    stageCoreScript(archive, requireAsset(options), context),
    ...lockScript(context),
    `expected=${expectedPid ?? 0}`,
    'if check_session && [ "$pid" != "$expected" ]; then echo "The VPN session changed. Refresh its status and try again." >&2; exit 1; fi',
    'stop_session || exit 1',
    restoreNetwork(context, `[ -x ${VERIFIED_CLI} ] || stage_core || exit 1`),
  ].join('; ')
}

export function buildAuthorizationScript(command: string): string {
  const escaped = command.replace(/[\\"]/g, character => `\\${character}`).replace(/\n/g, '\\n')
  return `do shell script "${escaped}" with administrator privileges`
}

async function authorize(command: string): Promise<ControlResult> {
  const child = Bun.spawn(['/usr/bin/osascript', '-'], {
    env: { ...process.env },
    stdin: new Blob([buildAuthorizationScript(command)]),
    stdout: 'ignore',
    stderr: 'pipe',
  })
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    child.kill()
  }, 150_000)
  try {
    const stderr = await new Response(child.stderr).text()
    const exitCode = await child.exited
    if (timedOut)
      return { success: false, error: 'VPN authorization timed out. Try again when you can respond to the macOS prompt.' }
    return exitCode === 0 ? { success: true } : formatOsaError(stderr)
  }
  finally {
    clearTimeout(timer)
  }
}

function readRootFile(file: string, maxBytes: number): string {
  try {
    const directory = fs.lstatSync(ROOT)
    if (directory.uid !== 0 || !directory.isDirectory())
      return ''
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
    try {
      const stat = fs.fstatSync(fd)
      if (stat.uid !== 0 || !stat.isFile())
        return ''
      const contents = Buffer.alloc(Math.min(stat.size, maxBytes))
      const bytes = fs.readSync(fd, contents, 0, contents.length, Math.max(0, stat.size - maxBytes))
      return contents.toString('utf8', 0, bytes)
    }
    finally {
      fs.closeSync(fd)
    }
  }
  catch {
    return ''
  }
}

function parseSessionMeta(line: string | undefined, mode: 'mesh' | 'exit'): {
  dns: DnsPreset | null
  killSwitch: boolean
  allowLan: boolean
} {
  if (mode !== 'exit')
    return { dns: null, killSwitch: false, allowLan: false }
  const text = line || ''
  const dnsMatch = text.match(/\bdns=([a-z0-9]+)\b/)
  const dns = dnsMatch && isDnsPreset(dnsMatch[1]) ? dnsMatch[1] : 'cloudflare'
  const killSwitch = /\bkillSwitch=1\b/.test(text)
  const allowLan = killSwitch && /\ballowLan=1\b/.test(text)
  return { dns, killSwitch, allowLan }
}

function parseStartedUptime(started: string): number | null {
  // `ps -o uid=,lstart=` prints e.g. `    0 Tue Dec  2 14:20:00 2026`.
  const dateText = started.trim().replace(/^\d+\s+/, '')
  const epoch = Date.parse(dateText)
  if (!Number.isFinite(epoch))
    return null
  return Math.max(0, Math.floor((Date.now() - epoch) / 1000))
}

export async function readManagedConnection(tunnels?: TunnelInterface[]): Promise<ManagedConnection | null> {
  const [pidText, started, coordinatorUrl, mode, metaLine] = readRootFile(SESSION, 1024).trimEnd().split('\n')
  const pid = Number(pidText)
  if (!/^\d{1,10}$/.test(pidText) || pid <= 1)
    return null
  if (!started?.trimStart().startsWith('0 ') || (mode !== 'mesh' && mode !== 'exit'))
    return null
  const live = await exec(`${PS} ${pid}`, { timeout: 3000 })
  if (!live.ok || live.stdout !== started.trim())
    return null

  const [, device, address] = readRootFile(READY, 200).match(INTERFACE_LINE) || []
  const tunnel = address && device ? (tunnels ?? await readTunnels()).find(t => t.name === device && t.address === address) || null : null
  const meta = parseSessionMeta(metaLine, mode)
  return {
    pid,
    coordinatorUrl,
    mode,
    tunnel,
    uptimeSeconds: parseStartedUptime(started),
    ...meta,
  }
}

/**
 * Tail of the root-owned tunnel log for Diagnostics, with sensitive env/key
 * fragments redacted.
 */
export function readTunnelLog(maxLines = 30): string[] {
  const raw = readRootFile(LOG, 16 * 1024)
  if (!raw)
    return []
  return raw
    .split('\n')
    .map(line => line.trimEnd())
    .filter(Boolean)
    .slice(-maxLines)
    .map(line => line.replace(/(LOCALTUNNELS_AUTH_KEY|auth[-_ ]?key)[=:\s]+\S+/gi, '$1=[redacted]'))
}

/**
 * Generate this machine's X25519 keypair as the current user (no root needed),
 * so the user can copy and authorize their public key on a coordinator before
 * connecting for the first time.
 */
export async function generateIdentity(): Promise<{ success: boolean, identity?: VpnIdentity, error?: string }> {
  if (!isMacOS)
    return { success: false, error: 'VPN identity generation is available on macOS.' }
  const existing = readIdentity()
  if (existing)
    return { success: true, identity: existing }
  const core = await readCore()
  if (!core.available || !core.cliPath)
    return { success: false, error: core.detail || 'Install the VPN core first.' }

  const out = await exec(`${shellEscape(core.cliPath)} vpn:keygen`, { cwd: os.tmpdir(), timeout: 10_000 })
  const identity = readIdentity()
  if (!out.ok || !identity) {
    const detail = (out.stderr || out.stdout || '').split('\n').filter(Boolean).slice(-1)[0]
    return { success: false, error: detail || 'Could not generate a VPN identity.' }
  }
  return { success: true, identity }
}

export function hasPendingVpnRestore(): boolean {
  try {
    const file = fs.lstatSync(RESTORE)
    return file.uid === 0 && file.isFile()
  }
  catch {
    return false
  }
}

export function readManagedIdentity(): VpnIdentity | null {
  const publicKey = readRootFile(PUBLIC, 100).trim()
  return PUBLIC_KEY.test(publicKey) ? { publicKey, publicKeyPath: PUBLIC } : null
}

let operation: 'connect' | 'disconnect' | 'install' | null = null

export function vpnOperation(): typeof operation {
  return operation
}

export async function runVpnOperation(kind: NonNullable<typeof operation>, run: () => Promise<ControlResult>): Promise<ControlResult> {
  if (!isMacOS)
    return { success: false, error: 'VPN control is available on macOS.' }
  if (operation)
    return { success: false, error: 'Another VPN operation is already in progress.' }

  operation = kind
  try {
    return await run()
  }
  finally {
    operation = null
  }
}

export async function connect(input: unknown): Promise<ControlResult> {
  const checked = validateConnectRequest(input)
  if (!checked.ok)
    return { success: false, error: checked.error }

  return runVpnOperation('connect', async () => {
    if (await readManagedConnection())
      return { success: false, error: 'Disconnect the current VPN session before connecting again.' }

    const core = await readCore()
    if (!core.healthy || !core.cliPath)
      return { success: false, error: core.detail || 'The VPN core is unavailable.' }

    if (!vpnReleaseAsset())
      return { success: false, error: 'No VPN core is available for this Mac.' }

    const previousLog = readRootFile(LOG, 64 * 1024)
    const result = await withAuthKeyFile(checked.request.authKey, authKeyFile =>
      authorize(buildConnectCommand(installedVpnArchive(), checked.request, { authKeyFile })))
    // The panel offers a repair once the cached health check runs again.
    if (result.error === CORE_ARCHIVE_MISSING || result.error === CORE_INTEGRITY_FAILED)
      invalidateVpnCache()
    if (!result.success && result.error === 'Cancelled')
      return result
    if ((await readManagedConnection())?.tunnel)
      return { success: true }

    const log = readRootFile(LOG, 64 * 1024)
    const failure = log !== previousLog && log.split('\n').find(line => /vpn up failed:|full tunnel failed|^.*(?:Permission denied|No such file or directory)$/i.test(line))
    if (failure) {
      const key = checked.request.authKey
      return { success: false, error: (key ? failure.replaceAll(key, '[redacted]') : failure).trim().slice(0, 240) }
    }

    const error = log !== previousLog
      ? checked.request.useExit
        ? 'The exit node did not become ready. Check that a trusted exit is online and reachable.'
        : 'The VPN interface did not come up. Check the coordinator address and auth key.'
      : result.error
    return { success: false, error: error || 'The VPN interface did not come up.' }
  })
}

export async function disconnect(): Promise<ControlResult> {
  return runVpnOperation('disconnect', async () => {
    const session = await readManagedConnection()
    if (!session && !hasPendingVpnRestore())
      return { success: true }

    if (!vpnReleaseAsset())
      return { success: false, error: 'No VPN core is available for this Mac.' }

    // Always supply the archive so `restoreNetwork` can undo any lingering
    // routes, DNS, or kill-switch rules regardless of how the session ended.
    const result = await authorize(buildDisconnectCommand(session?.pid ?? null, installedVpnArchive()))
    if (!result.success)
      return result
    return await readManagedConnection()
      ? { success: false, error: 'The VPN is still shutting down. Try again in a moment.' }
      : { success: true }
  })
}

export function formatOsaError(message: string): ControlResult {
  if (/user cancel[el]*d|-128\b/i.test(message))
    return { success: false, error: 'Cancelled' }
  for (const detail of [
    CORE_ARCHIVE_MISSING,
    CORE_INTEGRITY_FAILED,
    CORE_UNPACK_FAILED,
    AUTH_KEY_UNREADABLE,
    'The VPN process could not be stopped.',
    'The VPN session changed. Refresh its status and try again.',
    'The previous VPN network settings could not be restored.',
  ]) {
    if (message.includes(detail))
      return { success: false, error: detail }
  }
  if (/authorization/i.test(message))
    return { success: false, error: 'Authorization failed' }
  return { success: false, error: 'macOS could not complete the VPN operation.' }
}
