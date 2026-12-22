/**
 * Read-only view of the localtunnels VPN on this Mac.
 *
 * Everything here observes and nothing acts: no interface is created, no key
 * is generated, nothing is asked for a password. That is the whole point of
 * this first pass — the panel can tell you what is true right now without the
 * privileged helper that bringing a tunnel *up* will need.
 *
 * Two consequences worth knowing when reading the output:
 *
 *  - Identity is **read, never created**. `lt vpn:keygen` would mint a keypair
 *    on first use, which is the right behaviour for a command someone typed
 *    and the wrong behaviour for a screen they happened to open. A machine
 *    with no identity reports none.
 *  - A tunnel interface cannot be attributed to this app. The kernel does not
 *    record which process asked for a `utun`, and macOS hands them out to
 *    iCloud Private Relay and every other VPN as well. So an interface is
 *    reported as *falling in a range localtunnels assigns*, which is a strong
 *    hint and not proof.
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'
import { exec, isMacOS, shellEscape, TtlCache } from '@system-cleaner/core'
import { installedVpnCli, isOlderVersion, listInstalledVpnClis, VPN_CORE_RELEASE, vpnArchiveIntact } from './install'

/** The CLI, if one could be found and made to answer. */
export interface VpnCore {
  available: boolean
  /** Path of the CLI that answered. */
  cliPath: string | null
  /** Version it reported. */
  version: string | null
  /** Whether the CLI predates the VPN reconnect and routing fixes. */
  updateRequired?: boolean
  /**
   * True when the CLI is supported, its native VPN self-test passes, and the
   * release archive that connecting verifies as root is intact.
   * Null when no CLI is available.
   */
  healthy: boolean | null
  /** Why the core is unavailable, when it is. */
  detail: string | null
}

export interface VpnIdentity {
  /** base64 X25519 public key — shareable, and what peers authorize. */
  publicKey: string
  publicKeyPath: string
}

export interface TunnelInterface {
  name: string
  address: string
  /** Point-to-point remote, which macOS utun interfaces carry. */
  peer: string | null
  mtu: number | null
  /**
   * The address falls in a range localtunnels assigns. A hint, not proof —
   * see the note at the top of this file.
   */
  localtunnelsRange: boolean
}

export interface VpnStatus {
  core: VpnCore
  identity: VpnIdentity | null
  tunnels: TunnelInterface[]
  /** At least one interface is up in a range localtunnels assigns. */
  connected: boolean
  /** Whether this platform can host a localtunnels tunnel at all. */
  supported: boolean
}

/**
 * Ranges localtunnels hands out, used to guess which `utun` is a localtunnels
 * tunnel rather than someone else's.
 *
 * `100.64.0.0/10` is the carrier-grade NAT block from RFC 6598, which the
 * coordinator allocates from (its default `100.100.0.0/16` sits inside it) —
 * the same choice Tailscale made, and for the same reason: it is routable
 * space nobody uses on a LAN. `10.8.0.0/24` is what the VPN deploy configures.
 */
const TUNNEL_RANGES: { cidr: string, base: number, mask: number }[] = [
  '100.64.0.0/10',
  '10.8.0.0/24',
].map((cidr) => {
  const [addr, prefix] = cidr.split('/')
  const bits = Number.parseInt(prefix)
  const mask = bits === 0 ? 0 : (0xFFFFFFFF << (32 - bits)) >>> 0
  return { cidr, base: (ipToInt(addr) & mask) >>> 0, mask }
})

/**
 * Finding and interrogating the CLI costs a process spawn and, for the
 * selftest, about a second of crypto. Neither answer changes while the app is
 * open unless someone installs or removes it.
 */
const coreCache = new TtlCache<VpnCore>(60_000)

/** `~/.localtunnels/vpn`, honouring the same override the CLI reads. */
export function vpnDir(): string {
  return path.resolve(process.env.LOCALTUNNELS_HOME || path.join(os.homedir(), '.localtunnels'), 'vpn')
}

/**
 * This machine's VPN identity, or null when it has none.
 *
 * Only the public half is read. The private key sits next to it at 0600 and
 * this app has no reason to open it.
 */
