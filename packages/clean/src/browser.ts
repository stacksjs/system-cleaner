import * as path from 'node:path'
import process from 'node:process'
import { buildLinuxPaths, execFile, HOME, isLinux as IS_LINUX, isMacOS as IS_MACOS, isWindows as IS_WINDOWS, pathExists, safeReadDir, safeReadFile } from '@system-cleaner/core'
import type { BrowserProfile } from './types'

/**
 * Detect all installed browser profiles and their cleanable paths
 */
/**
 * The cleanable paths of one Chromium profile.
 *
 * Every Chromium browser keeps the same set, so the shape is defined once
 * rather than repeated per browser. It was repeated five times, which is what
 * made adding Windows a matter of pasting it five more — and why the Arc block
 * had quietly drifted, listing no `ShaderCache` and no `Cookies-journal`.
 *
 * `externalCache` is the one genuinely per-browser path: macOS puts a second
 * cache under `~/Library/Caches/<bundle id>`, and Windows keeps everything
 * inside the profile.
 */
function chromiumProfile(
  browser: string,
  browserIcon: string,
  profile: string,
  externalCache: string | null,
): BrowserProfile {
  return {
    browser,
    browserIcon,
    profilePath: profile,
    sharedCachePaths: externalCache ? [externalCache] : [],
    cachePaths: [
      path.join(profile, 'Cache'),
      path.join(profile, 'Code Cache'),
      path.join(profile, 'GPUCache'),
      path.join(profile, 'ShaderCache'),
    ],
    // Newer Chromium moved the jar into `Network`, on Windows first. A profile
    // that has been upgraded can still hold the old, unused one.
    cookiePaths: [path.join(profile, 'Network/Cookies'), path.join(profile, 'Cookies')],
    historyPaths: [path.join(profile, 'History'), path.join(profile, 'History-journal')],
    serviceWorkerPaths: [path.join(profile, 'Service Worker/CacheStorage'), path.join(profile, 'Service Worker/ScriptCache')],
    localStoragePaths: [path.join(profile, 'Local Storage')],
  }
}

/**
 * Where each Chromium browser keeps its profiles, per platform.
 *
 * Windows has no second cache location, so `externalCache` is null throughout
 * — the entries that would have pointed at `~/Library/Caches` there.
 */
