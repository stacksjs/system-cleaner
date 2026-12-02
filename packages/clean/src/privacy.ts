import * as fs from 'node:fs'
import * as path from 'node:path'
import { Database } from 'bun:sqlite'
import process from 'node:process'
import { HOME, formatBytes, isWindows, pathExists, safeStat, sizeOfTreeAsync } from '@system-cleaner/core'
import { blockedByRunningBrowser, detectBrowserProfiles, runningBrowsers } from './browser'

/**
 * Per-browser privacy data — the feature CCleaner is actually known for.
 *
 * The app already cleaned browser *caches*: `CLEAN_TARGETS` carries a cache
 * entry per browser and nothing else. Cookies, history, downloads, sessions
 * and autofill were unreachable, even though `detectBrowserProfiles()` had
 * been mapping their paths the whole time.
 *
 * Two rules run through this file, and they are what make the feature usable
 * rather than frightening:
 *
 *   1. **Never write to a live profile.** Chromium and Firefox keep their
 *      SQLite databases open with WAL journals. Deleting one under a running
 *      browser does not "clear history", it corrupts a profile — and the
 *      damage shows up on the next launch, long after anyone would connect it
 *      to this app. Every clean checks for the browser first and refuses.
 *   2. **Cookies are keepable.** Clearing every cookie logs you out of
 *      everything, which is why people leave the box unticked forever. With a
 *      keep-list the rows for those domains survive, so the action is one
 *      someone will actually run.
 */
export type PrivacyKind
  = | 'cache'
    | 'cookies'
    | 'history'
    | 'downloads'
    | 'sessions'
    | 'local-storage'
    | 'service-workers'
    | 'autofill'
    | 'system'

/** How a kind is removed. */
export type PrivacyStrategy = 'delete-paths' | 'sqlite-rows'

export interface PrivacyItem {
  id: string
  browser: string
  browserIcon: string
  /** `Default`, `Profile 1`, … — empty for browsers with a single profile. */
  profile: string
  profilePath: string
  kind: PrivacyKind
  label: string
  description: string
  strategy: PrivacyStrategy
  paths: string[]
  sizeBytes: number
  sizeFormatted: string
  /**
   * True when clearing this costs the user something they will notice — being
   * logged out, losing open tabs. `Select safe` leaves these alone.
   */
  sensitive: boolean
  /** True when a keep-list applies to this item. */
  keepable: boolean
}

const PRIVACY_DIR_DEADLINE_MS = 2_000
const PRIVACY_SYNC_DEADLINE_MS = 500
const PRIVACY_SYNC_MAX_DEPTH = 6

function sizeOfPaths(paths: string[]): number {
  let total = 0
  const deadline = Date.now() + PRIVACY_SYNC_DEADLINE_MS
  for (const p of paths) {
    if (Date.now() > deadline)
      break
    const stat = safeStat(p)
    if (!stat)
      continue
    total += stat.isDirectory() ? shallowDirSize(p, 0, deadline) : stat.size
  }
  return total
}

function shallowDirSize(dir: string, depth = 0, deadline = Date.now() + PRIVACY_SYNC_DEADLINE_MS): number {
  if (depth > PRIVACY_SYNC_MAX_DEPTH || Date.now() > deadline)
    return 0
  let total = 0
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  }
  catch {
    return 0
  }

  for (const entry of entries) {
    if (Date.now() > deadline)
      break
    if (entry.isSymbolicLink())
      continue
    const full = path.join(dir, entry.name)
    try {
      if (entry.isDirectory())
        total += shallowDirSize(full, depth + 1, deadline)
      else if (entry.isFile())
        total += fs.statSync(full).size
    }
    catch {
      // Unreadable entries contribute nothing rather than failing the scan.
    }
  }

  return total
}

async function sizeOfPathsAsync(paths: string[]): Promise<number> {
  let total = 0
  for (const p of paths) {
    try {
      const stat = await fs.promises.lstat(p)
      if (stat.isSymbolicLink()) continue
      total += stat.isDirectory()
        ? await sizeOfTreeAsync(p, { deadline: Date.now() + PRIVACY_DIR_DEADLINE_MS })
        : stat.size
    }
    catch {
      // Unreadable or vanished entries contribute nothing.
    }
  }
  return total
}

