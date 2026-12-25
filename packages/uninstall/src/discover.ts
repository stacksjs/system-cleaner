import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { applicationBundles, HOME, appleScriptEscape, pathExists, safeReadDir, parsePlist, execFile, isMacOS, isWindows, shellEscape } from '@system-cleaner/core'
import { readBundleInfoAsync } from './bundle'
import { discoverWindowsPrograms, toAppInfo } from './apps-windows'
import { discoverWindowsStartup, removeWindowsStartupItem, removeWindowsStartupItems, toggleWindowsStartupItem } from './startup-windows'
import type { AppInfo, StartupItem } from './types'

const APP_SEARCH_DIRS = [
  '/Applications',
  '/Applications/Utilities',
  path.join(HOME, 'Applications'),
]

const SYSTEM_APP_PATTERNS = [
  /^com\.apple\./,
  /^com\.google\.keystone/,
]

/**
 * Discover all installed applications
 */
export async function discoverApps(includeSystemApps = false): Promise<AppInfo[]> {
  if (isWindows) {
    // A Windows program is a registry entry, not a directory, and there are no
    // `.app` bundles to walk. `includeSystemApps` has no counterpart either:
    // what Windows considers its own is marked `SystemComponent` and dropped
    // during discovery rather than filtered here.
    const programs = await discoverWindowsPrograms()
    return programs.map(toAppInfo)
  }

  const candidatePaths = applicationBundles(APP_SEARCH_DIRS)

  const apps: AppInfo[] = []
  const BATCH = 16
  for (let i = 0; i < candidatePaths.length; i += BATCH) {
    const batch = candidatePaths.slice(i, i + BATCH)
    const infos = await Promise.all(batch.map(appPath => getAppInfo(appPath)))
    for (const info of infos) {
      if (!info)
        continue
      if (!includeSystemApps && info.isSystemApp)
        continue
      apps.push(info)
    }
  }

  return apps.sort((a, b) => compareNames(a.name, b.name))
}

/**
 * Get detailed info about a specific app
 */
/**
 * A bundle's creation time, or null when it cannot be when the app arrived.
 *
 * Apps unpacked from a zip keep the archive's DOS timestamp, and an entry
 * with none set unpacks at the DOS epoch: 1980-01-01, which a western
 * timezone shows as December 31, 1979. No Mac app was installed before the
 * Mac existed, so anything earlier than 1984 is reported as unknown.
 */
export function plausibleInstallDate(birthtime: Date | null | undefined): Date | null {
  if (!birthtime || Number.isNaN(birthtime.getTime()))
    return null
  return birthtime.getUTCFullYear() >= 1984 ? birthtime : null
}

export async function getAppInfo(appPath: string): Promise<AppInfo | null> {
  if (!appPath.toLowerCase().endsWith('.app'))
    return null
  let stat: fs.Stats
  try {
    stat = await fs.promises.stat(appPath)
  }
  catch {
    return null
  }
  if (!stat.isDirectory())
    return null

  const bundle = await readBundleInfoAsync(appPath)
  const name = bundle.name || path.basename(appPath, '.app')
  const bundleId = bundle.bundleId || ''
  const isSystem = SYSTEM_APP_PATTERNS.some(p => p.test(bundleId))
    || appPath.startsWith('/System/')
    || (appPath.startsWith('/Applications/Utilities/') && bundleId.startsWith('com.apple.'))

  // Skip expensive du call during discovery — size calculated on demand
  return {
    name,
    bundleId,
    version: bundle.version || '',
    path: appPath,
    iconPath: bundle.iconPath || '',
    sizeBytes: 0,
    installDate: plausibleInstallDate(stat.birthtime),
    isSystemApp: isSystem,
  }
}

// ── Startup Items ────────────────────────────────────────────

const AGENT_DIRS = [
  { path: path.join(HOME, 'Library/LaunchAgents'), scope: 'user' as const, type: 'agent' as const },
  { path: '/Library/LaunchAgents', scope: 'system' as const, type: 'agent' as const },
  { path: '/Library/LaunchDaemons', scope: 'system' as const, type: 'daemon' as const },
]

/**
 * `icon` is an Iconify Framework7 class, not an emoji. The UI renders this
 * value straight into a `class` attribute, so emoji here shipped literal
 * glyphs into the startup list and broke the app's single-collection,
 * single-tint iconography.
 */
