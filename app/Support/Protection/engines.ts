/**
 * Local security-engine integrations for SystemCleaner's Protection section.
 *
 * Bridges two standalone Zig engines when present on the machine:
 *   - `zig-anti-virus` (`zav` / `zavd`): low-memory signature scanner and fast
 *     macOS host-hardening audit (`zav host --json`, `zav scan --json`).
 *   - `zig-waf` (`zig-waf` / `zig-wafd`): ModSecurity/Coraza-compatible SecLang
 *     rule validator and request tester (`zig-waf validate`, `zig-waf test`).
 *
 * Also reads macOS Application Firewall and Gatekeeper state directly so the
 * Protection screen always provides useful live telemetry even on machines
 * where neither CLI has been installed yet.
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'
import { execFile, HOME, isMacOS, isWindows, TtlCache } from '@system-cleaner/core'

export interface AntivirusEngineStatus {
  available: boolean
  cliPath: string | null
  version: string | null
  daemonRunning: boolean
  dbPath: string | null
  dbName: string | null
  databases: string[]
}

export interface WafEngineStatus {
  available: boolean
  cliPath: string | null
  version: string | null
  daemonRunning: boolean
  configPaths: string[]
  defaultConfigPath: string | null
}

export interface MacFirewallStatus {
  supported: boolean
  firewallEnabled: boolean | null
  stealthMode: boolean | null
  gatekeeperEnabled: boolean | null
  summary: string
}

export interface CompanionAppInfo {
  id: 'guardian' | 'vpn'
  name: string
  installed: boolean
  appPath: string | null
  url: string
  repoUrl: string
}

export interface HostAuditFinding {
  check: string
  severity: string
  category: string
  title: string
  description: string
  remediation: string
}

export interface HostAuditReport {
  score: number
  label: string
  highest: string
  findings: HostAuditFinding[]
  checkedAt: string
  engineVersion: string | null
  durationMs: number
}

export interface MalwareScanFinding {
  path: string
  status: string
  detail: string | null
}

export interface MalwareScanReport {
  targetPath: string
  dbPath: string
  scanned: number
  clean: number
  infected: number
  errors: number
  findings: MalwareScanFinding[]
  durationMs: number
  /** The scan ended before it had looked at everything, so a clean result is not an all-clear. */
  truncated: boolean
}

export interface WafCheckReport {
  valid: boolean
  ruleCount: number | null
  decision: 'ALLOWED' | 'BLOCKED' | 'LOGGED' | 'ERROR' | null
  validateOutput: string
  testOutput: string
  configPath: string | null
  method: string | null
  uri: string | null
  durationMs: number
}

export interface ProtectionEnginesStatus {
  antivirus: AntivirusEngineStatus
  waf: WafEngineStatus
  macFirewall: MacFirewallStatus
  hostAudit: HostAuditReport | null
  companionApps: {
    guardian: CompanionAppInfo
    vpn: CompanionAppInfo
  }
}

const GUARDIAN_URL = 'https://github.com/stacksjs/guardian'
const VPN_APP_URL = 'https://vpn.localtunnel.dev'
const VPN_REPO_URL = 'https://github.com/stacksjs/vpn'

const statusCache = new TtlCache<ProtectionEnginesStatus>(30_000)
let lastHostAudit: HostAuditReport | null = null

const ALLOWED_HTTP_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'])

function isExecutableFile(candidate: string): boolean {
  try {
    fs.accessSync(candidate, fs.constants.X_OK)
    return fs.statSync(candidate).isFile()
  }
  catch {
    return false
  }
}

