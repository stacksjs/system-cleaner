/**
 * Direct `bun:sqlite` access for the desktop agent and CLI subcommands.
 *
 * The table schemas are still authored in `app/Models/*.ts` and materialized
 * into SQL migrations by `buddy migrate:regenerate`. Reading and writing those
 * six SQLite tables directly here keeps `@stacksjs/orm` (and the ~1,400
 * server-framework modules it transitively pulls in — STX, AWS cloud, Stripe,
 * query-builder, router, image/video pipelines) out of the compiled desktop
 * executable, cutting ~11.5 MB off the binary and speeding up cold launch.
 */
import { Database } from 'bun:sqlite'
import * as fs from 'node:fs'
import * as path from 'node:path'
import process from 'node:process'

let cachedPath: string | null = null
let cachedDb: Database | null = null

function resolveDatabasePath(): string {
  const configured = process.env.DB_DATABASE_PATH?.trim()
  if (configured)
    return path.resolve(configured)
  return path.resolve(process.cwd(), 'database/stacks.sqlite')
}

export function closeSqlite(): void {
  if (cachedDb) {
    try { cachedDb.close() }
    catch {}
    cachedDb = null
    cachedPath = null
  }
}

export function sqlite(): Database {
  const target = resolveDatabasePath()
  if (cachedDb && cachedPath === target)
    return cachedDb
  closeSqlite()
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const db = new Database(target)
  db.run('PRAGMA journal_mode = WAL')
  db.run('PRAGMA synchronous = NORMAL')
  db.run('PRAGMA busy_timeout = 5000')
  cachedPath = target
  cachedDb = db
  return db
}

export interface PreferenceRow {
  id: number
  record_history: number | boolean | null
  share_bug_reports?: number | boolean | null
}

export function getPreferenceRow(): PreferenceRow | undefined {
  return sqlite().query('SELECT id, record_history, share_bug_reports FROM app_preferences ORDER BY id ASC LIMIT 1').get() as PreferenceRow | undefined
}

/** Read apart from the switches, so a database without the column still answers for those. */
export function getHistoryDays(): number {
  const row = sqlite().query('SELECT history_days FROM app_preferences ORDER BY id ASC LIMIT 1').get() as { history_days: number | null } | undefined
  return Number(row?.history_days) || 0
}

export function savePreference(patch: { recordHistory?: boolean, shareBugReports?: boolean, historyDays?: number }): void {
  const db = sqlite()
  const now = new Date().toISOString()
  let existing = getPreferenceRow()
  if (!existing && patch.historyDays !== undefined) {
    db.query('INSERT INTO app_preferences (record_history, share_bug_reports, created_at, updated_at) VALUES (1, 0, ?, ?)').run(now, now)
    existing = getPreferenceRow()
  }
  if (existing) {
    const sets: string[] = ['updated_at = ?']
    const params: (string | number)[] = [now]
    if (patch.recordHistory !== undefined) {
      sets.push('record_history = ?')
      params.push(patch.recordHistory ? 1 : 0)
    }
    if (patch.shareBugReports !== undefined) {
      sets.push('share_bug_reports = ?')
      params.push(patch.shareBugReports ? 1 : 0)
    }
    if (patch.historyDays !== undefined) {
      sets.push('history_days = ?')
      params.push(patch.historyDays)
    }
    params.push(existing.id)
    db.query(`UPDATE app_preferences SET ${sets.join(', ')} WHERE id = ?`).run(...params)
    return
  }
  db.query(
    'INSERT INTO app_preferences (record_history, share_bug_reports, created_at, updated_at) VALUES (?, ?, ?, ?)',
  ).run(
    patch.recordHistory === undefined ? 1 : (patch.recordHistory ? 1 : 0),
    patch.shareBugReports ? 1 : 0,
    now,
    now,
  )
}

export interface CleanupRunRow {
  id: number
  source: string
  mode: string
  item_count: number
  failed_count: number
  freed_bytes: number
  created_at: string
}