/** Chromium keeps history, downloads and search terms in one `History` db. */
const CHROMIUM_HISTORY_TABLES = ['urls', 'visits', 'visit_source', 'keyword_search_terms', 'segments', 'segment_usage']
const CHROMIUM_DOWNLOAD_TABLES = ['downloads', 'downloads_url_chains', 'downloads_slices']
const FIREFOX_HISTORY_TABLES = ['moz_historyvisits', 'moz_places', 'moz_inputhistory']
const SAFARI_HISTORY_TABLES = ['history_visits', 'history_items', 'history_tombstones']

function isFirefox(browser: string): boolean {
  return browser === 'Firefox'
}

function isSafari(browser: string): boolean {
  return browser === 'Safari'
}

function escapeLike(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_')
}

/**
 * The SQL that decides which cookies survive a clear.
 *
 * Exported because it is the one piece of this file where a mistake is
 * expensive in both directions: too loose and a clear leaves tracking cookies
 * behind, too tight and it signs you out of the sites you explicitly asked to
 * keep. `tests/privacy-keep-list.test.ts` runs it against a real database.
 *
 * A cookie for `github.com` is stored under `github.com` or `.github.com`, and
 * its subdomains under `.gist.github.com` — so an entry has to match a suffix,
 * not a string.
 */
export function buildKeepClause(hostColumn: string, domains: string[]): { clause: string, params: string[] } {
  const clause = domains
    .map(() => `(${hostColumn} = ? OR ${hostColumn} LIKE ? ESCAPE '\\' OR ${hostColumn} LIKE ? ESCAPE '\\')`)
    .join(' OR ')

  const params: string[] = []
  for (const domain of domains) {
    const escaped = escapeLike(domain)
    params.push(domain, `%.${escaped}`, `.${escaped}`)
  }

  return { clause, params }
}

/**
 * Everything on this Mac that a privacy clean can address.
 *
 * Items with no data on disk are dropped: a row for a browser profile that has
 * never stored a cookie is a checkbox that can only ever free zero bytes.
 */
/** `%APPDATA%`, read from the environment because folder redirection moves it. */
function roamingAppData(): string {
  return process.env.APPDATA || path.win32.join(HOME, 'AppData', 'Roaming')
}

/** One system privacy item, before anything checks whether it is on disk. */
export interface SystemPrivacyDefinition {
  id: string
  label: string
  description: string
  paths: string[]
  sensitive: boolean
}

/**
 * The system items this platform has, independent of what exists on this
 * machine.
 *
 * Separate from `scanPrivacyItems`, which filters to paths that are actually
 * present. That filter is right for the UI and useless for checking the
 * platform logic: on a Linux runner none of the macOS paths exist, so the
 * filtered list is empty and a test over it passes or fails for reasons that
 * have nothing to do with the code.
 */
export function systemPrivacyDefinitions(): SystemPrivacyDefinition[] {
  return [
    ...(isWindows
      ? [
          {
            id: 'recent-items',
            label: 'Recent items',
            description: 'The shortcuts Windows keeps for every file you have opened recently',
            paths: [path.win32.join(roamingAppData(), 'Microsoft', 'Windows', 'Recent')],
            sensitive: false,
          },
          {
            id: 'shell-history',
            label: 'Shell history',
            description: 'Every command typed into a terminal, including any with a secret in it',
            paths: [
              // PSReadLine keeps PowerShell's history in plain text, forever,
              // across sessions - the Windows equivalent of .zsh_history and
              // just as likely to hold a pasted token.
              path.win32.join(roamingAppData(), 'Microsoft', 'Windows', 'PowerShell', 'PSReadLine', 'ConsoleHost_history.txt'),
              // A machine with Git Bash or WSL has these too.
              path.join(HOME, '.bash_history'),
              path.join(HOME, '.zsh_history'),
            ],
            sensitive: true,
          },
          // No `quarantine-log`. Windows records a download's origin in a
          // Zone.Identifier stream on each file rather than in one log, so
          // there is nothing here to clear - and inventing a path that cleared
          // something else would be worse than the gap.
        ]
      : [
          {
            id: 'recent-items',
            label: 'Recent items',
            description: 'The recent documents, applications and servers lists across the system',
            paths: [path.join(HOME, 'Library/Application Support/com.apple.sharedfilelist')],
            sensitive: false,
          },
          {
            id: 'quarantine-log',
            label: 'Download log',
            description: 'The record macOS keeps of every file downloaded, and the URL it came from',
            paths: [
              path.join(HOME, 'Library/Preferences/com.apple.LaunchServices.QuarantineEventsV2'),
              path.join(HOME, 'Library/Preferences/com.apple.LaunchServices.QuarantineEventsV2-shm'),
              path.join(HOME, 'Library/Preferences/com.apple.LaunchServices.QuarantineEventsV2-wal'),
            ],
            sensitive: false,
          },
          {
            id: 'shell-history',
            label: 'Shell history',
            description: 'Every command typed into a terminal, including any with a secret in it',
            paths: [
              path.join(HOME, '.zsh_history'),
              path.join(HOME, '.bash_history'),
            ],
            sensitive: true,
          },
        ]),
  ]
}

