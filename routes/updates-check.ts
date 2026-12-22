import * as fs from 'node:fs'
import * as path from 'node:path'
import type { ExecResult } from '@system-cleaner/core'
import {
  exec,
  checkSoftwareUpdates,
  clearClToolsCache,
  isNewerVersion,
  listApplicationEntries,
  readAppVersion,
  stripAnsi,
  TtlCache,
  singleFlight,
  SANDBOXED,
} from '@system-cleaner/core'

/**
 * What became of asking one source for updates.
 *
 * An empty list means "up to date" only for `ok`. Every other state used to
 * look exactly like it, so a Mac whose Homebrew could not be found, or whose
 * check failed, was told everything was current.
 */
export type SourceState =
  | 'ok'
  /** The tool is not installed. */
  | 'missing'
  /** It ran and failed, or timed out. */
  | 'failed'
  /** Not asked in this pass. */
  | 'unchecked'
  /** It answered that it manages nothing here. */
  | 'empty'
  /** The App Store edition cannot run it. */
  | 'unavailable'

export interface UpdateSources {
  system: SourceState
  brew: SourceState
  pantry: SourceState
  apps: SourceState
}

export interface UpdatesCheckResult {
  success: true
  sources: UpdateSources
  brewFormulae: Array<{ name: string, current: string, latest: string, pinned: boolean }>
  brewCasks: Array<{ name: string, current: string, latest: string }>
  pantryOutdated: Array<{ name: string, current: string, wanted: string, latest: string }>
  pantryPackages: string[]
  pantryTrackedCount: number
  /**
   * Whether Pantry was actually asked. `pantry outdated` looks every package
   * up in Pantry's registry, so it runs only in a check someone started; the
   * local check behind the badge leaves it false and the page says "Not
   * checked" rather than claiming Pantry is up to date.
   */
  pantryChecked: boolean
  desktopApps: Array<{
    name: string
    version: string
    latestVersion: string | null
    updateAvailable: boolean
    source: string
    caskToken: string | null
    autoUpdates: boolean
  }>
  desktopOutdated: UpdatesCheckResult['desktopApps']
  desktopChecked?: boolean
  systemUpdates: import('@system-cleaner/core').SoftwareUpdate[]
  systemUpdateCount: number
  clToolsInfo: import('@system-cleaner/core').ClToolsInfo
  macosVersion: string | null
  macosRelease: import('@system-cleaner/core').MacosRelease | null
  updateScanCached: boolean
  updateScannedAt: string
  cached: boolean
}

export type UpdatesTier = 'quick' | 'full'

const responseCache = new TtlCache<UpdatesCheckResult>(5 * 60_000)
const quickTierCache = new TtlCache<UpdatesCheckResult>(5 * 60_000)
const fullScanCache = new TtlCache<UpdatesCheckResult>(15 * 60_000)
const brewOutdatedCache = new TtlCache<string>(5 * 60_000)
/** How long a check with a failed source is reused: long enough for the pages polling at once, no more. */
const FAILED_CHECK_TTL = 20_000
/** The local-only check behind the badge and the section pages. */
const localCheckCache = new TtlCache<UpdatesCheckResult>(5 * 60_000)
/** Pantry's last answer from a check someone started, reused by the local one. */
type PantryAnswer = Pick<ExecResult, 'ok' | 'stdout' | 'exitCode'>
const pantryAnswerCache = new TtlCache<PantryAnswer>(15 * 60_000)
/**
 * The same answer while it is under a minute old. Updates runs a quick pass
 * and then a full one, and both used to ask Pantry's registry, a five-second
 * round trip each, seconds apart.
 */
const pantryRecentCache = new TtlCache<PantryAnswer>(60_000)
const brewCaskListCache = new TtlCache<string>(60 * 60_000)
/** `null` is a name Homebrew does not know, remembered so it is not asked again. */
const brewCaskInfoCache = new TtlCache<{ version: string, autoUpdates: boolean } | null>(30 * 60_000)
const softwareUpdatesCache = new TtlCache<import('@system-cleaner/core').SoftwareUpdateResult>(2 * 60_000)
const masAvailableCache = new TtlCache<boolean>(60 * 60_000)
const SAFE_CASK_TOKEN = /^[a-z0-9@._+-]+$/i

