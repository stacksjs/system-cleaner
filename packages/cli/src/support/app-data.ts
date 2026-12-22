import { Database } from 'bun:sqlite'
import * as fs from 'node:fs'
import * as path from 'node:path'
import process from 'node:process'
import { HOME, isMacOS, isWindows, isWithin } from '@system-cleaner/core'
import { CliError } from './ui'

/**
 * The desktop app's database, as far as the command line needs it.
 *
 * Read directly rather than through `app/Support/Database/store.ts`. That
 * module creates the database when it is missing and finds it through
 * `DB_DATABASE_PATH`, which Bun also loads from the `.env` of whatever
 * directory the command runs in. In any other Stacks project it would open
 * that project's database and find nothing protected.
 */
export function databasePath(): string {
  const override = process.env.SYSTEM_CLEANER_DB?.trim()
  if (override)
    return path.resolve(override)

  // The same folders `dataDir` in `app/Desktop/bundle.ts` picks.
  const dataDir = isMacOS
    ? path.join(HOME, 'Library', 'Application Support')
    : isWindows
      ? process.env.LOCALAPPDATA || path.join(HOME, 'AppData', 'Local')
      : process.env.XDG_DATA_HOME || path.join(HOME, '.local', 'share')
  return path.join(dataDir, 'SystemCleaner', 'system-cleaner.sqlite')
}

/** Only a definite "not there" counts. Any other answer is an unreadable database. */
function databaseExists(file: string): boolean {
  try {
    fs.statSync(file)
    return true
  }
  catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR')
      return false
    throw err
  }
}

function withDatabase<T>(file: string, options: { readonly: true } | { readwrite: true }, run: (db: Database) => T): T {
  const db = new Database(file, options)
  try {
    db.run('PRAGMA busy_timeout = 5000')
    return run(db)
  }
  finally {
    db.close()
  }
}

function readColumn(file: string, sql: string): string[] {
  const read = (db: Database): string[] => (db.query(sql).all() as Array<{ value: string }>).map(row => row.value)
  try {
    return withDatabase(file, { readonly: true }, read)
  }
  catch {
    // A database in WAL mode whose side files are gone cannot be opened
    // read-only. Opening it for writing recreates them, and never creates the
    // database itself.
    return withDatabase(file, { readwrite: true }, read)
  }
}

/** Case and Unicode form do not tell two paths apart on these filesystems. */
function fold(target: string): string {
  return isMacOS || isWindows ? target.normalize('NFC').toLowerCase() : target
}

/** The path with every link in it followed, including for a path that is gone. */
function followLinks(target: string): string {
  try {
    return fs.realpathSync(target)
  }
  catch {
    const parent = path.dirname(target)
    return parent === target ? target : path.join(followLinks(parent), path.basename(target))
  }
}

function spellings(target: string): string[] {
  const resolved = path.resolve(target)
  return [...new Set([resolved, followLinks(resolved)].map(fold))]
}

export type ProtectionCheck = (target: string) => boolean

/**
 * Whether a path is, holds, or sits inside something on the Protected Paths list.
 *
 * No database means the app was never opened, so nothing is protected. A
 * database that cannot be read throws: deleting then would ignore a list that
 * exists.
 */
export function loadProtection(file: string = databasePath()): ProtectionCheck {
  let rows: string[] = []
  try {
    if (databaseExists(file))
      rows = readColumn(file, 'SELECT path AS value FROM protected_paths')
  }
  catch (err) {
    throw new CliError(`Your Protected Paths list could not be read, so nothing was deleted. Open SystemCleaner once to repair it.\n${file}: ${err instanceof Error ? err.message : String(err)}`)
  }

  const kept = rows.flatMap(spellings)
  return target => spellings(target).some(candidate =>
    kept.some(entry => isWithin(candidate, entry) || isWithin(entry, candidate)))
}

/** Cookie domains the Privacy screen was told to keep. */
export function readKeptDomains(file: string = databasePath()): string[] {
  try {
    return databaseExists(file) ? readColumn(file, 'SELECT domain AS value FROM kept_cookies') : []
  }
  catch (err) {
    throw new CliError(`Your list of cookies to keep could not be read, so nothing was cleared.\n${file}: ${err instanceof Error ? err.message : String(err)}`)
  }
}

export interface HistoryEntry {
  /** A key of `activityActions` in `app/Support/Activity/actions.ts`. */
  action: string
  startedAt: number
  done: number
  failed: number
  /** Present when files were removed, which the app counts separately. */
  cleanup?: { source: string, mode: 'trash' | 'permanent', freedBytes: number }
}

/**
 * Write what a command did to the app's history, unless it is switched off.
 *
 * Returns a sentence when it could not be saved. A history error must not make
 * a completed removal appear to have failed.
 */
export function recordHistory(entry: HistoryEntry, file: string = databasePath()): string | undefined {
  if (entry.done === 0 && entry.failed === 0)
    return
  try {
    if (!databaseExists(file))
      return
    withDatabase(file, { readwrite: true }, (db) => {
      if (!historyEnabled(db))
        return
      const now = Date.now()
      const stamp = new Date(now).toISOString()
      db.transaction(() => {
        if (entry.cleanup) {
          db.query('INSERT INTO cleanup_runs (source, mode, item_count, failed_count, freed_bytes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .run(entry.cleanup.source, entry.cleanup.mode, entry.done, entry.failed, entry.cleanup.freedBytes, stamp, stamp)
        }
        db.query('INSERT INTO activity_events (kind, action, source, status, started_at, finished_at, owner_pid) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run('action', entry.action, 'user', entry.failed === 0 ? 'completed' : entry.done > 0 ? 'partial' : 'failed', entry.startedAt, now, process.pid)
      })()
    })
  }
  catch {
    return 'The change was completed, but it could not be saved to SystemCleaner\'s history.'
  }
}

/** On unless someone turned it off, the same reading as `historyEnabled` in the app. */
function historyEnabled(db: Database): boolean {
  try {
    const row = db.query('SELECT record_history FROM app_preferences ORDER BY id ASC LIMIT 1').get() as { record_history: number | null } | null
    return row?.record_history !== 0
  }
  catch {
    return true
  }
}
