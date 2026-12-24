import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'
import type { PathSafetyCheck } from './types'

/**
 * Windows compares paths without regard to case, and separates them with a
 * backslash. Both matter here: `isPathSafe` is the one gate every destructive
 * route passes through, and on Windows it had no opinion about either.
 */
const IS_WINDOWS = process.platform === 'win32'
const IS_CASE_INSENSITIVE = IS_WINDOWS || process.platform === 'darwin'

/**
 * True when `child` is `parent` or sits beneath it.
 *
 * A bare `startsWith` is not a containment test, and on a machine with two
 * accounts whose short names share a prefix it is a hole: with HOME
 * `/Users/glenn`, `/Users/glenn2/Documents` reads as inside your own home.
 * PROTECTED_PATHS only ever holds the current user's roots, so nothing behind
 * the boundary check refuses it - the sibling's entire home, Library and
 * Pictures all came back safe to delete. glenn/glenn2 and ci/ci-runner are
 * ordinary pairs, not contrivances.
 */
export function isWithin(child: string, parent: string): boolean {
  const c = forCompare(child)
  const p = trimTrailingSep(forCompare(parent))
  return c === p || c === p + path.sep || c.startsWith(p + path.sep)
}

/**
 * A path rewritten into the one spelling this filesystem compares by.
 *
 * On Windows that means folding case and folding `/` onto `\\`, because both
 * are separators there and `C:/Users/x` and `C:\\Users\\x` are the same
 * directory. Comparing a prefix built with `path.sep` against a path written
 * with forward slashes answered "not inside" for every input, which is how the
 * Windows CI leg found this.
 *
 * On macOS `/` is kept as the only separator (a backslash is a legal filename
 * character), while case folding is applied separately in safety comparisons
 * because default APFS volumes are case-insensitive.
 */