const CASK_MAP: Record<string, string> = {
  '1Password': '1password', '1Password 7': '1password',
  'Alacritty': 'alacritty', 'Alfred': 'alfred',
  'Android Studio': 'android-studio', 'AppCleaner': 'appcleaner',
  'Arc': 'arc', 'Audacity': 'audacity',
  'BBEdit': 'bbedit', 'Bartender': 'bartender',
  'Bear': 'bear', 'BetterTouchTool': 'bettertouchtool',
  'Brave Browser': 'brave-browser',
  'CLion': 'clion', 'Caffeine': 'caffeine',
  'ChatGPT': 'chatgpt', 'Claude': 'claude',
  'CleanMyMac': 'cleanmymac', 'CleanMyMac X': 'cleanmymac',
  'CleanShot X': 'cleanshot', 'CotEditor': 'coteditor',
  'Cursor': 'cursor', 'Cyberduck': 'cyberduck',
  'Dash': 'dash', 'DataGrip': 'datagrip',
  'DaVinci Resolve': 'davinci-resolve',
  'Discord': 'discord', 'Docker': 'docker',
  'Dropbox': 'dropbox', 'Dynobase': 'dynobase',
  'Fantastical': 'fantastical', 'Figma': 'figma',
  'Firefox': 'firefox', 'Fork': 'fork', 'ForkLift': 'forklift',
  'Ghostty': 'ghostty', 'GitHub Desktop': 'github',
  'GitKraken': 'gitkraken', 'GoLand': 'goland',
  'Google Chrome': 'google-chrome', 'Google Drive': 'google-drive',
  'Grammarly Desktop': 'grammarly-desktop',
  'HTTPie': 'httpie', 'HandBrake': 'handbrake',
  'Hyper': 'hyper',
  'IINA': 'iina', 'ImageOptim': 'imageoptim',
  'IntelliJ IDEA': 'intellij-idea', 'Insomnia': 'insomnia',
  'Joplin': 'joplin',
  'Kap': 'kap', 'Karabiner-Elements': 'karabiner-elements',
  'Keka': 'keka', 'Kitty': 'kitty',
  'Linear': 'linear-linear', 'Logseq': 'logseq',
  'Logi Options+': 'logi-options-plus',
  'logioptionsplus': 'logi-options-plus',
  'Logi Options Plus': 'logi-options-plus',
  'Loom': 'loom',
  'Maccy': 'maccy', 'MediaInfo': 'mediainfo',
  'Microsoft Edge': 'microsoft-edge',
  'Microsoft Teams': 'microsoft-teams',
  'MonitorControl': 'monitorcontrol', 'Mullvad VPN': 'mullvad-vpn',
  'Muzzle': 'muzzle',
  'NordVPN': 'nordvpn', 'Notion': 'notion', 'Nova': 'nova',
  'Numi': 'numi',
  'OBS': 'obs', 'Obsidian': 'obsidian',
  'OneDrive': 'onedrive', 'Opera': 'opera',
  'OrbStack': 'orbstack', 'Orion': 'orion',
  'Parallels Desktop': 'parallels',
  'Pearcleaner': 'pearcleaner', 'PhpStorm': 'phpstorm',
  'Plex': 'plex', 'Postman': 'postman',
  'Proxyman': 'proxyman', 'PyCharm': 'pycharm',
  'Raycast': 'raycast', 'Rectangle': 'rectangle',
  'Rider': 'rider', 'RubyMine': 'rubymine',
  'Sequel Ace': 'sequel-ace',
  'Setapp': 'setapp', 'Shottr': 'shottr',
  'Signal': 'signal', 'Sketch': 'sketch',
  'Skype': 'skype', 'Slack': 'slack',
  'SourceTree': 'sourcetree', 'Spotify': 'spotify',
  'Steam': 'steam', 'Sublime Merge': 'sublime-merge',
  'Sublime Text': 'sublime-text',
  'TablePlus': 'tableplus', 'Tailscale': 'tailscale',
  'Telegram': 'telegram', 'The Unarchiver': 'the-unarchiver',
  'Things3': 'things', 'Things': 'things',
  'TickTick': 'ticktick', 'Tinkerwell': 'tinkerwell',
  'Todoist': 'todoist', 'Tower': 'tower',
  'Transmit': 'transmit', 'Typora': 'typora',
  'UTM': 'utm',
  'VLC': 'vlc', 'VMware Fusion': 'vmware-fusion',
  'Visual Studio Code': 'visual-studio-code',
  'Vivaldi': 'vivaldi',
  'Warp': 'warp', 'WebStorm': 'webstorm',
  'WhatsApp': 'whatsapp', 'WireGuard': 'wireguard-go',
  'Zed': 'zed', 'Zen Browser': 'zen-browser',
  'Zoom': 'zoom', 'iTerm': 'iterm2',
  'iStat Menus': 'istat-menus',
}