export function readIdentity(): VpnIdentity | null {
  const publicKeyPath = path.join(vpnDir(), 'publickey')
  try {
    const publicKey = fs.readFileSync(publicKeyPath, 'utf8').trim()
    return publicKey ? { publicKey, publicKeyPath } : null
  }
  catch {
    return null
  }
}

/**
 * Locate the localtunnels CLI.
 *
 * Honor the developer override, then check the in-app installation and common
 * CLI directories. Finder-launched apps do not inherit a shell's PATH.
 */
function findCli(): string | null {
  const explicit = process.env.LOCALTUNNELS_BIN
  const directories = [
    ...(process.env.PATH || '').split(path.delimiter).filter(p => path.isAbsolute(p)),
    path.join(os.homedir(), '.local', 'bin'),
    path.join(os.homedir(), '.bun', 'bin'),
    path.join(os.homedir(), '.local', 'share', 'pantry', 'global', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ]
  const names = ['localtunnels', 'localtunnel', 'lt']
  const installed = listInstalledVpnClis()
  const candidates = explicit ? [path.resolve(explicit)] : [
    installedVpnCli(),
    ...installed,
    ...directories.flatMap(dir => names.map(name => path.join(dir, name))),
  ]
  for (const candidate of new Set(candidates)) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK)
      if (fs.statSync(candidate).isFile())
        return candidate
    }
    catch {
      // Keep looking in the next install location.
    }
  }
  return null
}

/**
 * Find the CLI and ask it whether its native core is healthy.
 *
 * Asynchronous, and that is the entire point of it.
 *
 * This used to be a chain of `execSyncResult` calls, which block the thread
 * they run on — and the thread they run on is the one serving the whole UI.
 * The probes are not quick, either: `vpn:selftest` carries a 20 second
 * timeout, `--version` five, the PATH lookup two, and `ifconfig` five, so a
 * single cache miss could stop the agent answering anything at all for half a
 * minute. Measured against a selftest that took two seconds, a 100ms timer
 * ticked **zero** times during the call where it should have ticked twenty-five.
 */
let coreProbe: Promise<VpnCore> | null = null

export async function readCore(): Promise<VpnCore> {
  const cached = coreCache.get('core')
  if (cached)
    return cached
  if (coreProbe)
    return coreProbe

  const probe = probeCore()
  coreProbe = probe
  try {
    const core = await probe
    if (coreProbe === probe)
      coreCache.set('core', core)
    return core
  }
  finally {
    if (coreProbe === probe)
      coreProbe = null
  }
}

async function probeCore(): Promise<VpnCore> {
  const cliPath = findCli()
  if (!cliPath) {
    return {
      available: false,
      cliPath: null,
      version: null,
      healthy: null,
      detail: 'Install the VPN core to connect to a coordinator.',
    }
  }

  // Probed from a neutral directory. The CLI is a compiled Bun binary, and Bun
  // reads `bunfig.toml` from the working directory — so probing it from inside
  // this project made it inherit *this* app's preload and fail with
  // `preload not found "@stacksjs/env/plugin.js"`. The health of someone
  // else's binary must not depend on where this app happens to be running.
  const at = { cwd: os.tmpdir() }
  // Both at once: they are independent questions for the same binary, and
  // serialising them doubled the wait for no reason now that waiting no longer
  // blocks anyone else.
  const [version, selftest, archiveIntact] = await Promise.all([
    exec(`${shellEscape(cliPath)} --version`, { ...at, timeout: 5000 }),
    // `vpn:selftest` needs no root: it runs entirely in-process.
    exec(`${shellEscape(cliPath)} vpn:selftest`, { ...at, timeout: 20_000 }),
    vpnArchiveIntact(),
  ])
  const versionLabel = version.ok ? version.stdout.split('\n')[0].trim() || null : null
  const updateRequired = !process.env.LOCALTUNNELS_BIN && Boolean(
    versionLabel ? isOlderVersion(versionLabel, VPN_CORE_RELEASE) : cliPath !== installedVpnCli(),
  )
  const selftestPassed = selftest.ok && /VPN core is healthy/i.test(selftest.stdout)
  const healthy = !updateRequired && selftestPassed && archiveIntact

  return {
    available: true,
    cliPath,
    version: versionLabel,
    updateRequired,
    healthy,
    detail: updateRequired
      ? `Update the VPN core to ${VPN_CORE_RELEASE} for faster reconnects and reliable exit-node routing.`
      : selftestPassed
        ? archiveIntact
          ? null
          : 'Repair the VPN core. Connecting needs its original, verified download, which is missing or was changed.'
        : (selftest.stderr || selftest.stdout || '').split('\n').filter(Boolean).slice(-1)[0]
          || 'vpn:selftest did not report a healthy core.',
  }
}