export function insertCleanupRun(run: {
  source: string
  mode: string
  itemCount: number
  failedCount: number
  freedBytes: number
}): number {
  const now = new Date().toISOString()
  const result = sqlite().query(
    'INSERT INTO cleanup_runs (source, mode, item_count, failed_count, freed_bytes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(run.source, run.mode, run.itemCount, run.failedCount, run.freedBytes, now, now)
  return Number(result.lastInsertRowid)
}

/** Add to a run already written. False when it is gone, as after a history reset. */
export function addToCleanupRun(id: number, more: { itemCount: number, failedCount: number, freedBytes: number }): boolean {
  return sqlite().query(
    'UPDATE cleanup_runs SET item_count = item_count + ?, failed_count = failed_count + ?, freed_bytes = freed_bytes + ?, updated_at = ? WHERE id = ?',
  ).run(more.itemCount, more.failedCount, more.freedBytes, new Date().toISOString(), id).changes > 0
}

export function listAllCleanupRuns(): CleanupRunRow[] {
  return sqlite().query('SELECT id, source, mode, item_count, failed_count, freed_bytes, created_at FROM cleanup_runs').all() as CleanupRunRow[]
}

export function listRecentCleanupRuns(limit: number): CleanupRunRow[] {
  return sqlite().query(
    'SELECT id, source, mode, item_count, failed_count, freed_bytes, created_at FROM cleanup_runs ORDER BY id DESC LIMIT ?',
  ).all(limit) as CleanupRunRow[]
}

/**
 * What has been reclaimed. Moving something to the Trash frees nothing, and
 * emptying it records the same bytes again, so only the emptying counts.
 */
export function getCleanupRunTotals(): { lifetimeBytes: number, runCount: number } {
  const row = sqlite().query(
    'SELECT COALESCE(SUM(CASE WHEN mode = \'trash\' THEN 0 ELSE freed_bytes END), 0) AS total, COUNT(*) AS count FROM cleanup_runs',
  ).get() as { total: number, count: number } | undefined
  return {
    lifetimeBytes: Number(row?.total) || 0,
    runCount: Number(row?.count) || 0,
  }
}

export interface ProtectedPathRow {
  id: number
  path: string
  reason: string | null
}

export function listProtectedPathRows(): ProtectedPathRow[] {
  return sqlite().query('SELECT id, path, reason FROM protected_paths ORDER BY id DESC').all() as ProtectedPathRow[]
}

export function ensureProtectedPath(resolvedPath: string, reason: string | null): void {
  const now = new Date().toISOString()
  sqlite().query(
    'INSERT OR IGNORE INTO protected_paths (path, reason, created_at, updated_at) VALUES (?, ?, ?, ?)',
  ).run(resolvedPath, reason, now, now)
}

export function deleteProtectedPath(resolvedPath: string): boolean {
  const result = sqlite().query('DELETE FROM protected_paths WHERE path = ?').run(resolvedPath)
  return result.changes > 0
}

export interface KeptCookieRow {
  id: number
  domain: string
}

export function listKeptCookieRows(): KeptCookieRow[] {
  return sqlite().query('SELECT id, domain FROM kept_cookies ORDER BY id DESC').all() as KeptCookieRow[]
}

export function ensureKeptCookie(domain: string): void {
  const now = new Date().toISOString()
  sqlite().query(
    'INSERT OR IGNORE INTO kept_cookies (domain, created_at, updated_at) VALUES (?, ?, ?)',
  ).run(domain, now, now)
}

export function deleteKeptCookie(domain: string): boolean {
  const result = sqlite().query('DELETE FROM kept_cookies WHERE domain = ?').run(domain)
  return result.changes > 0
}

export interface CleanScheduleRow {
  id: number
  enabled: number | boolean
  frequency: string
  hour: number
  minute: number
  weekday: number
  day: number
  target_ids: string | null
  include_privacy: number | boolean
  empty_trash: number | boolean
  last_run_at: string | null
  last_freed_bytes: number | null
  last_status: string | null
}

export function getCleanScheduleRow(): CleanScheduleRow | undefined {
  return sqlite().query(
    'SELECT id, enabled, frequency, hour, minute, weekday, day, target_ids, include_privacy, empty_trash, last_run_at, last_freed_bytes, last_status FROM clean_schedules ORDER BY id ASC LIMIT 1',
  ).get() as CleanScheduleRow | undefined
}

export function saveCleanScheduleRow(values: {
  enabled: boolean
  frequency: string
  hour: number
  minute: number
  weekday: number
  day: number
  targetIds: string
  includePrivacy: boolean
  emptyTrash: boolean
}): void {
  const db = sqlite()
  const now = new Date().toISOString()
  const existing = getCleanScheduleRow()
  if (existing) {
    db.query(
      'UPDATE clean_schedules SET enabled = ?, frequency = ?, hour = ?, minute = ?, weekday = ?, day = ?, target_ids = ?, include_privacy = ?, empty_trash = ?, updated_at = ? WHERE id = ?',
    ).run(
      values.enabled ? 1 : 0,
      values.frequency,
      values.hour,
      values.minute,
      values.weekday,
      values.day,
      values.targetIds,
      values.includePrivacy ? 1 : 0,
      values.emptyTrash ? 1 : 0,
      now,
      existing.id,
    )
    return
  }
  db.query(
    'INSERT INTO clean_schedules (enabled, frequency, hour, minute, weekday, day, target_ids, include_privacy, empty_trash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(
    values.enabled ? 1 : 0,
    values.frequency,
    values.hour,
    values.minute,
    values.weekday,
    values.day,
    values.targetIds,
    values.includePrivacy ? 1 : 0,
    values.emptyTrash ? 1 : 0,
    now,
    now,
  )
}

export function updateCleanScheduleRun(id: number, patch: { lastRunAt: string, lastFreedBytes: number, lastStatus: string }): void {
  sqlite().query(
    'UPDATE clean_schedules SET last_run_at = ?, last_freed_bytes = ?, last_status = ?, updated_at = ? WHERE id = ?',
  ).run(patch.lastRunAt, patch.lastFreedBytes, patch.lastStatus, new Date().toISOString(), id)
}

export function insertActivityEvent(row: {
  kind: string
  action: string
  source: string
  status: string
  startedAt: number
  finishedAt: number
  ownerPid: number
}): number {
  const result = sqlite().query(
    'INSERT INTO activity_events (kind, action, source, status, started_at, finished_at, owner_pid) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(row.kind, row.action, row.source, row.status, row.startedAt, row.finishedAt, row.ownerPid)
  return Number(result.lastInsertRowid)
}