function searchDirectories(): string[] {
  return [
    ...(process.env.PATH || '').split(path.delimiter).filter(p => path.isAbsolute(p)),
    path.join(HOME, '.local', 'bin'),
    path.join(HOME, '.bun', 'bin'),
    path.join(HOME, '.local', 'share', 'pantry', 'global', 'bin'),
    path.join(HOME, 'Library', 'Application Support', 'Guardian', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ]
}

export function findEngineBinary(kind: 'zav' | 'zig-waf'): string | null {
  const envKey = kind === 'zav' ? 'ZAV_BIN' : 'ZIG_WAF_BIN'
  const explicit = process.env[envKey]
  if (explicit) {
    const resolved = path.resolve(explicit)
    return isExecutableFile(resolved) ? resolved : null
  }

  const repoDir = kind === 'zav' ? 'zig-anti-virus' : 'zig-waf'
  const candidates = [
    ...searchDirectories().map(dir => path.join(dir, kind)),
    path.join(HOME, 'Code', 'Libraries', repoDir, 'zig-out', 'bin', kind),
    path.join(HOME, 'Code', 'Apps', 'guardian', 'pantry', '.bin', kind),
  ]

  for (const candidate of new Set(candidates)) {
    if (isExecutableFile(candidate))
      return candidate
  }
  return null
}

export function findSignatureDatabases(): string[] {
  const found: string[] = []
  const explicit = process.env.ZAV_DB
  if (explicit && fs.existsSync(explicit))
    found.push(path.resolve(explicit))

  const searchDirs = [
    path.join(HOME, 'Library', 'Application Support', 'Guardian'),
    path.join(HOME, 'Library', 'Application Support', 'Guardian', 'db'),
    path.join(HOME, '.local', 'share', 'zav'),
    '/var/lib/zav',
    path.join(HOME, 'Code', 'Libraries', 'zig-anti-virus', 'zig-out', 'bench-data'),
    path.join(HOME, 'Code', 'Libraries', 'zig-anti-virus', 'rules'),
  ]

  for (const dir of searchDirs) {
    let entries: string[]
    try { entries = fs.readdirSync(dir) }
    catch { continue }
    for (const name of entries) {
      if (!name.endsWith('.zavdb')) continue
      const full = path.join(dir, name)
      try {
        if (fs.statSync(full).isFile())
          found.push(full)
      }
      catch { /* skip */ }
    }
  }

  return [...new Set(found)]
}

export function findWafConfigs(): string[] {
  const found: string[] = []
  const explicit = process.env.ZIG_WAF_CONF
  if (explicit && fs.existsSync(explicit))
    found.push(path.resolve(explicit))

  const searchDirs = [
    path.join(HOME, '.config', 'zig-waf'),
    path.join(HOME, 'Library', 'Application Support', 'Guardian', 'waf'),
    '/etc/zig-waf',
    path.join(HOME, 'Code', 'Libraries', 'zig-waf', 'benchmarks', 'lab'),
  ]

  for (const dir of searchDirs) {
    let entries: string[]
    try { entries = fs.readdirSync(dir) }
    catch { continue }
    for (const name of entries) {
      if (!name.endsWith('.conf')) continue
      const full = path.join(dir, name)
      try {
        if (fs.statSync(full).isFile())
          found.push(full)
      }
      catch { /* skip */ }
    }
  }

  return [...new Set(found)]
}

export function findCompanionApp(app: 'guardian' | 'vpn'): CompanionAppInfo {
  const name = app === 'guardian' ? 'Guardian' : 'VPN'
  const candidates = [
    `/Applications/${name}.app`,
    path.join(HOME, 'Applications', `${name}.app`),
  ]
  const appPath = candidates.find((p) => {
    try { return fs.statSync(p).isDirectory() }
    catch { return false }
  }) ?? null

  return {
    id: app,
    name,
    installed: Boolean(appPath),
    appPath,
    url: app === 'guardian' ? GUARDIAN_URL : VPN_APP_URL,
    repoUrl: app === 'guardian' ? GUARDIAN_URL : VPN_REPO_URL,
  }
}

async function isDaemonRunning(name: 'zavd' | 'zig-wafd'): Promise<boolean> {
  if (!isMacOS && process.platform !== 'linux') return false
  const res = await execFile(['/usr/bin/pgrep', '-x', name], { timeout: 1500 })
  return res.ok && res.stdout.trim().length > 0
}

async function readZavVersion(cliPath: string): Promise<string | null> {
  const res = await execFile([cliPath, '--help'], { timeout: 3000 })
  const text = `${res.stdout}\n${res.stderr}`
  const match = text.match(/\bzav\s+(v?\d+\.\d+\.\d+[^\s]*)/i)
  return match ? match[1] : null
}

async function readWafVersion(cliPath: string): Promise<string | null> {
  const res = await execFile([cliPath, 'version'], { timeout: 3000 })
  if (!res.ok) return null
  const first = res.stdout.trim().split('\n')[0]?.trim() || ''
  return first || null
}

export async function readMacFirewallSummary(): Promise<MacFirewallStatus> {
  if (!isMacOS) {
    return {
      supported: false,
      firewallEnabled: null,
      stealthMode: null,
      gatekeeperEnabled: null,
      summary: 'System firewall status is available on macOS.',
    }
  }

  const fwBin = '/usr/libexec/ApplicationFirewall/socketfilterfw'
  const [fwState, stealth, gk] = await Promise.all([
    execFile([fwBin, '--getglobalstate'], { timeout: 2500 }),
    execFile([fwBin, '--getstealthmode'], { timeout: 2500 }),
    execFile(['/usr/sbin/spctl', '--status'], { timeout: 2500 }),
  ])

  const fwOut = `${fwState.stdout} ${fwState.stderr}`.toLowerCase()
  const firewallEnabled = fwState.ok
    ? fwOut.includes('enabled') || fwOut.includes('state = 1') || fwOut.includes('state = 2')
    : null

  const stealthOut = `${stealth.stdout} ${stealth.stderr}`.toLowerCase()
  const stealthMode = stealth.ok
    ? stealthOut.includes('enabled') || stealthOut.includes('on')
    : null

  const gkOut = `${gk.stdout} ${gk.stderr}`.toLowerCase()
  const gatekeeperEnabled = gkOut.includes('assessments enabled')
    ? true
    : gkOut.includes('assessments disabled')
      ? false
      : null

  const parts: string[] = []
  if (firewallEnabled !== null)
    parts.push(`Firewall ${firewallEnabled ? 'On' : 'Off'}`)
  if (stealthMode !== null)
    parts.push(`Stealth ${stealthMode ? 'On' : 'Off'}`)
  if (gatekeeperEnabled !== null)
    parts.push(`Gatekeeper ${gatekeeperEnabled ? 'On' : 'Off'}`)

  return {
    supported: true,
    firewallEnabled,
    stealthMode,
    gatekeeperEnabled,
    summary: parts.length > 0 ? parts.join(' · ') : 'Status unavailable',
  }
}

export async function readProtectionEnginesStatus(forceRefresh = false): Promise<ProtectionEnginesStatus> {
  if (forceRefresh)
    statusCache.clear()
  const cached = statusCache.get('status')
  if (cached)
    return { ...cached, hostAudit: lastHostAudit }

  const zavPath = findEngineBinary('zav')
  const wafPath = findEngineBinary('zig-waf')
  const databases = findSignatureDatabases()
  const configPaths = findWafConfigs()

  const [zavVersion, wafVersion, zavdRunning, wafdRunning, macFirewall] = await Promise.all([
    zavPath ? readZavVersion(zavPath) : Promise.resolve(null),
    wafPath ? readWafVersion(wafPath) : Promise.resolve(null),
    isDaemonRunning('zavd'),
    isDaemonRunning('zig-wafd'),
    readMacFirewallSummary(),
  ])

  const status: ProtectionEnginesStatus = {
    antivirus: {
      available: Boolean(zavPath),
      cliPath: zavPath,
      version: zavVersion,
      daemonRunning: zavdRunning,
      dbPath: databases[0] ?? null,
      dbName: databases[0] ? path.basename(databases[0]) : null,
      databases,
    },
    waf: {
      available: Boolean(wafPath),
      cliPath: wafPath,
      version: wafVersion,
      daemonRunning: wafdRunning,
      configPaths,
      defaultConfigPath: configPaths[0] ?? null,
    },
    macFirewall,
    hostAudit: lastHostAudit,
    companionApps: {
      guardian: findCompanionApp('guardian'),
      vpn: findCompanionApp('vpn'),
    },
  }

  statusCache.set('status', status)
  return status
}

/**
 * Parse JSON output from `zav host --json`. Exported for unit tests.
 */
export function parseHostAuditJson(stdout: string, version: string | null, durationMs: number): HostAuditReport | null {
  const start = stdout.indexOf('{')
  const end = stdout.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    const raw = JSON.parse(stdout.slice(start, end + 1)) as Record<string, unknown>
    // No score is no answer. It must never read as a perfect one.
    if (typeof raw.score !== 'number' || !Number.isFinite(raw.score)) return null
    const rawFindings = Array.isArray(raw.findings) ? raw.findings : []
    const findings: HostAuditFinding[] = rawFindings
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
      .map(item => ({
        check: String(item.check ?? ''),
        severity: String(item.severity ?? 'info'),
        category: String(item.category ?? 'host'),
        title: String(item.title ?? ''),
        description: String(item.description ?? ''),
        remediation: String(item.remediation ?? ''),
      }))
    return {
      score: raw.score,
      label: typeof raw.label === 'string' ? raw.label : 'unknown',
      highest: typeof raw.highest === 'string' ? raw.highest : 'none',
      findings,
      checkedAt: new Date().toISOString(),
      engineVersion: version,
      durationMs,
    }
  }
  catch {
    return null
  }
}