const VENDOR_MAP: Record<string, { vendor: string, category: StartupItem['category'], icon: string }> = {
  'com.apple': { vendor: 'Apple', category: 'system', icon: 'i-f7-logo-apple' },
  'com.microsoft': { vendor: 'Microsoft', category: 'vendor', icon: 'i-f7-logo-windows' },
  google: { vendor: 'Google', category: 'vendor', icon: 'i-f7-logo-google' },
  adobe: { vendor: 'Adobe', category: 'vendor', icon: 'i-f7-paintbrush-fill' },
  spotify: { vendor: 'Spotify', category: 'vendor', icon: 'i-f7-music-note-2' },
  dropbox: { vendor: 'Dropbox', category: 'vendor', icon: 'i-f7-cube-box-fill' },
  docker: { vendor: 'Docker', category: 'dev', icon: 'i-f7-cube-fill' },
  homebrew: { vendor: 'Homebrew', category: 'dev', icon: 'i-f7-wrench-fill' },
  slack: { vendor: 'Slack', category: 'vendor', icon: 'i-f7-number' },
  zoom: { vendor: 'Zoom', category: 'vendor', icon: 'i-f7-videocam-fill' },
  '1password': { vendor: '1Password', category: 'vendor', icon: 'i-f7-lock-fill' },
  raycast: { vendor: 'Raycast', category: 'vendor', icon: 'i-f7-bolt-fill' },
  steam: { vendor: 'Steam', category: 'vendor', icon: 'i-f7-gamecontroller-fill' },
  jetbrains: { vendor: 'JetBrains', category: 'dev', icon: 'i-f7-chevron-left-slash-chevron-right' },
  github: { vendor: 'GitHub', category: 'dev', icon: 'i-f7-logo-github' },
  figma: { vendor: 'Figma', category: 'vendor', icon: 'i-f7-paintbrush-fill' },
  linear: { vendor: 'Linear', category: 'vendor', icon: 'i-f7-list-bullet' },
  notion: { vendor: 'Notion', category: 'vendor', icon: 'i-f7-doc-text-fill' },
}

function categorizeAgent(label: string): { vendor: string, category: StartupItem['category'], icon: string } {
  const lower = label.toLowerCase()
  // Check longer keys first to avoid false positives (e.g., "com.apple" before "apple")
  for (const [key, value] of Object.entries(VENDOR_MAP).sort((a, b) => b[0].length - a[0].length)) {
    if (lower.includes(key))
      return value
  }
  return { vendor: 'Third-party', category: 'other', icon: 'i-f7-gear-alt-fill' }
}

/**
 * Discover all startup items (launch agents and daemons)
 */
/**
 * Everything that starts at login.
 *
 * Asynchronous because Windows keeps half of this in the registry, and reading
 * it means spawning `reg.exe`, and because launchd has to be asked which
 * entries are switched off. A function that blocks the agent on
 * one platform and not the other is the kind of difference that only shows up
 * as a frozen UI on the platform nobody is testing on.
 */
/**
 * Does this entry point at a binary that is no longer there?
 *
 * Only an absolute path can be answered. A relative one is resolved through
 * launchd's `PATH` and a missing `Program` may still run via `BundleProgram`
 * or on demand through `MachServices`, so both return `false` — the field
 * means "known dead", and a maybe has to read as alive or a sweep that
 * trusts it would remove working agents.
 *
 * `pathExists` is `access(F_OK)`, which also fails when a parent directory
 * cannot be traversed. Every launchd target on a Mac lives somewhere
 * world-readable (`/usr/libexec`, `/Library`, `/opt`, `/Applications`), and a
 * run across all 33 agents and daemons on the development machine flagged
 * four — three Homebrew PHP daemons for uninstalled formulae and a Google
 * updater whose bundle was gone — and no Apple entry at all.
 */
export function isTargetMissing(program: string): boolean {
  if (!program || !path.isAbsolute(program))
    return false
  return !pathExists(program)
}

/**
 * What `launchctl print-disabled <domain>` says, by label: true is disabled.
 *
 * Turning an agent off records it here and leaves its plist alone, so the
 * plist's own `Disabled` key goes on saying "enabled". An entry wins over the
 * plist in both directions. Older systems print `true` and `false`, newer ones
 * `disabled` and `enabled`. Other sections list labels too, but with other
 * values, so they do not match.
 */
export function parseDisabledServices(stdout: string): Map<string, boolean> {
  const services = new Map<string, boolean>()
  for (const line of stdout.split('\n')) {
    const entry = /^\s*"(.+)"\s*=>\s*(true|false|disabled|enabled)\s*$/.exec(line)
    if (entry)
      services.set(entry[1], entry[2] === 'true' || entry[2] === 'disabled')
  }
  return services
}