/**
 * Tunnel-shaped interfaces currently up, newest-looking first.
 *
 * Read from `ifconfig`, which needs no privileges. Only point-to-point `utun`
 * and `tun` devices with an IPv4 address are considered; everything else on
 * the machine is somebody else's business.
 */
export async function readTunnels(): Promise<TunnelInterface[]> {
  if (!isMacOS) {
    // `ip -o addr` on Linux; not reachable from the desktop bundle today, so
    // left unimplemented rather than guessed at.
    return []
  }
  const out = await exec('ifconfig -a', { timeout: 5000 })
  return out.ok ? parseIfconfig(out.stdout) : []
}

/**
 * Pull tunnel interfaces out of `ifconfig -a` output.
 *
 * Split from the command so the parsing is testable against fixed output:
 * a developer Mac has a row of `utun` devices belonging to iCloud Private
 * Relay and whatever VPN is installed, none of which carry an IPv4 address,
 * so running this live proves very little.
 *
 * Only IPv4 is considered. A localtunnels tunnel in coordinator mode is
 * assigned a v4 address, and the link-local `inet6 fe80::` every utun carries
 * says nothing about whether the interface is in use.
 */
export function parseIfconfig(output: string): TunnelInterface[] {
  const tunnels: TunnelInterface[] = []
  let name: string | null = null
  let mtu: number | null = null

  for (const line of output.split('\n')) {
    const header = line.match(/^([a-z0-9]+):\s.*?mtu\s+(\d+)/i)
    if (header) {
      name = header[1]
      mtu = Number.parseInt(header[2])
      continue
    }
    if (!name || !/^(?:utun|tun)\d+$/.test(name))
      continue
    // `inet 100.100.0.2 --> 100.100.0.1 netmask 0xffff0000`
    const inet = line.match(/^\s*inet\s+(\d+\.\d+\.\d+\.\d+)(?:\s+-->\s+(\d+\.\d+\.\d+\.\d+))?/)
    if (!inet)
      continue
    tunnels.push({
      name,
      address: inet[1],
      peer: inet[2] ?? null,
      mtu,
      localtunnelsRange: inTunnelRange(inet[1]),
    })
  }

  // Ours first, so a panel showing one line shows the relevant one.
  return tunnels.sort((a, b) => Number(b.localtunnelsRange) - Number(a.localtunnelsRange))
}

/** The whole read-only picture. */
export async function readVpnStatus(): Promise<VpnStatus> {
  // The CLI probe and the interface list do not depend on each other.
  const [core, tunnels] = await Promise.all([readCore(), readTunnels()])
  return {
    core,
    identity: readIdentity(),
    tunnels,
    connected: tunnels.some(t => t.localtunnelsRange),
    supported: isMacOS,
  }
}

/** Drop the cached CLI probe, for an explicit refresh. */
export function invalidateVpnCache(): void {
  coreProbe = null
  coreCache.clear()
}

function inTunnelRange(address: string): boolean {
  const value = ipToInt(address)
  return TUNNEL_RANGES.some(r => ((value & r.mask) >>> 0) === r.base)
}

function ipToInt(ip: string): number {
  const o = ip.split('.').map(Number)
  if (o.length !== 4 || o.some(n => Number.isNaN(n) || n < 0 || n > 255))
    return -1
  return (((o[0] << 24) | (o[1] << 16) | (o[2] << 8) | o[3]) >>> 0)
}
