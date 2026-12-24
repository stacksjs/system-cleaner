import * as fs from 'node:fs'
import * as path from 'node:path'
import { Database } from 'bun:sqlite'
import process from 'node:process'
import { HOME, formatBytes, isWindows, pathExists, safeReadDir, safeStat, sizeOfTreeAsync } from '@system-cleaner/core'
import { blockedByRunningBrowser, detectBrowserProfiles, isGeckoBrowser, runningBrowsers } from './browser'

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
/** Deleted with the history. The browser starts each one again when it next opens. */
const CHROMIUM_HISTORY_FILES = ['Shortcuts', 'Shortcuts-journal', 'Top Sites', 'Top Sites-journal', 'Visited Links', 'Network Action Predictor', 'Network Action Predictor-journal']
/** Addresses moved from the `autofill_profile` tables to `local_addresses`, and then to `addresses`. */
const CHROMIUM_AUTOFILL_TABLES = [
  'autofill',
  'autofill_profiles',
  'autofill_profile_emails',
  'autofill_profile_phones',
  'autofill_profile_names',
  'autofill_profile_addresses',
  'local_addresses',
  'local_addresses_type_tokens',
  'contact_info',
  'contact_info_type_tokens',
  'addresses',
  'address_type_tokens',
]
const CHROMIUM_DOWNLOAD_TABLES = ['downloads', 'downloads_url_chains', 'downloads_slices']
const FIREFOX_HISTORY_TABLES = ['moz_historyvisits', 'moz_inputhistory']

/**
 * `moz_places` holds the URL of every visited page *and* of every bookmark;
 * `moz_bookmarks` only points into it. Emptying the table left each bookmark
 * with a title and no address, so a history clear removes the pages nothing
 * else refers to and forgets the visits of the ones that stay.
 */
export function clearFirefoxPlaces(db: Database): void {
  const columns = new Set((db.query('PRAGMA table_info(moz_places)').all() as Array<{ name: string }>).map(row => row.name))
  if (columns.size === 0)
    return

  const has = (table: string): boolean =>
    db.query(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(table) !== null
  if (!has('moz_bookmarks'))
    throw new Error('This profile keeps its bookmarks somewhere unexpected, so its history was left alone.')

  const kept = ['SELECT fk FROM moz_bookmarks WHERE fk IS NOT NULL']
  if (has('moz_keywords'))
    kept.push('SELECT place_id FROM moz_keywords WHERE place_id IS NOT NULL')
  db.run(`DELETE FROM moz_places WHERE id NOT IN (${kept.join(' UNION ')})`)

  const reset = [
    columns.has('visit_count') ? 'visit_count = 0' : null,
    columns.has('last_visit_date') ? 'last_visit_date = NULL' : null,
    columns.has('typed') ? 'typed = 0' : null,
  ].filter(Boolean)
  if (reset.length > 0)
    db.run(`UPDATE moz_places SET ${reset.join(', ')}`)
}

const SAFARI_HISTORY_TABLES = ['history_visits', 'history_items', 'history_tombstones']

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

/** The recents lists inside the folder macOS keeps every shared file list in. */
export function recentItemLists(dir: string): string[] {
  return safeReadDir(dir).filter(name => name.includes('Recent')).map(name => path.join(dir, name))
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
            // Finder's sidebar favourites live in the same folder, so only the
            // lists named as recents are taken.
            paths: recentItemLists(path.join(HOME, 'Library/Application Support/com.apple.sharedfilelist')),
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
              // Terminal saves each window's commands here as well, so clearing
              // the two files above alone left a second copy of everything.
              path.join(HOME, '.zsh_sessions'),
              path.join(HOME, '.bash_sessions'),
              path.join(HOME, '.local/share/fish/fish_history'),
            ],
            sensitive: true,
          },
        ]),
  ]
}