/** Read-only. An empty map when launchd cannot be asked, which leaves the plist's answer standing. */
async function readDisabledServices(domain: string): Promise<Map<string, boolean>> {
  if (!isMacOS)
    return new Map()
  const result = await execFile(['/bin/launchctl', 'print-disabled', domain], { timeout: 3000 })
  return parseDisabledServices(result.ok ? result.stdout : '')
}

export async function discoverStartupItems(readDisabled: (domain: string) => Promise<Map<string, boolean>> = readDisabledServices): Promise<StartupItem[]> {
  if (isWindows)
    return discoverWindowsStartup()

  const items: StartupItem[] = []
  // Agents run in the login session, daemons in the system domain, and each
  // keeps its own list.
  const [agents, daemons] = await Promise.all([
    readDisabled(`gui/${os.userInfo().uid}`),
    readDisabled('system'),
  ])

  for (const dir of AGENT_DIRS) {
    const files = safeReadDir(dir.path).filter(f => f.endsWith('.plist'))
    for (const file of files) {
      const filepath = path.join(dir.path, file)
      const info = parsePlist(filepath)
      const cat = categorizeAgent(info.label)
      items.push({
        id: `startup-${items.length}`,
        name: info.label,
        label: info.label,
        vendor: cat.vendor,
        icon: cat.icon,
        category: cat.category,
        scope: dir.scope,
        type: dir.type,
        runAtLoad: info.runAtLoad,
        keepAlive: info.keepAlive,
        disabled: (dir.type === 'daemon' ? daemons : agents).get(info.label) ?? info.disabled,
        filepath,
        program: info.program,
        targetMissing: isTargetMissing(info.program),
      })
    }
  }

  // Dead entries lead. They are the only rows on this screen that can be
  // removed without knowing what they do, so burying them alphabetically
  // among thirty live agents hides the one safe action the list offers.
  items.sort((a, b) => {
    if (a.targetMissing !== b.targetMissing)
      return a.targetMissing ? -1 : 1
    if (a.disabled !== b.disabled)
      return a.disabled ? 1 : -1
    return compareNames(a.name, b.name)
  })

  return items
}

function compareNames(a: string, b: string): number {
  const al = a.toLowerCase()
  const bl = b.toLowerCase()
  return al < bl ? -1 : al > bl ? 1 : 0
}

/**
 * Validate that a launch-agent / launch-daemon path is in one of the
 * official locations and that traversal sequences (`..`) can't smuggle the
 * filename out. Returns the resolved absolute path or `null`.
 */
function validateLaunchAgentPath(filepath: string): string | null {
  if (!filepath || !path.isAbsolute(filepath)) return null
  const resolved = path.resolve(filepath)
  if (!resolved.endsWith('.plist')) return null
  const userAgentsDir = path.join(HOME, 'Library/LaunchAgents')
  const inUser = resolved !== userAgentsDir && resolved.startsWith(`${userAgentsDir}/`)
  const inSystem = resolved.startsWith('/Library/LaunchAgents/') || resolved.startsWith('/Library/LaunchDaemons/')
  if (!inUser && !inSystem) return null
  try {
    if (fs.lstatSync(resolved).isSymbolicLink()) return null
  }
  catch {
    // Missing files are handled by the caller's operation.
  }
  return resolved
}

/** Run a shell command via osascript administrator privileges without an outer sh -c. */
async function runElevatedScript(shellCmd: string, timeout: number): Promise<{ success: boolean, error?: string }> {
  const innerForAS = appleScriptEscape(shellCmd)
  const result = await execFile(
    ['osascript', '-e', `do shell script "${innerForAS}" with administrator privileges`],
    { timeout },
  )
  if (!result.ok)
    return formatOsaError(new Error(result.stderr || result.stdout || 'Operation failed'))
  return { success: true }
}

/**
 * Toggle a launch agent on or off.
 *
 * System agents invoke `osascript` directly through `execFile` (no outer
 * `sh -c`) so embedded single quotes or spaces in a path can never break out
 * of quoting or inject shell commands.
 */
export async function toggleStartupItem(filepath: string, action: 'enable' | 'disable'): Promise<{ success: boolean, error?: string }> {
  if (isWindows)
    return toggleWindowsStartupItem(filepath, action)

  const resolved = validateLaunchAgentPath(filepath)
  if (resolved === null) return { success: false, error: 'Invalid launch agent path' }
  const isUserAgent = resolved.startsWith(`${path.join(HOME, 'Library/LaunchAgents')}/`)

  try {
    if (isUserAgent) {
      const subcmd = action === 'disable' ? 'unload' : 'load'
      const result = await execFile(['launchctl', subcmd, '-w', resolved], { timeout: 5000 })
      if (!result.ok)
        return formatOsaError(new Error(result.stderr || result.stdout || 'Operation failed'))
      return { success: true }
    }

    const shellQuoted = shellEscape(resolved)
    const launchctlCmd = action === 'disable'
      ? `launchctl unload -w ${shellQuoted}`
      : `launchctl load -w ${shellQuoted}`
    return await runElevatedScript(launchctlCmd, 30000)
  }
  catch (e: any) {
    return formatOsaError(e)
  }
}