function collectPrivacyCandidates(): Array<Omit<PrivacyItem, 'sizeBytes' | 'sizeFormatted'>> {
  const items: Array<Omit<PrivacyItem, 'sizeBytes' | 'sizeFormatted'>> = []

  for (const profile of detectBrowserProfiles()) {
    const profileName = profile.browser === 'Safari' ? '' : path.basename(profile.profilePath)
    const key = `${profile.browser.toLowerCase()}:${profileName || 'default'}`
    const firefox = isFirefox(profile.browser)

    const historyDb = profile.historyPaths[0]
    const cookieDb = profile.cookiePaths[0]
    const autofillDb = firefox
      ? path.join(profile.profilePath, 'formhistory.sqlite')
      : path.join(profile.profilePath, 'Web Data')
    const sessionPaths = firefox
      ? [path.join(profile.profilePath, 'sessionstore-backups')]
      : [path.join(profile.profilePath, 'Sessions')]

    const candidates: Array<Omit<PrivacyItem, 'id' | 'browser' | 'browserIcon' | 'profile' | 'profilePath' | 'sizeBytes' | 'sizeFormatted'>> = [
      {
        kind: 'cache',
        label: 'Cache',
        description: 'Images, scripts and pages the browser stored to load sites faster',
        strategy: 'delete-paths',
        paths: profile.cachePaths,
        sensitive: false,
        keepable: false,
      },
      {
        kind: 'history',
        label: 'Browsing history',
        description: 'Every page visited, and what was typed into the address bar',
        strategy: 'sqlite-rows',
        paths: historyDb ? [historyDb] : [],
        sensitive: false,
        keepable: false,
      },
      {
        kind: 'downloads',
        label: 'Download history',
        description: 'The list of downloaded files. The files themselves are untouched',
        strategy: 'sqlite-rows',
        paths: historyDb ? [historyDb] : [],
        sensitive: false,
        keepable: false,
      },
      {
        kind: 'cookies',
        label: 'Cookies',
        description: 'Site logins and tracking identifiers. Keep-listed sites survive',
        strategy: profile.browser === 'Safari' ? 'delete-paths' : 'sqlite-rows',
        paths: cookieDb ? [cookieDb] : [],
        sensitive: true,
        keepable: profile.browser !== 'Safari',
      },
      {
        kind: 'sessions',
        label: 'Open tabs & session',
        description: 'The tabs the browser would restore on next launch',
        strategy: 'delete-paths',
        paths: sessionPaths,
        sensitive: true,
        keepable: false,
      },
      {
        kind: 'local-storage',
        label: 'Local storage',
        description: 'Data sites saved in your browser, including some logins',
        strategy: 'delete-paths',
        paths: profile.localStoragePaths,
        sensitive: true,
        keepable: false,
      },
      {
        kind: 'service-workers',
        label: 'Service workers',
        description: 'Offline copies of sites and their background scripts',
        strategy: 'delete-paths',
        paths: profile.serviceWorkerPaths,
        sensitive: false,
        keepable: false,
      },
      {
        kind: 'autofill',
        label: 'Form autofill',
        description: 'Saved addresses, phone numbers and form entries. Not passwords',
        strategy: 'sqlite-rows',
        paths: [autofillDb],
        sensitive: true,
        keepable: false,
      },
    ]

    for (const candidate of candidates) {
      const present = candidate.paths.filter(p => pathExists(p))
      if (present.length === 0)
        continue
      items.push({
        id: `${key}:${candidate.kind}`,
        browser: profile.browser,
        browserIcon: profile.browserIcon,
        profile: profileName,
        profilePath: profile.profilePath,
        ...candidate,
        paths: present,
      })
    }
  }

  for (const definition of systemPrivacyDefinitions()) {
    const present = definition.paths.filter(p => pathExists(p))
    if (present.length === 0)
      continue
    items.push({
      id: `${isWindows ? 'windows' : 'macos'}::${definition.id}`,
      browser: isWindows ? 'Windows' : 'macOS',
      browserIcon: 'i-f7-desktopcomputer',
      profile: '',
      profilePath: HOME,
      kind: 'system',
      label: definition.label,
      description: definition.description,
      strategy: 'delete-paths',
      paths: present,
      sensitive: definition.sensitive,
      keepable: false,
    })
  }

  return items
}

