import { Database } from 'bun:sqlite'
import * as fs from 'node:fs'
import * as path from 'node:path'
import process from 'node:process'
import { makeTmpDir } from '../../core/test/_tmp'

const BIN = path.join(import.meta.dir, '../bin/system-cleaner.ts')

export interface CliRun { stdout: string, stderr: string, code: number }

/**
 * Run the CLI in its own process, with a temporary folder as its home.
 *
 * A separate process because the scanners fix the home folder when they load.
 * Everything it can find, delete or record is then inside the test's folder.
 */
export async function runCli(home: string, args: string[]): Promise<CliRun> {
  const proc = Bun.spawn([process.execPath, BIN, ...args], {
    cwd: home,
    env: { ...process.env, HOME: home, USERPROFILE: home, LOCALAPPDATA: home, XDG_DATA_HOME: path.join(home, '.local/share'), SYSTEM_CLEANER_DB: databaseIn(home), CI: '1' },
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  return { stdout, stderr, code }
}

export function makeHome(): { home: string, cleanup: () => void } {
  const { dir, cleanup } = makeTmpDir('cli')
  return { home: dir, cleanup }
}

export function databaseIn(home: string): string {
  return path.join(home, 'app-data.sqlite')
}

/** The app's tables, as `app/Models` defines them. */
export function createDatabase(home: string, options: { protect?: string[], recordHistory?: boolean } = {}): string {
  const file = databaseIn(home)
  const db = new Database(file)
  db.run('PRAGMA journal_mode = WAL')
  db.run(`CREATE TABLE cleanup_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT not null, mode TEXT not null default 'trash', item_count INTEGER not null default 0, failed_count INTEGER not null default 0, freed_bytes INTEGER not null default 0, created_at TEXT not null default CURRENT_TIMESTAMP, updated_at TEXT)`)
  db.run('CREATE TABLE protected_paths (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT not null, reason TEXT, created_at TEXT not null default CURRENT_TIMESTAMP, updated_at TEXT)')
  db.run('CREATE TABLE app_preferences (id INTEGER PRIMARY KEY AUTOINCREMENT, record_history INTEGER default 1, created_at TEXT not null default CURRENT_TIMESTAMP, updated_at TEXT, share_bug_reports INTEGER default 0)')
  db.run('CREATE TABLE kept_cookies (id INTEGER PRIMARY KEY AUTOINCREMENT, domain TEXT not null, created_at TEXT not null default CURRENT_TIMESTAMP, updated_at TEXT)')
  db.run('CREATE TABLE activity_events (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT not null, action TEXT not null, source TEXT not null, status TEXT not null, started_at INTEGER not null, finished_at INTEGER not null default 0, owner_pid INTEGER not null)')
  for (const target of options.protect ?? [])
    db.query('INSERT INTO protected_paths (path) VALUES (?)').run(target)
  if (options.recordHistory !== undefined)
    db.query('INSERT INTO app_preferences (record_history) VALUES (?)').run(options.recordHistory ? 1 : 0)
  db.close()
  return file
}

export function rows<T>(file: string, sql: string): T[] {
  const db = new Database(file)
  try {
    return db.query(sql).all() as T[]
  }
  finally {
    db.close()
  }
}

export function write(file: string, contents: string | Buffer = 'x'): string {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, contents)
  return file
}