export async function runHostSecurityAudit(): Promise<{ ok: true, report: HostAuditReport } | { ok: false, error: string }> {
  const cliPath = findEngineBinary('zav')
  if (!cliPath)
    return { ok: false, error: 'Anti-Virus engine is not installed on this Mac.' }

  const t0 = Date.now()
  const [version, res] = await Promise.all([
    readZavVersion(cliPath),
    execFile([cliPath, 'host', '--json'], { timeout: 20_000 }),
  ])
  const durationMs = Date.now() - t0
  // `zav host` exits non-zero (e.g. 12) when findings are present, so inspect stdout regardless of exit code.
  const report = parseHostAuditJson(res.stdout, version, durationMs)
  if (!report)
    return { ok: false, error: res.stderr.trim() || 'Could not read Mac security audit results.' }

  lastHostAudit = report
  return { ok: true, report }
}

function expandHome(candidate: string): string {
  if (candidate === '~') return HOME
  if (candidate.startsWith('~/')) return path.join(HOME, candidate.slice(2))
  return candidate
}

function isAllowedScanPath(candidate: string): string | null {
  if (!candidate || candidate.includes('\0')) return null
  const resolved = path.resolve(expandHome(candidate))
  const homePrefix = HOME.endsWith(path.sep) ? HOME : HOME + path.sep
  const appsPrefix = '/Applications/'
  // `/Volumes/<name>`: a borrowed USB stick is what most needs scanning.
  const onVolume = !isWindows && /^\/Volumes\/[^/]+/.test(resolved)
  if (resolved !== HOME && !resolved.startsWith(homePrefix) && resolved !== '/Applications' && !resolved.startsWith(appsPrefix) && !onVolume)
    return null
  try {
    fs.statSync(resolved)
    return resolved
  }
  catch {
    return null
  }
}