export function chromiumRoots(
  platform: 'macos' | 'linux' | 'windows' = IS_WINDOWS ? 'windows' : IS_LINUX ? 'linux' : 'macos',
  env: Record<string, string | undefined> = process.env,
): { browser: string, icon: string, base: string, externalCache: string | null }[] {
  if (platform === 'windows') {
    const home = env.USERPROFILE || HOME
    const local = env.LOCALAPPDATA || path.win32.join(home, 'AppData', 'Local')
    const roaming = env.APPDATA || path.win32.join(home, 'AppData', 'Roaming')
    return [
      { browser: 'Chrome', icon: 'i-f7-globe', base: path.win32.join(local, 'Google', 'Chrome', 'User Data'), externalCache: null },
      { browser: 'Edge', icon: 'i-f7-globe', base: path.win32.join(local, 'Microsoft', 'Edge', 'User Data'), externalCache: null },
      { browser: 'Brave', icon: 'i-f7-shield-fill', base: path.win32.join(local, 'BraveSoftware', 'Brave-Browser', 'User Data'), externalCache: null },
      { browser: 'Vivaldi', icon: 'i-f7-globe', base: path.win32.join(local, 'Vivaldi', 'User Data'), externalCache: null },
      { browser: 'Opera', icon: 'i-f7-globe', base: path.win32.join(roaming, 'Opera Software', 'Opera Stable'), externalCache: null },
    ]
  }

  if (platform === 'linux') {
    const l = buildLinuxPaths(env)
    return [
      { browser: 'Chrome', icon: 'i-f7-globe', base: path.posix.join(l.configHome, 'google-chrome'), externalCache: path.posix.join(l.cacheHome, 'google-chrome') },
      { browser: 'Chromium', icon: 'i-f7-globe', base: path.posix.join(l.configHome, 'chromium'), externalCache: path.posix.join(l.cacheHome, 'chromium') },
      { browser: 'Brave', icon: 'i-f7-shield-fill', base: path.posix.join(l.configHome, 'BraveSoftware', 'Brave-Browser'), externalCache: path.posix.join(l.cacheHome, 'BraveSoftware', 'Brave-Browser') },
      { browser: 'Edge', icon: 'i-f7-globe', base: path.posix.join(l.configHome, 'microsoft-edge'), externalCache: path.posix.join(l.cacheHome, 'microsoft-edge') },
      { browser: 'Vivaldi', icon: 'i-f7-globe', base: path.posix.join(l.configHome, 'vivaldi'), externalCache: path.posix.join(l.cacheHome, 'vivaldi') },
      { browser: 'Opera', icon: 'i-f7-globe', base: path.posix.join(l.configHome, 'opera'), externalCache: path.posix.join(l.cacheHome, 'opera') },
    ]
  }

  const home = env.HOME || HOME
  const support = path.join(home, 'Library/Application Support')
  const caches = path.join(home, 'Library/Caches')
  return [
    { browser: 'Chrome', icon: 'i-f7-globe', base: path.join(support, 'Google/Chrome'), externalCache: path.join(caches, 'Google/Chrome') },
    { browser: 'Edge', icon: 'i-f7-globe', base: path.join(support, 'Microsoft Edge'), externalCache: path.join(caches, 'Microsoft Edge') },
    { browser: 'Brave', icon: 'i-f7-shield-fill', base: path.join(support, 'BraveSoftware/Brave-Browser'), externalCache: path.join(caches, 'BraveSoftware/Brave-Browser') },
    { browser: 'Arc', icon: 'i-f7-circle-grid-hex-fill', base: path.join(support, 'Arc/User Data'), externalCache: path.join(caches, 'company.thebrowser.Browser') },
    { browser: 'Dia', icon: 'i-f7-circle-grid-hex-fill', base: path.join(support, 'Dia/User Data'), externalCache: path.join(caches, 'company.thebrowser.dia') },
    { browser: 'Vivaldi', icon: 'i-f7-globe', base: path.join(support, 'Vivaldi'), externalCache: path.join(caches, 'com.vivaldi.Vivaldi') },
    { browser: 'Opera', icon: 'i-f7-globe', base: path.join(support, 'com.operasoftware.Opera'), externalCache: path.join(caches, 'com.operasoftware.Opera') },
  ]
}

/** Where Firefox-family browsers keep profiles & external caches, per platform. */
export function firefoxRoots(
  platform: 'macos' | 'linux' | 'windows' = IS_WINDOWS ? 'windows' : IS_LINUX ? 'linux' : 'macos',
  env: Record<string, string | undefined> = process.env,
): { browser: string, icon: string, profilesDir: string, cacheDir: string | null }[] {
  if (platform === 'windows') {
    const home = env.USERPROFILE || HOME
    const roaming = env.APPDATA || path.win32.join(home, 'AppData', 'Roaming')
    const local = env.LOCALAPPDATA || path.win32.join(home, 'AppData', 'Local')
    return [
      {
        browser: 'Firefox',
        icon: 'i-f7-flame-fill',
        profilesDir: path.win32.join(roaming, 'Mozilla', 'Firefox', 'Profiles'),
        cacheDir: path.win32.join(local, 'Mozilla', 'Firefox', 'Profiles'),
      },
    ]
  }
  if (platform === 'linux') {
    const l = buildLinuxPaths(env)
    return [
      {
        browser: 'Firefox',
        icon: 'i-f7-flame-fill',
        profilesDir: path.posix.join(l.home, '.mozilla', 'firefox'),
        cacheDir: path.posix.join(l.cacheHome, 'mozilla', 'firefox'),
      },
    ]
  }
  const home = env.HOME || HOME
  return [
    {
      browser: 'Firefox',
      icon: 'i-f7-flame-fill',
      profilesDir: path.join(home, 'Library/Application Support/Firefox/Profiles'),
      cacheDir: path.join(home, 'Library/Caches/Firefox'),
    },
    {
      browser: 'Zen',
      icon: 'i-f7-flame-fill',
      profilesDir: path.join(home, 'Library/Application Support/zen/Profiles'),
      cacheDir: path.join(home, 'Library/Caches/app.zen-browser.zen'),
    },
  ]
}