export function scanPrivacyItems(): PrivacyItem[] {
  return collectPrivacyCandidates().map((candidate) => {
    const sizeBytes = sizeOfPaths(candidate.paths)
    return {
      ...candidate,
      sizeBytes,
      sizeFormatted: formatBytes(sizeBytes),
    }
  })
}

/**
 * Non-blocking version of {@link scanPrivacyItems} for HTTP routes and
 * background jobs: measures directories asynchronously with a bounded
 * per-directory deadline so large Chromium profiles never stall the event loop.
 */
export async function scanPrivacyItemsAsync(): Promise<PrivacyItem[]> {
  const candidates = collectPrivacyCandidates()
  const items: PrivacyItem[] = []
  const BATCH = 8

  for (let i = 0; i < candidates.length; i += BATCH) {
    const sized = await Promise.all(candidates.slice(i, i + BATCH).map(async (item) => {
      const sizeBytes = await sizeOfPathsAsync(item.paths)
      return {
        ...item,
        sizeBytes,
        sizeFormatted: formatBytes(sizeBytes),
      }
    }))
    items.push(...sized)
  }

  return items
}

export interface PrivacyCleanOptions {
  /** Cookie domains to keep. `github.com` also keeps `www.github.com`. */
  keepDomains?: string[]
}

export interface PrivacyCleanOutcome {
  cleaned: string[]
  skipped: Array<{ id: string, reason: string }>
  errors: Array<{ id: string, error: string }>
  freedBytes: number
  freedFormatted: string
  keptCookies: number
}

/**
 * Clear the selected privacy items.
 *
 * Anything belonging to a running browser is skipped rather than attempted —
 * see the note at the top of this file.
 */
export async function cleanPrivacyItems(
  ids: string[],
  options: PrivacyCleanOptions = {},
): Promise<PrivacyCleanOutcome> {
  const wanted = new Set(ids)
  const items = (await scanPrivacyItemsAsync()).filter(item => wanted.has(item.id))
  const busy = new Set(await runningBrowsers())
  const keepDomains = (options.keepDomains ?? []).map(d => d.trim().toLowerCase()).filter(Boolean)

  const outcome: PrivacyCleanOutcome = {
    cleaned: [],
    skipped: [],
    errors: [],
    freedBytes: 0,
    freedFormatted: '0 B',
    keptCookies: 0,
  }

  for (const item of items) {
    const blocked = item.kind === 'system' ? null : blockedByRunningBrowser(item.browser, busy, 'clear')
    if (blocked) {
      outcome.skipped.push({ id: item.id, reason: blocked })
      continue
    }

    const before = item.sizeBytes

    try {
      if (item.strategy === 'sqlite-rows') {
        const kept = clearSqliteRows(item, keepDomains)
        outcome.keptCookies += kept
      }
      else {
        await Promise.all(item.paths.map(target => fs.promises.rm(target, { recursive: true, force: true })))
      }

      const after = await sizeOfPathsAsync(item.paths)
      outcome.freedBytes += Math.max(0, before - after)
      outcome.cleaned.push(item.id)
    }
    catch (err) {
      outcome.errors.push({ id: item.id, error: err instanceof Error ? err.message : String(err) })
    }
  }

  outcome.freedFormatted = formatBytes(outcome.freedBytes)
  return outcome
}