const SYSTEM_APPS = new Set([
  'Safari', 'Preview', 'TextEdit', 'Automator', 'Font Book',
  'Migration Assistant', 'Photo Booth', 'System Preferences',
  'System Settings', 'Disk Utility', 'Terminal', 'Activity Monitor',
  'Console', 'Grapher', 'Script Editor', 'Time Machine', 'Photos',
  'Mail', 'Calendar', 'Contacts', 'Reminders', 'Notes', 'Maps',
  'Messages', 'FaceTime', 'Books', 'News', 'Stocks', 'Weather',
  'Home', 'Podcasts', 'Music', 'TV', 'Voice Memos', 'Freeform',
  'Shortcuts', 'Chess', 'Dictionary', 'Stickies', 'Image Capture',
  'Color Picker', 'Simulator', 'Simulator (Watch)',
])

const MAS_APPS = new Set([
  'Xcode', 'Numbers', 'Pages', 'Keynote', 'GarageBand', 'iMovie',
  'Grammarly for Safari', 'AdBlock', 'HP Smart', 'Audible',
  'CleanMyMac_5_MAS', 'Mini Motorways', 'Snake.io+',
  'Numbers Creator Studio', 'Things3',
])

function appNameToCaskSlug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(?:^-+|-+$)/g, '')
}

function getPantryTrackedFromLock(cwd = process.cwd()): { count: number, names: string[] } {
  const lockPath = path.join(cwd, 'pantry.lock')
  if (!fs.existsSync(lockPath))
    return { count: 0, names: [] }
  try {
    const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as {
      workspaces?: Record<string, { dependencies?: Record<string, string>, devDependencies?: Record<string, string> }>
    }
    const root = lock.workspaces?.['']
    if (!root)
      return { count: 0, names: [] }
    const names = [
      ...Object.keys(root.dependencies || {}),
      ...Object.keys(root.devDependencies || {}),
    ]
    return { count: names.length, names }
  }
  catch {
    return { count: 0, names: [] }
  }
}