/**
 * Parse NDJSON lines emitted by `zav scan --json`. Exported for unit tests.
 */
export function parseZavScanLines(stdout: string, targetPath: string, dbPath: string, durationMs: number): MalwareScanReport {
  let scanned = 0
  let clean = 0
  let infected = 0
  let errors = 0
  const findings: MalwareScanFinding[] = []

  for (const line of stdout.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('{')) continue
    try {
      const rec = JSON.parse(trimmed) as { path?: unknown, status?: unknown, detail?: unknown }
      const filePath = typeof rec.path === 'string' ? rec.path : ''
      const status = typeof rec.status === 'string' ? rec.status.toUpperCase() : 'ERROR'
      const detail = typeof rec.detail === 'string' && rec.detail.length > 0 ? rec.detail : null
      scanned++
      if (status === 'OK' || status === 'CLEAN') {
        clean++
      }
      else if (status === 'INFECTED' || status === 'FOUND') {
        infected++
        findings.push({ path: filePath, status: 'INFECTED', detail })
      }
      else {
        errors++
        if (findings.length < 50)
          findings.push({ path: filePath, status, detail })
      }
    }
    catch {
      // Ignore malformed trailing lines on timeout.
    }
  }

  return {
    targetPath,
    dbPath,
    scanned,
    clean,
    infected,
    errors,
    findings,
    durationMs,
    truncated: false,
  }
}