function collectPrivacyCandidates(): Array<Omit<PrivacyItem, 'sizeBytes' | 'sizeFormatted'>> {
  const items: Array<Omit<PrivacyItem, 'sizeBytes' | 'sizeFormatted'>> = []

  const profiles = detectBrowserProfiles()
  const sharedSeen = new Set<string>()
  for (const profile of profiles) {
    const shared = profile.sharedCachePaths.filter(p => pathExists(p))
    if (shared.length > 0 && !sharedSeen.has(profile.browser)) {
      sharedSeen.add(profile.browser)
      items.push({
        id: `${profile.browser.toLowerCase()}::shared-cache`,
        browser: profile.browser,
        browserIcon: profile.browserIcon,
        profile: '',
        profilePath: shared[0],
        kind: 'cache',
        label: 'Shared cache',
        description: 'Files this browser stored to load sites faster, across all its profiles',
        strategy: 'delete-paths',
        paths: shared,
        sensitive: false,
        keepable: false,
      })
    }

    const profileName = profile.browser === 'Safari' ? '' : path.basename(profile.profilePath)
    const key = `${profile.browser.toLowerCase()}:${profileName || 'default'}`
    const firefox = isGeckoBrowser(profile.browser)

    const historyDb = profile.historyPaths[0]
    const cookieDb = profile.cookiePaths.find(p => pathExists(p))
    // Typed addresses and most-visited sites live in files beside `History`.
    const historyFiles = historyDb && pathExists(historyDb)
      ? [historyDb, ...(firefox || isSafari(profile.browser) ? [] : CHROMIUM_HISTORY_FILES.map(name => path.join(profile.profilePath, name)))]
      : []
    const autofillDb = firefox
      ? path.join(profile.profilePath, 'formhistory.sqlite')
      : path.join(profile.profilePath, 'Web Data')
    const sessionPaths = firefox
      // The backups are for a crash. A Firefox that was quit restores from the
      // `.jsonlz4` beside them, and this only runs while it is closed.
      ? ['sessionstore.jsonlz4', 'sessionstore-backups'].map(name => path.join(profile.profilePath, name))
      : ['Sessions', 'Sessions_Encrypted'].map(name => path.join(profile.profilePath, name))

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
        paths: historyFiles,
        sensitive: false,
        keepable: false,
      },
      {
        kind: 'downloads',
        label: 'Download history',
        description: 'The list of downloaded files. The files themselves are untouched',
        // Safari keeps this list in a file of its own, not in History.db.
        strategy: isSafari(profile.browser) ? 'delete-paths' : 'sqlite-rows',
        paths: isSafari(profile.browser)
          ? [path.join(profile.profilePath, 'Downloads.plist')]
          : historyDb ? [historyDb] : [],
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
  /** Paths the person marked as never-delete. An item touching one is skipped. */
  isProtected?: (target: string) => boolean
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

  const found = new Set(items.map(item => item.id))
  for (const id of wanted) {
    if (!found.has(id))
      outcome.skipped.push({ id, reason: 'Already gone. The list is out of date.' })
  }

  for (const item of items) {
    const blocked = item.kind === 'system' ? null : blockedByRunningBrowser(item.browser, busy, 'clear')
    if (blocked) {
      outcome.skipped.push({ id: item.id, reason: blocked })
      continue
    }

    if (options.isProtected && item.paths.some(options.isProtected)) {
      outcome.skipped.push({ id: item.id, reason: 'Protected in SystemCleaner' })
      continue
    }

    const before = item.sizeBytes

    try {
      if (item.strategy === 'sqlite-rows') {
        const kept = clearSqliteRows(item, keepDomains)
        outcome.keptCookies += kept
        // The first path is the database. Anything after it goes with its rows.
        await Promise.all(item.paths.slice(1).map(target => fs.promises.rm(target, { force: true })))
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

  const db = new Database(file, { readwrite: true })
  try {
    // One transaction, so a failure part-way leaves the profile as it was.
    const kept = db.transaction(() => clearDatabaseRows(db, item.kind, item.browser, keepDomains))()
    db.run('VACUUM')
    return kept
  }
  finally {
    db.close()
  }
}

/** A table this browser version does not have is not a failure; a locked or damaged one is. */
function isMissingTable(err: unknown): boolean {
  return err instanceof Error && /no such table/i.test(err.message)
}

/**
 * The deletes for one kind, against an already open database.
 *
 * Throws when none of the tables it knows are there: nothing was cleared, and
 * saying otherwise is how Zen's history was reported cleared for months.
 */
export function clearDatabaseRows(db: Database, kind: PrivacyKind, browser: string, keepDomains: string[] = []): number {
  const firefox = isGeckoBrowser(browser)
  let kept = 0

  if (kind === 'cookies') {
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
  else if (kind === 'downloads' && firefox) {
    // Scope to download annotations only so Firefox bookmark annotations survive.
    try {
      db.run(`DELETE FROM moz_annos WHERE anno_attribute_id IN (SELECT id FROM moz_anno_attributes WHERE name LIKE 'downloads/%')`)
    }
    catch (err) {
      // Older or clean Firefox profiles may not have moz_annos / moz_anno_attributes yet.
      if (!isMissingTable(err)) throw err
    }
  }
  else {
    const safari = isSafari(browser)
    const tables = kind === 'history'
      ? (safari ? SAFARI_HISTORY_TABLES : firefox ? FIREFOX_HISTORY_TABLES : CHROMIUM_HISTORY_TABLES)
      : kind === 'downloads'
        ? (safari ? [] : CHROMIUM_DOWNLOAD_TABLES)
        : (firefox ? ['moz_formhistory'] : safari ? [] : CHROMIUM_AUTOFILL_TABLES)

    let cleared = 0
    for (const table of tables) {
      try {
        db.run(`DELETE FROM ${table}`)
        cleared++
      }
      catch (err) {
        if (!isMissingTable(err)) throw err
        // Schemas differ across browser versions, and a table that is not
        // there is not an error — Chrome dropped `segment_usage` at one
        // point and Firefox's `moz_annos` only exists once something has
        // been downloaded.
      }
    }
    if (cleared === 0)
      throw new Error('Nothing here was in a format this app knows how to clear')
    if (kind === 'history' && firefox)
      clearFirefoxPlaces(db)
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

    const file = profile.cookiePaths.find(p => pathExists(p))
    if (!file || !pathExists(file))
      continue

    const firefox = isGeckoBrowser(profile.browser)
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