function parsePantryOutdated(stdout: string): UpdatesCheckResult['pantryOutdated'] {
  const pantryOutdated: UpdatesCheckResult['pantryOutdated'] = []
  const lines = stdout.split('\n')
  let inTable = false
  for (const rawLine of lines) {
    const line = stripAnsi(rawLine).trim()
    if (line.startsWith('---')) {
      inTable = true
      continue
    }
    if (!inTable || !line || line.startsWith('Legend') || line.startsWith('Found') || line.startsWith('Checking'))
      continue
    const parts = line.split(/\s{2,}/).map(p => p.trim()).filter(Boolean)
    if (parts.length >= 4) {
      pantryOutdated.push({
        name: parts[0],
        current: parts[1].replace(/^["']|["']$/g, ''),
        wanted: parts[2].replace(/^["']|["']$/g, ''),
        latest: parts[3],
      })
    }
  }
  return pantryOutdated
}

async function isMasInstalled(): Promise<boolean> {
  const cached = masAvailableCache.get('mas')
  if (cached !== undefined) return cached
  const r = await exec('command -v mas 2>/dev/null', { timeout: 2000 })
  const available = r.ok && !!r.stdout.trim()
  masAvailableCache.set('mas', available)
  return available
}

const missingTool = (r: { exitCode: number }) => r.exitCode === 127

async function getBrewOutdated(): Promise<{ state: SourceState, json: string }> {
  // The App Sandbox cannot run Homebrew; the screen says so instead.
  if (SANDBOXED) return { state: 'unavailable', json: '' }
  const cached = brewOutdatedCache.get('json')
  if (cached) return { state: 'ok', json: cached }
  // `outdated` is not one of the commands Homebrew auto-updates before, and
  // it reads the package data Homebrew already has. The variable makes that
  // explicit, so a Homebrew that changed its mind still would not go online
  // from a check nobody asked for.
  const r = await singleFlight('brew-outdated', () => exec('HOMEBREW_NO_AUTO_UPDATE=1 brew outdated --json 2>/dev/null', { timeout: 30_000 }))
  if (missingTool(r)) return { state: 'missing', json: '' }
  if (!r.ok || !r.stdout) return { state: 'failed', json: '' }
  brewOutdatedCache.set('json', r.stdout)
  return { state: 'ok', json: r.stdout }
}

type CaskInfo = { version: string, autoUpdates: boolean }

/**
 * Look casks up, a batch at a time.
 *
 * `brew info` refuses the whole batch over one name it does not know, and a
 * cask that was renamed or withdrawn is exactly that. Splitting the batch
 * finds the bad name without losing the answers for the rest.
 */
async function lookUpCasks(batch: string[], found: Record<string, CaskInfo>): Promise<'ok' | 'missing' | 'failed'> {
  const r = await exec(`HOMEBREW_NO_AUTO_UPDATE=1 brew info --cask --json=v2 ${batch.join(' ')} 2>/dev/null`, { timeout: 30_000 })
  if (missingTool(r)) return 'missing'
  if (r.timedOut) return 'failed'
  if (r.ok) {
    try {
      for (const cask of (JSON.parse(r.stdout).casks || [])) {
        const info = { version: (cask.version || '').split(',')[0], autoUpdates: cask.auto_updates || false }
        found[cask.token] = info
        brewCaskInfoCache.set(cask.token, info)
        // A renamed cask answers under its new name; the old one asked for it.
        for (const old of (cask.old_tokens || [])) {
          if (!batch.includes(old)) continue
          found[old] = info
          brewCaskInfoCache.set(old, info)
        }
      }
      return 'ok'
    }
    catch {
      return 'failed'
    }
  }
  if (batch.length === 1) {
    brewCaskInfoCache.set(batch[0], null)
    return 'ok'
  }
  const middle = Math.ceil(batch.length / 2)
  const first = await lookUpCasks(batch.slice(0, middle), found)
  return first === 'ok' ? lookUpCasks(batch.slice(middle), found) : first
}

async function getBrewCaskList(): Promise<string> {
  if (SANDBOXED) return ''
  const cached = brewCaskListCache.get('list')
  if (cached) return cached
  const r = await exec('brew list --cask 2>/dev/null', { timeout: 15_000 })
  const list = r.ok ? r.stdout : ''
  brewCaskListCache.set('list', list)
  return list
}

export function invalidateUpdatesCaches(): void {
  responseCache.clear()
  quickTierCache.clear()
  fullScanCache.clear()
  brewOutdatedCache.clear()
  localCheckCache.clear()
  pantryAnswerCache.clear()
  pantryRecentCache.clear()
  brewCaskListCache.clear()
  brewCaskInfoCache.clear()
  softwareUpdatesCache.clear()
  clearClToolsCache()
}

/**
 * Where a (fullScan, tier) pair files its result.
 *
 * The tier has to reach the key, not just pick the cache. A quick tier skips
 * desktop app enumeration entirely, so filing its result where the full tier
 * reads hands the page an empty app list. That is what a Deep Scan used to do:
 * the page fires a quick call and then a full one, both with `fullScan: true`,
 * and under a tier-blind key the first answered the second — leaving Desktop
 * Apps reading "0 apps scanned" until the next reload.
 */
export function updatesCacheKey(fullScan: boolean, tier: UpdatesTier): string {
  if (fullScan)
    return tier === 'quick' ? 'full-quick' : 'full'
  return tier === 'quick' ? 'tier-quick' : 'quick'
}

function pickFreshest(entries: Array<UpdatesCheckResult | undefined>): UpdatesCheckResult | undefined {
  let best: UpdatesCheckResult | undefined
  let bestAt = -1
  for (const entry of entries) {
    if (!entry) continue
    const at = Date.parse(entry.updateScannedAt) || 0
    if (!best || at > bestAt || (at === bestAt && entry.desktopChecked && !best.desktopChecked)) {
      best = entry
      bestAt = at
    }
  }
  return best
}

/**
 * Return whatever the server already knows about updates immediately, without
 * starting a network check. If nothing is cached yet, runs the local-only check
 * (which matches what the sidebar badge and overview cards show).
 */
export async function getCachedUpdates(): Promise<UpdatesCheckResult> {
  const best = pickFreshest([
    fullScanCache.get('full'),
    responseCache.get('quick'),
    quickTierCache.get('tier-quick'),
    fullScanCache.get('full-quick'),
    localCheckCache.get('local'),
  ])
  if (best) {
    const desktopHit = pickFreshest([fullScanCache.get('full'), responseCache.get('quick')])
    if (!best.desktopChecked && desktopHit) {
      return {
        ...best,
        desktopApps: desktopHit.desktopApps,
        desktopOutdated: desktopHit.desktopOutdated,
        desktopChecked: true,
        sources: { ...best.sources, apps: desktopHit.sources.apps },
        cached: true,
      }
    }
    return { ...best, cached: true }
  }
  return await runLocalUpdatesCheck()
}

export async function runUpdatesCheck(
  fullScan = false,
  forceRefresh = false,
  tier: UpdatesTier = 'full',
): Promise<UpdatesCheckResult> {
  const cache = fullScan ? fullScanCache : (tier === 'quick' ? quickTierCache : responseCache)
  const cacheKey = updatesCacheKey(fullScan, tier)

  if (forceRefresh) {
    // What each tool last said goes too, or a refresh repeats it.
    brewOutdatedCache.clear()
    pantryRecentCache.clear()
    softwareUpdatesCache.clear()
    clearClToolsCache()
  }
  else {
    const hit = cache.get(cacheKey)
      || (!fullScan && tier === 'quick' ? pickFreshest([responseCache.get('quick'), fullScanCache.get('full')]) : undefined)
      || (!fullScan && tier === 'full' ? fullScanCache.get('full') : undefined)
    if (hit) return { ...hit, cached: true }
  }

  return singleFlight(`updates-check:${cacheKey}:${forceRefresh}`, async () => {
    if (!forceRefresh) {
      const hit = cache.get(cacheKey)
        || (!fullScan && tier === 'quick' ? pickFreshest([responseCache.get('quick'), fullScanCache.get('full')]) : undefined)
        || (!fullScan && tier === 'full' ? fullScanCache.get('full') : undefined)
      if (hit) return { ...hit, cached: true }
    }

    const result = await performUpdatesCheck(fullScan, tier)
    cache.set(cacheKey, result, hasFailure(result) ? FAILED_CHECK_TTL : undefined)
    return result
  })
}

const hasFailure = (check: UpdatesCheckResult) => Object.values(check.sources).includes('failed')

async function getSoftwareUpdatesShared(fullScan: boolean): Promise<import('@system-cleaner/core').SoftwareUpdateResult> {
  const key = fullScan ? 'full' : 'quick'
  const hit = softwareUpdatesCache.get(key) || (!fullScan ? softwareUpdatesCache.get('full') : undefined)
  if (hit) return hit
  return singleFlight(`software-update:${key}`, async () => {
    const result = await checkSoftwareUpdates({ fullScan })
    // A check that got no answer is asked again, not repeated for two minutes.
    if (result.checked) softwareUpdatesCache.set(key, result)
    return result
  })
}

async function performUpdatesCheck(fullScan: boolean, tier: UpdatesTier, network = true): Promise<UpdatesCheckResult> {
  const skipDesktop = tier === 'quick'
  // Off the network, Pantry's answer is whatever a check someone started
  // last found, or nothing at all.
  const recentPantry = pantryRecentCache.get('answer')
  const pantryAnswer = !network || SANDBOXED
    ? Promise.resolve(pantryAnswerCache.get('answer'))
    : recentPantry
      ? Promise.resolve(recentPantry)
      : singleFlight('pantry-outdated', () => exec('pantry outdated 2>/dev/null', { timeout: 20_000 })).then((answer) => {
          if (answer.ok) {
            pantryAnswerCache.set('answer', answer)
            pantryRecentCache.set('answer', answer)
          }
          return answer
        })

  const [brew, pantryResult, pantryPkgs, systemUpdates, brewCaskList, masResult] = await Promise.all([
    getBrewOutdated(),
    pantryAnswer,
    Promise.resolve(getPantryTrackedFromLock()),
    getSoftwareUpdatesShared(fullScan),
    skipDesktop ? Promise.resolve('') : getBrewCaskList(),
    skipDesktop || SANDBOXED
      ? Promise.resolve({ ok: false, stdout: '', stderr: '' })
      : (async () => {
          const masInstalled = await isMasInstalled()
          return masInstalled
            ? exec('mas outdated 2>/dev/null', { timeout: 30_000 })
            : { ok: false, stdout: '', stderr: '' }
        })(),
  ])

  const brewFormulae: UpdatesCheckResult['brewFormulae'] = []
  const brewCasks: UpdatesCheckResult['brewCasks'] = []
  let brewState = brew.state
  if (brew.json) {
    try {
      const data = JSON.parse(brew.json)
      for (const f of (data.formulae || [])) {
        brewFormulae.push({
          name: f.name,
          current: (f.installed_versions || [])[0] || '?',
          latest: f.current_version || '?',
          pinned: f.pinned || false,
        })
      }
      for (const c of (data.casks || [])) {
        brewCasks.push({
          name: c.name,
          current: (c.installed_versions || [])[0]?.split(',')[0] || '?',
          latest: c.current_version?.split(',')[0] || '?',
        })
      }
    }
    catch {
      brewState = 'failed'
      brewOutdatedCache.clear()
    }
  }

  const pantryState: SourceState = SANDBOXED
    ? 'unavailable'
    : !pantryResult
        ? 'unchecked'
        : missingTool(pantryResult)
          ? 'missing'
          : !pantryResult.ok
              ? 'failed'
              : /No dependencies found/i.test(pantryResult.stdout) ? 'empty' : 'ok'
  const pantryChecked = pantryState === 'ok' || pantryState === 'empty'
  const sources = (apps: SourceState): UpdateSources => ({
    system: systemUpdates.checked ? 'ok' : 'failed',
    brew: brewState,
    pantry: pantryState,
    apps,
  })
  const pantryOutdated = pantryResult?.ok && pantryResult.stdout
    ? parsePantryOutdated(pantryResult.stdout)
    : []
  const pantryTracked = typeof pantryPkgs === 'object' && pantryPkgs !== null && 'names' in pantryPkgs
    ? pantryPkgs as { count: number, names: string[] }
    : { count: 0, names: [] as string[] }
  const checkingMatch = pantryResult?.stdout?.match(/Checking (\d+) packages/)
  const pantryTrackedCount = checkingMatch
    ? Math.max(pantryTracked.count, Number.parseInt(checkingMatch[1], 10) || 0)
    : pantryTracked.count
  const pantryPackageNames = pantryTracked.names

  const systemOutdated = systemUpdates.updates

  if (skipDesktop) {
    return {
      success: true,
      sources: sources(SANDBOXED ? 'unavailable' : 'unchecked'),
      brewFormulae,
      brewCasks,
      pantryOutdated,
      pantryPackages: pantryPackageNames,
      pantryTrackedCount,
      pantryChecked,
      desktopApps: [],
      desktopOutdated: [],
      desktopChecked: false,
      systemUpdates: systemOutdated,
      systemUpdateCount: systemOutdated.length,
      clToolsInfo: systemUpdates.clToolsInfo,
      macosVersion: systemUpdates.macosVersion,
      macosRelease: systemUpdates.macosRelease,
      updateScanCached: systemUpdates.cached,
      updateScannedAt: systemUpdates.scannedAt,
      cached: false,
    }
  }

  const appEntries = listApplicationEntries()
  const rawApps = appEntries
    .filter(({ name }) => !SYSTEM_APPS.has(name))
    .map(({ name, plistPath }) => ({ name, version: readAppVersion(plistPath) }))

  const brewCaskSet = new Set(
    brewCaskList.split('\n').map(s => s.trim()).filter(Boolean),
  )

  const masOutdated: Record<string, { current: string, latest: string }> = {}
  if (masResult.ok && masResult.stdout.trim()) {
    for (const line of masResult.stdout.split('\n')) {
      const match = line.trim().match(/^\d+\s+(.+?)\s+\((.+?)\s*->\s*(.+?)\)$/)
      if (match) {
        masOutdated[match[1].trim()] = { current: match[2].trim(), latest: match[3].trim() }
      }
    }
  }

  const resolveCaskToken = (appName: string): string | null => {
    if (CASK_MAP[appName]) return CASK_MAP[appName]
    const slug = appNameToCaskSlug(appName)
    if (slug && brewCaskSet.has(slug)) return slug
    return null
  }

  const tokensToQuery: string[] = []
  for (const app of rawApps) {
    const token = resolveCaskToken(app.name)
    if (token && !tokensToQuery.includes(token)) tokensToQuery.push(token)
  }

  const caskVersions: Record<string, CaskInfo> = {}
  let appsState: SourceState = SANDBOXED ? 'unavailable' : 'ok'
  if (!SANDBOXED && tokensToQuery.length > 0) {
    const uncachedTokens: string[] = []
    for (const token of tokensToQuery) {
      if (!SAFE_CASK_TOKEN.test(token)) continue
      const cachedInfo = brewCaskInfoCache.get(token)
      if (cachedInfo) caskVersions[token] = cachedInfo
      else if (cachedInfo === undefined) uncachedTokens.push(token)
    }

    const batches: string[][] = []
    for (let i = 0; i < uncachedTokens.length; i += 15) {
      batches.push(uncachedTokens.slice(i, i + 15))
    }

    // Cap concurrent `brew info` Ruby invocations to 2 to avoid memory/CPU spikes.
    let nextBatch = 0
    const runWorker = async (): Promise<void> => {
      while (nextBatch < batches.length && appsState !== 'missing') {
        const state = await lookUpCasks(batches[nextBatch++], caskVersions)
        if (state !== 'ok') appsState = state
      }
    }
    await Promise.all(Array.from({ length: Math.min(2, batches.length) }, () => runWorker()))
  }

  const desktopApps: UpdatesCheckResult['desktopApps'] = []
  const desktopOutdated: UpdatesCheckResult['desktopApps'] = []

  for (const app of rawApps) {
    const masInfo = masOutdated[app.name]
    const isMAS = MAS_APPS.has(app.name) || !!masInfo
    const token = resolveCaskToken(app.name)
    const caskInfo = token ? caskVersions[token] : null

    let source = 'unknown'
    let latestVersion: string | null = null
    let updateAvailable = false
    let autoUpdates = false

    if (masInfo) {
      source = 'mas'
      latestVersion = masInfo.latest
      updateAvailable = isNewerVersion(masInfo.latest, masInfo.current) || isNewerVersion(masInfo.latest, app.version)
    }
    else if (isMAS) {
      source = 'mas'
    }
    else if (caskInfo) {
      latestVersion = caskInfo.version
      autoUpdates = caskInfo.autoUpdates
      updateAvailable = isNewerVersion(latestVersion, app.version)
      source = autoUpdates ? 'auto' : 'brew'
    }

    const entry = {
      name: app.name,
      version: app.version,
      latestVersion,
      updateAvailable,
      source,
      caskToken: token,
      autoUpdates,
    }
    desktopApps.push(entry)
    if (updateAvailable) desktopOutdated.push(entry)
  }

  desktopApps.sort((a, b) => {
    if (a.updateAvailable && !b.updateAvailable) return -1
    if (!a.updateAvailable && b.updateAvailable) return 1
    return a.name.localeCompare(b.name)
  })

  return {
    success: true,
    sources: sources(appsState),
    brewFormulae,
    brewCasks,
    pantryOutdated,
    pantryPackages: pantryPackageNames,
    pantryTrackedCount,
    pantryChecked,
    desktopApps,
    desktopOutdated,
    desktopChecked: true,
    systemUpdates: systemOutdated,
    systemUpdateCount: systemOutdated.length,
    clToolsInfo: systemUpdates.clToolsInfo,
    macosVersion: systemUpdates.macosVersion,
    macosRelease: systemUpdates.macosRelease,
    updateScanCached: systemUpdates.cached,
    updateScannedAt: systemUpdates.scannedAt,
    cached: false,
  }
}

/**
 * Apps with an update that Homebrew's own list does not already have. An app
 * installed as a cask is in both, and is one update, not two.
 */
export function appsNotInHomebrew<T extends { caskToken: string | null }>(apps: T[], casks: Array<{ name: string }>): T[] {
  const listed = new Set(casks.map(cask => cask.name))
  return apps.filter(app => !app.caskToken || !listed.has(app.caskToken))
}

/** Nothing further to learn from it: it answered, or it has no answer to give. */
const isSettled = (state: SourceState) => state !== 'failed' && state !== 'unchecked'

/**
 * The check the app runs without being asked: the badge on Applications, the
 * overview card and the section page. It reads only what is already on this
 * Mac (macOS's cached list of updates and Homebrew's local package data) and
 * never asks Pantry's registry or the App Store, so opening the app sends
 * nothing anywhere. The full picture comes from Updates, when someone opens
 * it or presses Check.
 */
export async function runLocalUpdatesCheck(): Promise<UpdatesCheckResult> {
  const hit = localCheckCache.get('local')
  if (hit) return { ...hit, cached: true }
  return singleFlight('updates-check:local', async () => {
    const again = localCheckCache.get('local')
    if (again) return { ...again, cached: true }
    const result = await performUpdatesCheck(false, 'quick', false)
    localCheckCache.set('local', result, hasFailure(result) ? FAILED_CHECK_TTL : undefined)
    return result
  })
}

export async function getUpdatesSummary(): Promise<{
  success: true
  sources: UpdateSources
  total: number
  systemCount: number
  brewCount: number
  pantryCount: number
  pantryChecked: boolean
  desktopCount: number
  /** App updates come from the App Store and Homebrew casks: the full check only. */
  desktopChecked: boolean
  /** Every source that can answer did, so a zero total means up to date. */
  complete: boolean
  clToolsCount: number
  macosCount: number
  cached: boolean
}> {
  // A check someone started knows more than the local one, so it wins while
  // it is fresh.
  const started = responseCache.get('quick')
    || quickTierCache.get('tier-quick')
    || fullScanCache.get('full')
    || fullScanCache.get('full-quick')
  const check = started ? { ...started, cached: true } : await runLocalUpdatesCheck()
  const quickFullHit = responseCache.get('quick')
  const deepFullHit = fullScanCache.get('full')
  const fullHit = quickFullHit && deepFullHit
    ? (new Date(deepFullHit.updateScannedAt).getTime() >= new Date(quickFullHit.updateScannedAt).getTime() ? deepFullHit : quickFullHit)
    : (deepFullHit || quickFullHit)
  const desktopCount = fullHit ? appsNotInHomebrew(fullHit.desktopOutdated, check.brewCasks).length : 0
  const sources: UpdateSources = { ...check.sources, apps: fullHit?.sources.apps ?? check.sources.apps }
  const desktopChecked = isSettled(sources.apps)

  return {
    success: true,
    sources,
    total: check.systemUpdateCount + check.brewFormulae.length + check.brewCasks.length + check.pantryOutdated.length + desktopCount,
    systemCount: check.systemUpdateCount,
    brewCount: check.brewFormulae.length + check.brewCasks.length,
    pantryCount: check.pantryOutdated.length,
    pantryChecked: check.pantryChecked,
    desktopCount,
    desktopChecked,
    complete: Object.values(sources).every(isSettled),
    clToolsCount: check.systemUpdates.filter(u => u.kind === 'cltools').length,
    macosCount: check.systemUpdates.filter(u => u.kind === 'macos').length,
    cached: check.cached,
  }
}