/** Roughly 400,000 results. Past it the rest is dropped, and the scan counts as partial. */
const MAX_SCAN_OUTPUT = 64 * 1024 * 1024

export async function runMalwareScan(
  requestedPath?: string,
  options: { dbPath?: string, timeoutMs?: number } = {},
): Promise<{ ok: true, report: MalwareScanReport } | { ok: false, error: string }> {
  const cliPath = findEngineBinary('zav')
  if (!cliPath)
    return { ok: false, error: 'Anti-Virus engine is not installed on this Mac.' }

  const rawTarget = (requestedPath || path.join(HOME, 'Downloads')).trim()
  const targetPath = isAllowedScanPath(rawTarget)
  if (!targetPath)
    return { ok: false, error: 'Choose an existing folder or file inside your home folder, /Applications or an external drive.' }

  const dbs = findSignatureDatabases()
  const dbPath = options.dbPath && dbs.includes(path.resolve(options.dbPath))
    ? path.resolve(options.dbPath)
    : dbs[0]
  if (!dbPath)
    return { ok: false, error: 'No signature database was found. Install Guardian or sync definitions to enable malware scans.' }

  const timeoutMs = Math.min(240_000, Math.max(3_000, options.timeoutMs ?? 120_000))
  const t0 = Date.now()
  const res = await execFile(
    [cliPath, 'scan', '--db', dbPath, '--allow-unsigned', '--json', targetPath],
    { timeout: timeoutMs, maxBuffer: MAX_SCAN_OUTPUT },
  )
  const durationMs = Date.now() - t0
  const report = parseZavScanLines(res.stdout, targetPath, dbPath, durationMs)
  // `zav scan` exits 0 when clean and 1 when it found something. Anything else
  // means part of the target was never read, whatever the lines it did print say.
  const finished = res.exitCode === 0 || res.exitCode === 1
  report.truncated = !finished || Buffer.byteLength(res.stdout) >= MAX_SCAN_OUTPUT - 8

  if (report.scanned === 0 && !finished) {
    if (res.timedOut)
      return { ok: false, error: `The scan ran out of time after ${Math.round(timeoutMs / 1000)} seconds, before it finished checking any files. Choose a smaller folder and scan again.` }
    return { ok: false, error: res.stderr.trim() || 'The scan could not read that folder or file. Check that SystemCleaner has access to it.' }
  }

  return { ok: true, report }
}

/**
 * Parse `zig-waf validate` rule count and `zig-waf test` decision. Exported for unit tests.
 */
export function parseWafOutputs(validateOut: string, validateOk: boolean, testOut: string): {
  valid: boolean
  ruleCount: number | null
  decision: WafCheckReport['decision']
} {
  const ruleMatch = validateOut.match(/\((\d+)\s+rule\(s\)\)/i)
  const ruleCount = ruleMatch ? Number.parseInt(ruleMatch[1], 10) : null
  const upper = testOut.trim().toUpperCase()
  let decision: WafCheckReport['decision'] = null
  if (upper) {
    if (upper.includes('BLOCKED') || upper.includes('DENY') || upper.includes('DROP'))
      decision = 'BLOCKED'
    else if (upper.includes('ALLOWED') || upper.includes('PASS'))
      decision = 'ALLOWED'
    else if (upper.includes('LOG'))
      decision = 'LOGGED'
    else
      decision = 'ERROR'
  }
  return { valid: validateOk, ruleCount, decision }
}