/**
 * Delete the rows one kind owns, leaving the database itself in place.
 *
 * Row-level rather than deleting the file, because these databases hold more
 * than one kind: Chromium's `History` is history *and* downloads *and* typed
 * search terms, so removing the file to clear a download list would take the
 * other two with it. `VACUUM` afterwards is what actually returns the pages to
 * the filesystem — without it the file keeps its size and the UI reports that
 * nothing was freed.
 */
function clearSqliteRows(item: PrivacyItem, keepDomains: string[]): number {
  const file = item.paths[0]
  if (!file || !pathExists(file))
    return 0

  const firefox = isFirefox(item.browser)
  const db = new Database(file, { readwrite: true })
  let kept = 0

  try {
    if (item.kind === 'cookies') {
      const table = firefox ? 'moz_cookies' : 'cookies'
      const hostColumn = firefox ? 'host' : 'host_key'

      if (keepDomains.length === 0) {
        db.run(`DELETE FROM ${table}`)
      }
      else {
        const { clause, params } = buildKeepClause(hostColumn, keepDomains)
        kept = Number((db.query(`SELECT COUNT(*) AS n FROM ${table} WHERE ${clause}`).get(...params) as { n: number } | null)?.n ?? 0)
        db.run(`DELETE FROM ${table} WHERE NOT (${clause})`, params)
      }
    }
    else if (item.kind === 'downloads' && firefox) {
      // Scope to download annotations only so Firefox bookmark annotations survive.
      try {
        db.run(`DELETE FROM moz_annos WHERE anno_attribute_id IN (SELECT id FROM moz_anno_attributes WHERE name LIKE 'downloads/%')`)
      }
      catch {
        // Older or clean Firefox profiles may not have moz_annos / moz_anno_attributes yet.
      }
    }
    else {
      const safari = isSafari(item.browser)
      const tables = item.kind === 'history'
        ? (safari ? SAFARI_HISTORY_TABLES : firefox ? FIREFOX_HISTORY_TABLES : CHROMIUM_HISTORY_TABLES)
        : item.kind === 'downloads'
          ? (safari ? [] : CHROMIUM_DOWNLOAD_TABLES)
          : (firefox ? ['moz_formhistory'] : safari ? [] : ['autofill', 'autofill_profiles', 'autofill_profile_emails', 'autofill_profile_phones', 'autofill_profile_names'])

      for (const table of tables) {
        try {
          db.run(`DELETE FROM ${table}`)
        }
        catch {
          // Schemas differ across browser versions, and a table that is not
          // there is not an error — Chrome dropped `segment_usage` at one
          // point and Firefox's `moz_annos` only exists once something has
          // been downloaded.
        }
      }
    }

    db.run('VACUUM')
  }
  finally {
    db.close()
  }

  return kept
}

/**
 * Count the cookies a keep-list would preserve, without deleting anything.
 *
 * The keep-list is only trustworthy if you can see it working before you press
 * the button.
 */
export function previewKeptCookies(keepDomains: string[]): number {
  const normalized = keepDomains.map(d => d.trim().toLowerCase()).filter(Boolean)
  if (normalized.length === 0)
    return 0

  let kept = 0

  for (const profile of detectBrowserProfiles()) {
    if (isSafari(profile.browser))
      continue

    const file = profile.cookiePaths[0]
    if (!file || !pathExists(file))
      continue

    const firefox = isFirefox(profile.browser)
    const table = firefox ? 'moz_cookies' : 'cookies'
    const hostColumn = firefox ? 'host' : 'host_key'

    try {
      const db = new Database(file, { readonly: true })
      try {
        const { clause, params } = buildKeepClause(hostColumn, normalized)
        kept += Number((db.query(`SELECT COUNT(*) AS n FROM ${table} WHERE ${clause}`).get(...params) as { n: number } | null)?.n ?? 0)
      }
      finally {
        db.close()
      }
    }
    catch {
      // A locked or unreadable profile contributes nothing to the preview.
    }
  }

  return kept
}

/** Total bytes a privacy scan could reclaim, for the dashboard card. */
export async function privacyTotals(): Promise<{ items: number, sizeBytes: number, sizeFormatted: string }> {
  const items = scanPrivacyItems()
  const sizeBytes = items.reduce((sum, item) => sum + item.sizeBytes, 0)
  return { items: items.length, sizeBytes, sizeFormatted: formatBytes(sizeBytes) }
}