/** The browsers built on Firefox, which share its databases and file layout. */
const GECKO_BROWSERS = new Set((['macos', 'linux', 'windows'] as const).flatMap(platform => firefoxRoots(platform).map(root => root.browser)))

export function isGeckoBrowser(browser: string): boolean {
  return GECKO_BROWSERS.has(browser)
}

/**
 * The offline copies a Firefox profile keeps, one folder per site.
 *
 * `storage/default/<site>` holds `cache` (service workers and the Cache API)
 * beside `ls` and `idb`, which are the site's saved data. Naming the parent
 * would sign people out of web apps under a label that says "offline copies".
 */
export function geckoServiceWorkerPaths(profilePath: string): string[] {
  const root = path.join(profilePath, 'storage/default')
  return safeReadDir(root)
    .map(site => path.join(root, site, 'cache'))
    .filter(candidate => pathExists(candidate))
}

/**
 * What each site has kept in local storage, in a Firefox profile.
 *
 * Extensions keep their own settings in the same folder under a
 * `moz-extension+++` name. Those are not browsing data and are left alone.
 */
export function geckoLocalStoragePaths(profilePath: string): string[] {
  const root = path.join(profilePath, 'storage/default')
  return safeReadDir(root)
    .filter(site => /^https?\+\+\+/.test(site))
    .map(site => path.join(root, site, 'ls'))
    .filter(candidate => pathExists(candidate))
}