/**
 * Remove a launch agent/daemon permanently.
 * Same direct `execFile` + dual-escaping defense as `toggleStartupItem`.
 */
export async function removeStartupItem(filepath: string): Promise<{ success: boolean, error?: string }> {
  if (isWindows)
    return removeWindowsStartupItem(filepath)

  const resolved = validateLaunchAgentPath(filepath)
  if (resolved === null) return { success: false, error: 'Invalid launch agent path' }
  const isUserAgent = resolved.startsWith(`${path.join(HOME, 'Library/LaunchAgents')}/`)

  try {
    if (isUserAgent) {
      // Without `-w`, which also writes a lasting "disabled" record under this
      // label. The app would then never start its agent again if reinstalled.
      await execFile(['launchctl', 'unload', resolved], { timeout: 5000 })
      fs.unlinkSync(resolved)
      return { success: true }
    }

    const shellQuoted = shellEscape(resolved)
    const cmd = `launchctl unload ${shellQuoted} 2>/dev/null; rm -f ${shellQuoted}`
    return await runElevatedScript(cmd, 30000)
  }
  catch (e: any) {
    return formatOsaError(e)
  }
}

/**
 * Remove several launch agents/daemons, with one password prompt for the lot.
 *
 * Calling `removeStartupItem` in a loop is correct but unusable: every
 * system-scope entry spawns its own `with administrator privileges`, so
 * clearing the three stale Homebrew PHP daemons on a machine means typing a
 * password three times. The system entries are therefore unloaded and deleted
 * by a single `osascript`, which either authorizes once or is cancelled once.
 *
 * The trade is granularity. A batch that is cancelled or fails reports the
 * same error against every system path in it, because one shell invocation
 * cannot say which of its statements was the one that broke. User agents are
 * still handled individually — they need no prompt, so there is nothing to
 * save by grouping them and a per-item result is strictly better.
 */
export async function removeStartupItems(
  filepaths: string[],
): Promise<{ succeeded: string[], failed: { filepath: string, error: string }[] }> {
  if (isWindows)
    return removeWindowsStartupItems(filepaths)

  const succeeded: string[] = []
  const failed: { filepath: string, error: string }[] = []

  const systemPaths: string[] = []

  for (const filepath of filepaths) {
    const resolved = validateLaunchAgentPath(filepath)
    if (resolved === null) {
      failed.push({ filepath, error: 'Invalid launch agent path' })
      continue
    }

    if (resolved.startsWith(path.join(HOME, 'Library/LaunchAgents'))) {
      const result = await removeStartupItem(resolved)
      if (result.success)
        succeeded.push(resolved)
      else
        failed.push({ filepath: resolved, error: result.error || 'Operation failed' })
      continue
    }

    systemPaths.push(resolved)
  }

  if (systemPaths.length > 0) {
    if (isWindows) {
      // No launchd and no osascript. Nothing reaches here today, because
      // Windows startup entries are registry keys and shortcuts rather than
      // plists, and `validateLaunchAgentPath` rejects every one of them.
      for (const filepath of systemPaths)
        failed.push({ filepath, error: 'Not supported on Windows' })
    }
    else {
      const cmd = systemPaths
        .map((p) => {
          const quoted = shellEscape(p)
          return `launchctl unload ${quoted} 2>/dev/null; rm -f ${quoted}`
        })
        .join('; ')

      const result = await runElevatedScript(cmd, 60000)
      if (result.success) {
        // The shell answers for the last command only, so look at each file.
        for (const filepath of systemPaths) {
          if (pathExists(filepath))
            failed.push({ filepath, error: 'The file is still there' })
          else
            succeeded.push(filepath)
        }
      }
      else {
        const error = result.error || 'Operation failed'
        for (const filepath of systemPaths)
          failed.push({ filepath, error })
      }
    }
  }

  return { succeeded, failed }
}

function formatOsaError(e: any): { success: false, error: string } {
  const msg = e.message || String(e)
  if (msg.includes('User canceled') || msg.includes('-128')) {
    return { success: false, error: 'Cancelled' }
  }
  if (msg.includes('authorization')) {
    return { success: false, error: 'Authorization failed' }
  }
  return { success: false, error: msg.slice(0, 100) || 'Operation failed' }
}