export async function runWafCheck(options: {
  configPath?: string
  inlineRules?: string
  method?: string
  uri?: string
  body?: string
} = {}): Promise<{ ok: true, report: WafCheckReport } | { ok: false, error: string }> {
  const cliPath = findEngineBinary('zig-waf')
  if (!cliPath)
    return { ok: false, error: 'Firewall engine is not installed on this Mac.' }

  const method = (options.method || 'GET').trim().toUpperCase()
  if (!ALLOWED_HTTP_METHODS.has(method))
    return { ok: false, error: 'Unsupported HTTP method.' }

  const uri = typeof options.uri === 'string' && options.uri.trim().length > 0
    ? options.uri.trim()
    : null
  if (uri && (uri.includes('\0') || uri.length > 2048 || !uri.startsWith('/')))
    return { ok: false, error: 'Test URI must start with / and be under 2048 characters.' }

  let tempDir: string | null = null
  let confPath: string | null = null

  try {
    if (typeof options.inlineRules === 'string' && options.inlineRules.trim().length > 0) {
      if (options.inlineRules.length > 65_536)
        return { ok: false, error: 'Inline SecLang rules must be under 64 KB.' }
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-waf-'))
      confPath = path.join(tempDir, 'rules.conf')
      fs.writeFileSync(confPath, options.inlineRules, 'utf8')
    }
    else {
      const known = findWafConfigs()
      if (options.configPath) {
        const resolved = path.resolve(options.configPath)
        const allowed = known.includes(resolved) || isAllowedScanPath(resolved) !== null
        if (!allowed || !resolved.endsWith('.conf'))
          return { ok: false, error: 'Choose a valid .conf SecLang file.' }
        confPath = resolved
      }
      else {
        confPath = known[0] ?? null
      }
    }

    if (!confPath)
      return { ok: false, error: 'No firewall .conf rule file found. Switch to Inline Rules to validate and test custom rules.' }

    const t0 = Date.now()
    const valRes = await execFile([cliPath, 'validate', confPath], { timeout: 8_000 })
    const validateOutput = `${valRes.stdout}${valRes.stderr ? `\n${valRes.stderr}` : ''}`.trim()

    let testOutput = ''
    if (valRes.ok && uri) {
      const testArgs = [cliPath, 'test', confPath, method, uri]
      if (typeof options.body === 'string' && options.body.length > 0)
        testArgs.push(options.body.slice(0, 8192))
      const testRes = await execFile(testArgs, { timeout: 8_000 })
      testOutput = `${testRes.stdout}${testRes.stderr ? `\n${testRes.stderr}` : ''}`.trim()
    }
    const durationMs = Date.now() - t0
    const parsed = parseWafOutputs(validateOutput, valRes.ok, testOutput)

    return {
      ok: true,
      report: {
        valid: parsed.valid,
        ruleCount: parsed.ruleCount,
        decision: parsed.decision,
        validateOutput,
        testOutput,
        configPath: tempDir ? null : confPath,
        method: uri ? method : null,
        uri,
        durationMs,
      },
    }
  }
  finally {
    if (tempDir) {
      try { fs.rmSync(tempDir, { recursive: true, force: true }) }
      catch { /* best-effort cleanup */ }
    }
  }
}

export async function openCompanionApp(app: 'guardian' | 'vpn'): Promise<{ ok: boolean, opened: 'app' | 'url', target: string }> {
  const info = findCompanionApp(app)
  if (isMacOS && info.installed && info.appPath) {
    const res = await execFile(['/usr/bin/open', '-a', info.appPath], { timeout: 5000 })
    return { ok: res.ok, opened: 'app', target: info.appPath }
  }
  if (isMacOS) {
    const res = await execFile(['/usr/bin/open', info.url], { timeout: 5000 })
    return { ok: res.ok, opened: 'url', target: info.url }
  }
  return { ok: false, opened: 'url', target: info.url }
}