/** The version folder a browser is running: `1.10` is newer than `1.9`. */
export function newestVersion(versions: string[]): string | undefined {
  return versions.toSorted((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1)
}

/** Replace `__MSG_key__`, in the language the extension says is its default. */
export function resolveExtensionText(text: string, versionDir: string, defaultLocale: unknown): string {
  if (!text.includes('__MSG_'))
    return text
  const locales = [typeof defaultLocale === 'string' ? path.basename(defaultLocale) : '', 'en', 'en_US'].filter(Boolean)
  for (const locale of locales) {
    let messages: Map<string, string>
    try {
      const raw = safeReadFile(path.join(versionDir, '_locales', locale, 'messages.json'))
      if (!raw)
        continue
      // Chromium matches message names without regard to case.
      messages = new Map(Object.entries(JSON.parse(raw) as Record<string, { message?: string }>)
        .map(([key, value]) => [key.toLowerCase(), value?.message ?? '']))
    }
    catch {
      continue
    }
    const resolved = text.replace(/__MSG_(\w+)__/g, (whole, key: string) => messages.get(key.toLowerCase()) || whole)
    if (!resolved.includes('__MSG_'))
      return resolved
  }
  return text
}

export function detectBrowserProfiles(): BrowserProfile[] {
  const profiles: BrowserProfile[] = []

  for (const { browser, icon, base, externalCache } of chromiumRoots()) {
    if (!pathExists(base)) continue
    for (const profile of findChromeProfiles(base))
      profiles.push(chromiumProfile(browser, icon, profile, externalCache))
  }

  // Firefox & Gecko-based browsers (Zen on macOS)
  for (const { browser, icon, profilesDir, cacheDir } of firefoxRoots()) {
    if (!pathExists(profilesDir)) continue
    for (const profile of safeReadDir(profilesDir)) {
      const profilePath = path.join(profilesDir, profile)
      // On Linux `~/.mozilla/firefox` also holds `profiles.ini` and `Crash Reports`;
      // only real profile directories contain places.sqlite, cookies.sqlite, or cache2.
      if (IS_LINUX && !pathExists(path.join(profilePath, 'places.sqlite')) && !pathExists(path.join(profilePath, 'prefs.js')))
        continue
      profiles.push({
        browser,
        browserIcon: icon,
        profilePath,
        sharedCachePaths: cacheDir ? [cacheDir] : [],
        cachePaths: [
          path.join(profilePath, 'cache2'),
          path.join(profilePath, 'OfflineCache'),
          path.join(profilePath, 'startupCache'),
        ],
        cookiePaths: [path.join(profilePath, 'cookies.sqlite')],
        historyPaths: [path.join(profilePath, 'places.sqlite')],
        serviceWorkerPaths: geckoServiceWorkerPaths(profilePath),
        localStoragePaths: [path.join(profilePath, 'webappsstore.sqlite'), ...geckoLocalStoragePaths(profilePath)],
      })
    }
  }

  // Safari (macOS only)
  if (IS_MACOS) {
    const safariPath = path.join(HOME, 'Library/Safari')
    // Safari is sandboxed on current macOS, so its cookies and cache are here.
    const safariData = path.join(HOME, 'Library/Containers/com.apple.Safari/Data/Library')
    if (pathExists(safariPath)) {
      profiles.push({
        browser: 'Safari',
        browserIcon: 'i-f7-compass-fill',
        profilePath: safariPath,
        sharedCachePaths: [],
        cachePaths: [
          path.join(safariData, 'Caches/com.apple.Safari'),
          path.join(HOME, 'Library/Caches/com.apple.Safari'),
          path.join(HOME, 'Library/Caches/com.apple.Safari.SafeBrowsing'),
          path.join(HOME, 'Library/Caches/com.apple.WebKit.WebContent'),
          path.join(HOME, 'Library/Caches/com.apple.WebKit.Networking'),
        ],
        cookiePaths: [path.join(safariData, 'Cookies/Cookies.binarycookies'), path.join(HOME, 'Library/Cookies/com.apple.Safari.cookies')],
        historyPaths: [path.join(safariPath, 'History.db')],
        // Not `WebsiteData` itself: LocalStorage and IndexedDB sit beside these.
        serviceWorkerPaths: ['ServiceWorkers', 'CacheStorage'].map(name => path.join(HOME, 'Library/WebKit/com.apple.Safari/WebsiteData', name)),
        localStoragePaths: [path.join(safariPath, 'LocalStorage')],
      })
    }
  }

  return profiles
}

/**
 * Scan Chrome extensions from all detected Chrome-based profiles
 */
export function scanChromeExtensions(): ExtensionInfo[] {
  const extensions: ExtensionInfo[] = []

  for (const { base, browser, icon } of chromiumRoots()) {
    if (!pathExists(base)) continue
    for (const profile of findChromeProfiles(base)) {
      const extDir = path.join(profile, 'Extensions')
      if (!pathExists(extDir))
        continue

      for (const extId of safeReadDir(extDir)) {
        const extPath = path.join(extDir, extId)
        try {
          const versions = safeReadDir(extPath).filter(v => !v.startsWith('.'))
          if (versions.length === 0)
            continue
          const latestVer = newestVersion(versions)!
          const manifestRaw = safeReadFile(path.join(extPath, latestVer, 'manifest.json'))
          if (!manifestRaw)
            continue
          const manifest = JSON.parse(manifestRaw)
          // Resolve __MSG_*__ i18n placeholders from _locales
          const versionDir = path.join(extPath, latestVer)
          let name = resolveExtensionText(manifest.name || extId, versionDir, manifest.default_locale)
          let description = resolveExtensionText(manifest.description || '', versionDir, manifest.default_locale)
          // Still unresolved? Use extension ID as name
          if (name.includes('__MSG_')) name = extId
          if (description.includes('__MSG_')) description = ''
          extensions.push({
            // The profile is part of the id: the same extension in two profiles
            // is two installs, and removing one must not take the other.
            id: `${browser.toLowerCase()}-${path.basename(profile)}-${extId}`,
            profile: path.basename(profile),
            name,
            version: manifest.version || latestVer,
            description: description.slice(0, 120),
            browser,
            browserIcon: icon,
            extId,
            permissions: manifest.permissions?.length || 0,
            hostPermissions: manifest.host_permissions?.length || 0,
            path: extPath,
          })
        }
        catch { /* skip broken extensions */ }
      }
    }
  }

  return extensions
}

/**
 * Scan Firefox extensions
 */
export function scanFirefoxExtensions(): ExtensionInfo[] {
  const extensions: ExtensionInfo[] = []

  for (const { browser, icon, profilesDir } of firefoxRoots()) {
    if (!pathExists(profilesDir)) continue
    for (const profile of safeReadDir(profilesDir)) {
      // Check all profile directories that contain extensions.json, not just .default
      const extFile = path.join(profilesDir, profile, 'extensions.json')
      if (!pathExists(extFile))
        continue

      const raw = safeReadFile(extFile)
      if (!raw)
        continue

      try {
        const data = JSON.parse(raw)
        for (const addon of (data.addons || [])) {
          if (addon.type !== 'extension')
            continue
          // Firefox lists the add-ons it ships with beside the ones a person
          // installed. Those have no file in the profile, so nothing to remove.
          if (addon.location && addon.location !== 'app-profile')
            continue
          extensions.push({
            id: `${browser.toLowerCase()}-${profile}-${addon.id}`,
            profile,
            name: addon.defaultLocale?.name || addon.id,
            version: addon.version || '-',
            description: (addon.defaultLocale?.description || '').slice(0, 120),
            browser,
            browserIcon: icon,
            extId: addon.id,
            permissions: 0,
            hostPermissions: 0,
            path: path.join(profilesDir, profile, 'extensions', `${addon.id}.xpi`),
          })
        }
      }
      catch { /* skip broken profile */ }
    }
  }

  return extensions
}

/**
 * Get all browser extensions across all browsers
 */
/**
 * Get all browser extensions across all browsers.
 * Note: scanChromeExtensions covers Chrome, Edge, Brave, and Arc (all Chromium-based).
 */
export function getAllExtensions(): ExtensionInfo[] {
  return [...scanChromeExtensions(), ...scanFirefoxExtensions()]
}

export interface ExtensionInfo {
  id: string
  /** The browser profile this copy is installed in. */
  profile: string
  name: string
  version: string
  description: string
  browser: string
  browserIcon: string
  extId: string
  permissions: number
  hostPermissions: number
  path: string
}

// Helper: find Chrome-style profile directories
function findChromeProfiles(basePath: string): string[] {
  const profiles: string[] = []

  // Default profile
  const defaultProfile = path.join(basePath, 'Default')
  if (pathExists(defaultProfile))
    profiles.push(defaultProfile)

  // Numbered profiles (Profile 1, Profile 2, etc.)
  for (const entry of safeReadDir(basePath)) {
    if (entry.startsWith('Profile '))
      profiles.push(path.join(basePath, entry))
  }

  return profiles
}

/** Process names to check before touching a browser's profile (macOS). */
const BROWSER_PROCESSES: Record<string, string[]> = {
  Chrome: ['Google Chrome'],
  Safari: ['Safari'],
  Firefox: ['firefox'],
  Zen: ['zen', 'zen-bin'],
  Edge: ['Microsoft Edge'],
  Brave: ['Brave Browser'],
  Arc: ['Arc'],
  Dia: ['Dia'],
  Vivaldi: ['Vivaldi'],
  Opera: ['Opera'],
}

/** Linux executable names as reported by `ps -A -o comm=`. */
const LINUX_BROWSER_PROCESSES: Record<string, string[]> = {
  Chrome: ['chrome', 'google-chrome'],
  Chromium: ['chromium', 'chromium-browser'],
  Firefox: ['firefox', 'firefox-bin'],
  Edge: ['msedge', 'microsoft-edge'],
  Brave: ['brave', 'brave-browser'],
  Vivaldi: ['vivaldi', 'vivaldi-bin'],
  Opera: ['opera'],
}

/** The same browsers, by the image name Windows reports for them. */
const WINDOWS_BROWSER_PROCESSES: Record<string, string[]> = {
  Chrome: ['chrome.exe'],
  Firefox: ['firefox.exe'],
  Edge: ['msedge.exe'],
  Brave: ['brave.exe'],
  Opera: ['opera.exe'],
  Vivaldi: ['vivaldi.exe'],
}

/**
 * Returned in place of a browser name when the probe could not answer.
 *
 * Not a browser, and deliberately unspellable as one. `blockedByRunningBrowser`
 * treats its presence as "every browser might be open", which is the only safe
 * reading: this gate exists because writing into a live profile corrupts it,
 * and a gate that cannot see has to refuse rather than wave things through.
 */
export const BROWSER_PROBE_FAILED = '\u0000probe-failed'

/**
 * Which browsers are running right now, by the display name the rest of this
 * package uses.
 *
 * Both the privacy clean and the extension remover check this first: writing
 * into a live browser profile does not clear or uninstall anything, it corrupts
 * the profile, and the damage only shows up at the next launch.
 */
export async function runningBrowsers(): Promise<string[]> {
  const names = await processNames()

  // The probe could not answer. Say so rather than returning an empty list,
  // which reads identically to "nothing is open" and is how this gate used to
  // fail open: `pgrep` exits 1 when it matches nothing and 127 when it is not
  // there, and both produced empty output. On Windows there is no `pgrep` at
  // all, so every clean would have been permitted against a live profile.
  if (names === null)
    return [BROWSER_PROBE_FAILED]

  const table = IS_WINDOWS
    ? WINDOWS_BROWSER_PROCESSES
    : IS_LINUX
      ? LINUX_BROWSER_PROCESSES
      : BROWSER_PROCESSES
  const running: string[] = []

  for (const [browser, processes] of Object.entries(table)) {
    // Exact match on the executable name, so "Google Chrome" cannot be matched
    // by "Google Chrome Helper" and report a browser that is not open.
    if (processes.some(name => names.has(name.toLowerCase())))
      running.push(browser)
  }

  return running
}

/**
 * Every running process's executable name, lowercased, or null if the list
 * could not be obtained.
 *
 * One spawn for the whole sweep rather than one per browser, and spawned
 * directly rather than through `exec`, which wraps everything in `sh -c` —
 * absent on Windows, and the reason this check silently permitted every clean
 * there.
 */
async function processNames(): Promise<Set<string> | null> {
  // `tasklist` lives in System32 and is always present; `ps` is in the POSIX
  // base. Neither needs a shell.
  const argv = IS_WINDOWS
    ? ['tasklist.exe', '/FO', 'CSV', '/NH']
    : ['ps', '-A', '-o', 'comm=']

  const { ok, stdout } = await execFile(argv, { timeout: 5000 })
  if (!ok || !stdout)
    return null

  const names = new Set<string>()
  for (const line of stdout.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    // tasklist CSV quotes every field, and the image name is the first.
    // `ps -o comm=` prints a path on macOS, so only the last segment is the
    // executable name.
    const value = IS_WINDOWS
      ? trimmed.split('","')[0].replace(/^"/, '')
      : trimmed.split('/').pop() || trimmed
    names.add(value.toLowerCase())
  }
  return names
}

/**
 * Why a browser's data cannot be touched right now, or null if it can.
 *
 * Shared by the privacy clean and the extension remover because both enforce
 * the same rule for the same reason, and a rule enforced twice is a rule that
 * drifts. Takes the running set rather than looking it up, so one process
 * probe covers a whole batch and the decision itself is testable without a
 * browser open.
 */
export function blockedByRunningBrowser(browser: string, running: Iterable<string>, action: 'clear' | 'remove'): string | null {
  for (const open of running) {
    // The probe failed, so nothing can be ruled out. Refusing is the only
    // honest answer: the whole point of this check is that writing into a live
    // profile corrupts it, and silence is not evidence that none is open.
    if (open === BROWSER_PROBE_FAILED) {
      return action === 'clear'
        ? 'Could not tell whether a browser is open, so this was not cleared. A live profile would be corrupted.'
        : 'Could not tell whether a browser is open, so nothing was removed. A live profile would be corrupted.'
    }

    if (open !== browser)
      continue

    return action === 'clear'
      ? `Quit ${browser} first. Writing to a live profile corrupts it.`
      : `Quit ${browser} first. Removing an extension from a live profile corrupts it.`
  }

  return null
}