function forCompare(p: string): string {
  return IS_WINDOWS ? p.replace(/\//g, '\\').toLowerCase() : p
}

/** Case-folded spelling for safety checks on Windows and default APFS macOS. */
function forSafetyCompare(p: string): string {
  return IS_CASE_INSENSITIVE ? forCompare(p).toLowerCase() : forCompare(p)
}

/**
 * Drop trailing separators so a parent passed as `~/` behaves like `~`.
 *
 * Never shortens past a root: `/` becomes empty and `C:\\` becomes `C:`, and in
 * both cases the caller re-appends the separator, which lands back on the root
 * it started from.
 */
function trimTrailingSep(p: string): string {
  let end = p.length
  while (end > 1 && p[end - 1] === path.sep) end--
  return p.slice(0, end)
}

/** Path equality, as the running filesystem defines it for safety checks. */
function samePath(a: string, b: string): boolean {
  return trimTrailingSep(forSafetyCompare(a)) === trimTrailingSep(forSafetyCompare(b))
}

/** Containment check that folds case on Windows and macOS for safety gates. */
function isWithinCaseAware(child: string, parent: string): boolean {
  const c = forSafetyCompare(child)
  const p = trimTrailingSep(forSafetyCompare(parent))
  return c === p || c === p + path.sep || c.startsWith(p + path.sep)
}

/**
 * A path with Windows' alias spellings resolved away.
 *
 * Windows lets the same directory be named more than one way. The 8.3 short
 * name is the common one: `%TEMP%` on a GitHub runner is
 * `C:\\Users\\RUNNER~1\\AppData\\Local\\Temp` while `os.homedir()` is
 * `C:\\Users\\runneradmin`, and a string containment test between those two
 * correctly answers "not inside your home" about a directory that plainly is.
 * That refusal is the safe direction, and it still broke the single largest
 * Windows clean target.
 *
 * Resolving the nearest existing ancestor rather than the path itself, because
 * most of what this is asked about does not exist: nobody has all six browsers
 * and every toolchain, and `realpath` on a missing path throws. The tail is
 * reattached afterwards, so a target that is absent today is still judged
 * against the canonical spelling of the directory it would live in.
 *
 * POSIX is left alone. There are no alias spellings there, and `realpath`
 * would additionally resolve symlinks — which `isPathSafe` refuses separately
 * and on purpose.
 */
function canonical(resolvedPath: string): string {
  if (!IS_WINDOWS)
    return resolvedPath

  let head = resolvedPath
  const tail: string[] = []

  const realpathFn = fs.realpathSync.native ?? fs.realpathSync
  while (true) {
    try {
      return tail.length === 0 ? realpathFn(head) : path.join(realpathFn(head), ...tail)
    }
    catch {
      const parent = path.dirname(head)
      // A root that does not resolve: nothing further up to try.
      if (parent === head)
        return resolvedPath
      tail.unshift(path.basename(head))
      head = parent
    }
  }
}

/**
 * Split into segments on whichever separator this platform writes.
 *
 * Gated on the platform rather than always splitting on both: a backslash is
 * a legal character in a macOS filename, so splitting on it there would make
 * a file named `notes\.ssh` read as a path containing an `.ssh` segment. That
 * errs safe - it refuses rather than deletes - but it is still a wrong answer,
 * and the behaviour on macOS should not move at all.
 */
function segmentsOf(p: string): string[] {
  return IS_WINDOWS ? p.split(/[\\/]+/) : p.split('/')
}

export const HOME = os.homedir()
export const USERNAME = os.userInfo().username
export const UID = os.userInfo().uid

/**
 * HOME in the same spelling `canonical` produces, so the two can be compared.
 *
 * `HOME` itself stays exactly as `os.homedir()` reported it, because it is
 * public and half the app builds display paths out of it.
 */
const CANONICAL_HOME = canonical(HOME)

/**
 * True when a path is inside the current user's home directory.
 *
 * The containment test every destructive route depends on, with both sides
 * canonicalised first. Exported so callers outside this module get the alias
 * handling rather than reimplementing `isWithin(p, HOME)` without it.
 */
export function isWithinHome(target: string): boolean {
  return isWithin(canonical(path.resolve(target)), CANONICAL_HOME)
}

/**
 * The system roots, per platform.
 *
 * The POSIX list protected nothing on Windows: `/System` and `/usr` do not
 * exist there, so every one of these checks passed for any path, including
 * `C:\\Windows`. The Windows CI leg caught it on its first run
 * (stacksjs/system-cleaner#23).
 */
const SYSTEM_ROOTS: string[] = IS_WINDOWS
  ? (() => {
      const drive = process.env.SystemDrive || 'C:'
      const windir = process.env.SystemRoot || process.env.windir || `${drive}\\Windows`
      return [
        `${drive}\\`,
        windir,
        process.env.ProgramFiles || `${drive}\\Program Files`,
        process.env['ProgramFiles(x86)'] || `${drive}\\Program Files (x86)`,
        process.env.PROGRAMDATA || `${drive}\\ProgramData`,
        `${drive}\\Users`,
        // The AppData roots themselves. Individual app folders inside them are
        // the whole point of a cleaner; the roots are not.
        process.env.LOCALAPPDATA || path.win32.join(HOME, 'AppData', 'Local'),
        process.env.APPDATA || path.win32.join(HOME, 'AppData', 'Roaming'),
        path.win32.join(HOME, 'AppData'),
      ]
    })()
  : ['/', '/System', '/Library', '/Applications', '/Users', '/usr', '/bin', '/sbin', '/var', '/private', '/etc', '/tmp', '/proc', '/sys', '/dev', '/boot', '/lib', '/lib64', '/opt', '/run', '/srv', '/root']

/**
 * The user directories that hold work rather than disposable state.
 *
 * `Videos` is the Windows spelling of `Movies`; both are listed because the
 * set is checked against a resolved path and costs nothing to over-specify.
 */
const USER_ROOTS = ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Music', 'Movies', 'Videos', 'Applications', 'Library', '.ssh', '.gnupg', '.aws', '.kube', '.config']

/**
 * Folders inside `~/Library` that hold the only copy of something.
 *
 * Each is refused as a whole and still allowed item by item, because clearing
 * one app's leftovers out of `Application Support` is the job and clearing the
 * folder is losing every app's data at once. iCloud Drive is worse than that:
 * a delete there is synced to every other device.
 *
 * `Caches`, `Logs` and the other folders a clean empties are deliberately not
 * here.
 */
const LIBRARY_ROOTS = [
  'Accounts',
  'Application Scripts',
  'Application Support',
  'Application Support/AddressBook',
  'Application Support/MobileSync',
  'Calendars',
  'CloudStorage',
  'Containers',
  'Developer',
  'Group Containers',
  'Keychains',
  'LaunchAgents',
  'Mail',
  'Messages',
  'Mobile Documents',
  'Mobile Documents/com~apple~CloudDocs',
  'Photos',
  'Preferences',
  'Safari',
]

/** This app's own database, protected-path list and schedule. */
const OWN_DATA = path.join('Library', 'Application Support', 'SystemCleaner')

/**
 * Library packages Finder shows as one file.
 *
 * Refused at any depth: deleting something inside a Photos library corrupts
 * it, and Photos has its own way to remove a picture.
 */
const LIBRARY_PACKAGE = /\.(?:photoslibrary|musiclibrary|tvlibrary|photolibrary|aplibrary)$/i

// Directories that must never be deleted.
//
// Listed under both spellings of home where Windows has two: a short-name
// path reaching `~/.ssh` must hit the protected set, not slip past it because
// the string did not match.
const PROTECTED_PATHS = new Set([
  HOME,
  CANONICAL_HOME,
  ...USER_ROOTS.map(d => path.join(HOME, d)),
  ...USER_ROOTS.map(d => path.join(CANONICAL_HOME, d)),
  ...LIBRARY_ROOTS.map(d => path.join(HOME, 'Library', d)),
  ...SYSTEM_ROOTS,
])

// Path components that indicate sensitive data (matched as whole path segments)
const SENSITIVE_SEGMENTS = new Set([
  '.ssh',
  '.gnupg',
  '.gpg',
  'credentials',
  'secrets',
  '.aws',
  '.kube',
  'Keychains',
])

// Filenames that are sensitive (matched exactly against basename)
const SENSITIVE_FILES = new Set([
  '.env',
  'id_rsa',
  'id_dsa',
  'id_ecdsa',
  'id_ecdsa_sk',
  'id_ed25519',
  'id_ed25519_sk',
  '.netrc',
  '.pgpass',
  'known_hosts',
  'authorized_keys',
])

/**
 * Set membership, case-folded on case-insensitive filesystems (Windows and
 * default APFS macOS) so `~/.SSH/id_rsa` or `~/Library/keychains` cannot slip
 * past sensitive-segment protection.
 */
function matchesSensitive(set: Set<string>, segment: string): boolean {
  if (set.has(segment)) return true
  if (!IS_CASE_INSENSITIVE) return false
  const lower = segment.toLowerCase()
  for (const entry of set) {
    if (entry.toLowerCase() === lower) return true
  }
  return false
}

/** Resolve any symlinks in the parent directory while preserving the leaf name. */
function resolveParentRealpath(raw: string): string {
  const parent = path.dirname(raw)
  if (parent === raw) return raw
  try {
    return path.join(fs.realpathSync(parent), path.basename(raw))
  }
  catch {
    return raw
  }
}

/** Explicit cache subtrees under otherwise-sensitive dot-directories. */
const CLEANABLE_SENSITIVE_EXCEPTIONS = [
  path.join(HOME, '.kube', 'cache'),
  path.join(CANONICAL_HOME, '.kube', 'cache'),
  path.join(HOME, '.aws', 'cli', 'cache'),
  path.join(CANONICAL_HOME, '.aws', 'cli', 'cache'),
]

function isCleanableSensitiveException(candidate: string): boolean {
  return CLEANABLE_SENSITIVE_EXCEPTIONS.some(allowed => isWithinCaseAware(candidate, allowed))
}

function checkProtectedAndSensitive(candidate: string, allowSensitiveExceptions = false): PathSafetyCheck | null {
  for (const protectedPath of PROTECTED_PATHS) {
    if (samePath(candidate, protectedPath))
      return { safe: false, reason: `${path.basename(candidate) || candidate} is a protected directory` }
  }

  if (isWithinCaseAware(candidate, path.join(CANONICAL_HOME, OWN_DATA)))
    return { safe: false, reason: 'This is where SystemCleaner keeps its own settings' }

  if (allowSensitiveExceptions && isCleanableSensitiveException(candidate))
    return null

  const segments = segmentsOf(candidate)
  const library = segments.find(segment => LIBRARY_PACKAGE.test(segment))
  if (library)
    return { safe: false, reason: `${library} is a media library. Remove items from it in the app that owns it.` }

  for (const segment of segments) {
    if (matchesSensitive(SENSITIVE_SEGMENTS, segment)) {
      return { safe: false, reason: `Path contains sensitive directory: ${segment}` }
    }
  }
  const basename = segments[segments.length - 1]
  if (matchesSensitive(SENSITIVE_FILES, basename)) {
    return { safe: false, reason: `Path contains sensitive file: ${basename}` }
  }
  return null
}

/**
 * Check if a path is strictly beneath an external volume mount under `/Volumes/<vol>/...`.
 * Never matches `/Volumes` itself or a volume mount point root `/Volumes/<vol>`.
 * System bookkeeping roots on external volumes (Spotlight, fsevents, Trashes) are refused.
 */
const VOLUME_SYSTEM_ROOTS = new Set([
  '.spotlight-v100',
  '.fseventsd',
  '.trashes',
  '.documentrevisions-v100',
  '.temporaryitems',
  '.mobilebackups',
])

function isWithinExternalVolume(candidate: string): boolean {
  if (IS_WINDOWS) return false
  if (!isWithinCaseAware(candidate, '/Volumes') || samePath(candidate, '/Volumes'))
    return false
  const parts = segmentsOf(candidate).filter(Boolean)
  // Must be at least /Volumes/<volume>/<item> — never delete a mount point root.
  if (parts.length < 3) return false
  if (VOLUME_SYSTEM_ROOTS.has(parts[2].toLowerCase())) return false
  return true
}

/**
 * Check if a path is safe to delete
 */
export function isPathSafe(targetPath: string): PathSafetyCheck {
  // `raw` is what gets stat-ed; `resolved` is what gets compared. They differ
  // only on Windows, where the same directory has more than one spelling and
  // a comparison against the wrong one answers confidently and wrongly.
  const raw = path.resolve(targetPath)
  const resolved = canonical(raw)

  const checkCandidate = (candidate: string): PathSafetyCheck | null => {
    // Allow /Applications (for app uninstall) and external volume contents
    // (/Volumes/<volume>/<item>, never the mount point root itself), while
    // rejecting other system paths. The allowances are macOS/POSIX-only:
    // Windows uninstalls through the registry rather than by deleting bundles.
    const inHome = isWithinCaseAware(candidate, CANONICAL_HOME)
    const inAppBundles = !IS_WINDOWS && isWithinCaseAware(candidate, '/Applications') && !samePath(candidate, '/Applications')
    const inExternalVolume = isWithinExternalVolume(candidate)
    if (!inHome && !inAppBundles && !inExternalVolume) {
      return { safe: false, reason: 'Path is outside home directory' }
    }

    if (samePath(candidate, CANONICAL_HOME) || samePath(candidate, HOME)) {
      return { safe: false, reason: 'Cannot delete home directory' }
    }

    // /Applications itself is protected, but /Applications/SomeApp.app is allowed
    if (!IS_WINDOWS && samePath(candidate, '/Applications')) {
      return { safe: false, reason: 'Cannot delete /Applications directory' }
    }

    return checkProtectedAndSensitive(candidate, false)
  }

  const preCheck = checkCandidate(resolved)
  if (preCheck) return preCheck

  try {
    // `raw`, deliberately: on Windows `canonical` resolves a symlink to its
    // target, and stat-ing that would make this check report on the target
    // instead of refusing the link.
    const stat = fs.lstatSync(raw)
    if (stat.isSymbolicLink()) {
      return { safe: false, reason: 'Will not delete symbolic links for safety' }
    }
  }
  catch {
    return { safe: false, reason: 'Path does not exist' }
  }

  // Re-verify after resolving any symlinked ancestor directory so a symlink
  // inside ~/Library/Caches pointing to ~/Documents cannot bypass the guard.
  const realCandidate = canonical(resolveParentRealpath(raw))
  if (!samePath(realCandidate, resolved)) {
    const ancestorCheck = checkCandidate(realCandidate)
    if (ancestorCheck) return ancestorCheck
  }

  return { safe: true }
}

/**
 * Caches macOS gates behind a consent prompt, keyed on the media libraries.
 *
 * These do not fail to clean, they *hang*: a process that touches
 * `~/Library/Caches/com.apple.Music` without consent parks in a syscall the
 * kernel will not return from, ignoring both its own timeout and SIGKILL.
 * Measuring `~/Library/Caches` hit it and blocked, which took the whole clean
 * down with it — the button did nothing at all, silently, on the largest
 * category the app offers.
 *
 * Refusing them up front costs a few hundred megabytes and keeps every other
 * category workable.
 */
const PERMISSION_GATED = [
  'Library/Caches/com.apple.Music',
  'Library/Caches/com.apple.TV',
  'Library/Caches/com.apple.podcasts',
  'Library/Caches/com.apple.photolibraryd',
]

/**
 * macOS Data Vault and SIP-protected caches under `~/Library/Caches`.
 *
 * macOS denies deletion of these folders with `EPERM` even when Full Disk
 * Access is granted, so walking `~/Library/Caches` and attempting `rm` on them
 * always produces noisy permission errors. Including `PERMISSION_GATED` here
 * also ensures a broad clean of `~/Library/Caches` never enters the media
 * library caches that hang on a consent prompt.
 */
const MACOS_PROTECTED_CACHES = [
  ...PERMISSION_GATED,
  'Library/Caches/CloudKit',
  'Library/Caches/FamilyCircle',
  'Library/Caches/familycircled',
  'Library/Caches/com.apple.HomeKit',
  'Library/Caches/com.apple.homed',
  'Library/Caches/com.apple.containermanagerd',
  'Library/Caches/com.apple.findmy.imagecache',
  'Library/Caches/com.apple.findmy.fmfcore',
  'Library/Caches/com.apple.findmy.fmipcore',
  'Library/Caches/com.apple.textunderstandingd',
  'Library/Caches/com.apple.ap.adprivacyd',
  'Library/Caches/com.apple.TCC',
  'Library/Caches/com.apple.bird',
  'Library/Caches/com.apple.cloudd',
  'Library/Caches/com.apple.akd',
  'Library/Caches/com.apple.passd',
]

/**
 * Whether `isCleanable` will refuse this path for the consent-prompt reason.
 *
 * Callers that *list* cleanable things want this: a gated path has a real size
 * and looks perfectly cleanable, so it used to appear in Quick Clean with a
 * Clean button that could only ever fail. Better to leave it out of the list
 * than to offer an action that never works.
 */
export function isPermissionGated(targetPath: string): boolean {
  const resolved = path.resolve(targetPath)
  return PERMISSION_GATED.some(gated => isWithinCaseAware(resolved, path.join(HOME, gated)))
}

/**
 * Whether `targetPath` is a macOS Data Vault or permission-gated cache entry
 * that broad directory cleans (such as `~/Library/Caches`) must skip silently.
 */
export function isSystemProtectedCache(targetPath: string): boolean {
  if (IS_WINDOWS) return false
  const resolved = canonical(path.resolve(targetPath))
  return MACOS_PROTECTED_CACHES.some(rel =>
    isWithinCaseAware(resolved, path.join(HOME, rel))
    || isWithinCaseAware(resolved, path.join(CANONICAL_HOME, rel)),
  )
}

/**
 * Check if a path is safe for cleaning (less strict - allows cleaning contents)
 */
export function isCleanable(targetPath: string): PathSafetyCheck {
  const raw = path.resolve(targetPath)
  const resolved = canonical(raw)

  const checkCleanableCandidate = (candidate: string): PathSafetyCheck | null => {
    if (PERMISSION_GATED.some(gated => isWithinCaseAware(candidate, path.join(HOME, gated)))) {
      return {
        safe: false,
        reason: 'macOS gates this cache behind a media-library permission; cleaning it blocks until that is granted',
      }
    }

    const inAllowedRoot = isWithinCaseAware(candidate, CANONICAL_HOME)
      || isWithinCaseAware(candidate, '/private/tmp')
      || isWithinCaseAware(candidate, '/private/var/tmp')
      || (isWithinCaseAware(candidate, '/Library') && !samePath(candidate, '/Library'))
      || isWithinCaseAware(candidate, '/private/var/log')
      || isWithinCaseAware(candidate, '/private/var/db')

    if (!inAllowedRoot) {
      return { safe: false, reason: 'Path is outside allowed directories' }
    }

    return checkProtectedAndSensitive(candidate, true)
  }

  const preCheck = checkCleanableCandidate(resolved)
  if (preCheck) return preCheck

  try {
    // `raw` for the same reason as in `isPathSafe`: `canonical` resolves a
    // symlink to its target on Windows, and stat-ing that would report on the
    // target instead of refusing the link.
    const stat = fs.lstatSync(raw)
    if (stat.isSymbolicLink()) {
      return { safe: false, reason: 'Will not clean symbolic links' }
    }
    if (!stat.isDirectory() && !stat.isFile()) {
      return { safe: false, reason: 'Path is not a regular file or directory' }
    }
  }
  catch {
    return { safe: false, reason: 'Path does not exist' }
  }

  const realCandidate = canonical(resolveParentRealpath(raw))
  if (!samePath(realCandidate, resolved)) {
    const ancestorCheck = checkCleanableCandidate(realCandidate)
    if (ancestorCheck) return ancestorCheck
  }

  return { safe: true }
}

/**
 * Common macOS library paths
 */
export const macPaths = {
  libraryDir: path.join(HOME, 'Library'),
  caches: path.join(HOME, 'Library/Caches'),
  logs: path.join(HOME, 'Library/Logs'),
  preferences: path.join(HOME, 'Library/Preferences'),
  applicationSupport: path.join(HOME, 'Library/Application Support'),
  cookies: path.join(HOME, 'Library/Cookies'),
  launchAgents: path.join(HOME, 'Library/LaunchAgents'),
  savedState: path.join(HOME, 'Library/Saved Application State'),
  httpStorages: path.join(HOME, 'Library/HTTPStorages'),
  webkit: path.join(HOME, 'Library/WebKit'),
  containers: path.join(HOME, 'Library/Containers'),
  groupContainers: path.join(HOME, 'Library/Group Containers'),
  crashReports: path.join(HOME, 'Library/Logs/DiagnosticReports'),
  trash: path.join(HOME, '.Trash'),

  // System-level paths
  systemLaunchAgents: '/Library/LaunchAgents',
  systemLaunchDaemons: '/Library/LaunchDaemons',
  systemCaches: '/Library/Caches',
  systemLogs: '/Library/Logs',
  systemApplications: '/Applications',
  systemCrashReports: '/Library/Logs/DiagnosticReports',
} as const

/**
 * The same concepts on Windows, and `null` where there is no such concept.
 *
 * Null is the whole point. Windows has no per-user "Library", no launch
 * agents, no saved application state, and preferences live in the registry
 * rather than on disk. Mapping those onto a plausible-looking directory would
 * make the cleaner scan something that was never the thing it meant - and this
 * app deletes what it scans. A caller that gets `null` is being told to skip
 * the feature, which is what `capabilities` in ./platform is for.
 *
 * Built from a function so the env can be injected in a test; on macOS every
 * one of these variables is undefined, and a bare `process.env.X` map would
 * silently become a set of relative paths rooted at the CWD.
 */
export function buildWinPaths(env: Record<string, string | undefined> = process.env): WinPaths {
  // On a real Windows box these are always set. The fallbacks exist so the
  // shape can be asserted in a test from any platform, and are deliberately
  // absolute so a mistake shows up as a wrong path rather than a relative one.
  const home = env.USERPROFILE || HOME
  const local = env.LOCALAPPDATA || path.win32.join(home, 'AppData', 'Local')
  const roaming = env.APPDATA || path.win32.join(home, 'AppData', 'Roaming')
  const programData = env.PROGRAMDATA || 'C:\\ProgramData'
  const programFiles = env.ProgramFiles || 'C:\\Program Files'
  const windir = env.SystemRoot || env.windir || 'C:\\Windows'
  const temp = env.TEMP || env.TMP || path.win32.join(local, 'Temp')
  const systemDrive = env.SystemDrive || 'C:'

  return {
    localAppData: local,
    roamingAppData: roaming,
    programData,
    temp,
    windowsTemp: path.win32.join(windir, 'Temp'),
    prefetch: path.win32.join(windir, 'Prefetch'),
    // Windows writes user-mode crash dumps here when configured to; the
    // directory is absent until the first dump, which callers must tolerate.
    crashReports: path.win32.join(local, 'CrashDumps'),
    // Per-volume and SID-scoped. This is the root, not the user's own folder,
    // so anything touching it has to resolve the SID first - which is why
    // emptying the Recycle Bin is a shell API call and not an rmdir.
    recycleBin: path.win32.join(systemDrive, '$Recycle.Bin'),
    systemApplications: programFiles,
    systemLogs: path.win32.join(windir, 'Logs'),

    // No Windows equivalent. Listed rather than omitted so the gap is visible
    // in one place instead of being rediscovered at each call site.
    libraryDir: null,
    logs: null,
    preferences: null,
    cookies: null,
    launchAgents: null,
    savedState: null,
    httpStorages: null,
    webkit: null,
    containers: null,
    groupContainers: null,
    systemLaunchAgents: null,
    systemLaunchDaemons: null,
  }
}

export interface WinPaths {
  localAppData: string
  roamingAppData: string
  programData: string
  temp: string
  windowsTemp: string
  prefetch: string
  crashReports: string
  recycleBin: string
  systemApplications: string
  systemLogs: string

  libraryDir: null
  logs: null
  preferences: null
  cookies: null
  launchAgents: null
  savedState: null
  httpStorages: null
  webkit: null
  containers: null
  groupContainers: null
  systemLaunchAgents: null
  systemLaunchDaemons: null
}

export interface LinuxPaths {
  home: string
  cacheHome: string
  dataHome: string
  configHome: string
  stateHome: string
  trash: string
  trashFiles: string
  trashInfo: string
  thumbnails: string
}

/**
 * XDG Base Directory paths on Linux, built from an injectable environment so
 * tests on any OS can verify every path without mutating `process.env`.
 */
export function buildLinuxPaths(env: Record<string, string | undefined> = process.env): LinuxPaths {
  const home = env.HOME || HOME
  const cacheHome = env.XDG_CACHE_HOME || path.posix.join(home, '.cache')
  const dataHome = env.XDG_DATA_HOME || path.posix.join(home, '.local', 'share')
  const configHome = env.XDG_CONFIG_HOME || path.posix.join(home, '.config')
  const stateHome = env.XDG_STATE_HOME || path.posix.join(home, '.local', 'state')
  const trash = path.posix.join(dataHome, 'Trash')

  return {
    home,
    cacheHome,
    dataHome,
    configHome,
    stateHome,
    trash,
    trashFiles: path.posix.join(trash, 'files'),
    trashInfo: path.posix.join(trash, 'info'),
    thumbnails: path.posix.join(cacheHome, 'thumbnails'),
  }
}

/**
 * Safely read a directory, returning empty array on failure
 */
export function safeReadDir(dirPath: string): string[] {
  try {
    return fs.readdirSync(dirPath)
  }
  catch {
    return []
  }
}

/**
 * Safely read a file as string
 */
export function safeReadFile(filePath: string): string {
  try {
    return fs.readFileSync(filePath, 'utf8')
  }
  catch {
    return ''
  }
}

/**
 * Safely stat a path
 */
export function safeStat(filePath: string): fs.Stats | null {
  try {
    return fs.statSync(filePath)
  }
  catch {
    return null
  }
}

/**
 * Safely lstat a path (does not follow symlinks)
 */
export function safeLstat(filePath: string): fs.Stats | null {
  try {
    return fs.lstatSync(filePath)
  }
  catch {
    return null
  }
}

/**
 * Check if a path exists
 */
export function pathExists(filePath: string): boolean {
  try {
    fs.accessSync(filePath)
    return true
  }
  catch {
    return false
  }
}
