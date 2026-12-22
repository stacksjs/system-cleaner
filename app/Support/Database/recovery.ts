/**
 * What happens when the app's own database is damaged.
 *
 * It is small, and three of its tables decide what gets deleted: the folders a
 * person protected, the cookies they keep, and the schedule. Replacing the file
 * with an empty one let the app launch, and quietly made every protected folder
 * deletable again. So whatever can still be read is carried over, and whatever
 * cannot is written down, because the person has to hear about it before
 * anything is cleaned on their behalf.
 */
import { Database } from 'bun:sqlite'
import * as fs from 'node:fs'
import process from 'node:process'

/** The tables worth carrying over, in the words a person would use. */
const SALVAGED_TABLES = {
  protected_paths: 'protected items',
  kept_cookies: 'cookies to keep',
  clean_schedules: 'the cleaning schedule',
  app_preferences: 'privacy preferences',
} as const

export type SalvagedTable = keyof typeof SALVAGED_TABLES

export interface RecoveryNotice {
  at: string
  /** Where the damaged file was moved to. */
  savedAs: string
  /** Tables that could not be read in full. */
  lost: SalvagedTable[]
  /** `lost`, in plain words. */
  lostLabels: string[]
}

type Row = Record<string, string | number | null>

function noticePath(databasePath: string): string {
  return `${databasePath}.recovery.json`
}

/** Move the damaged database aside, with the log files that belong to it. */
export function quarantineDatabase(databasePath: string, stamp = Date.now()): string {
  const target = `${databasePath}.corrupt-${stamp}`
  for (const suffix of ['', '-wal', '-shm']) {
    const source = `${databasePath}${suffix}`
    if (!fs.existsSync(source)) continue
    try {
      fs.renameSync(source, `${target}${suffix}`)
    }
    catch {
      try { fs.rmSync(source, { force: true }) }
      catch {}
    }
  }
  return target
}

/**
 * Every row that can still be read, and whether that is all of them.
 *
 * One bad page fails a whole `SELECT`, so a table that will not read in one go
 * is read a row at a time until it reaches the damage.
 */
function readRows(db: Database, table: SalvagedTable): { rows: Row[], complete: boolean } {
  try {
    return { rows: db.query(`SELECT * FROM "${table}" ORDER BY id`).all() as Row[], complete: true }
  }
  catch (err) {
    // An older database can simply not have the table. Nothing was lost.
    if (/no such table/i.test(err instanceof Error ? err.message : String(err)))
      return { rows: [], complete: true }
  }

  const rows: Row[] = []
  try {
    const next = db.query(`SELECT * FROM "${table}" WHERE id > ? ORDER BY id LIMIT 1`)
    let last = 0
    while (true) {
      const row = next.get(last) as Row | null
      if (!row) break
      rows.push(row)
      last = Number(row.id)
    }
  }
  catch {}
  return { rows, complete: false }
}

function copyRows(db: Database, table: SalvagedTable, rows: Row[]): void {
  const known = new Set((db.query(`PRAGMA table_info("${table}")`).all() as { name: string }[]).map(column => column.name))
  for (const row of rows) {
    const columns = Object.keys(row).filter(column => known.has(column))
    if (columns.length === 0) continue
    db.query(`INSERT OR IGNORE INTO "${table}" (${columns.map(column => `"${column}"`).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
      .run(...columns.map(column => row[column]))
  }
}

/** Carry what is readable from the damaged file into the new one. */
export function salvageDatabase(damagedPath: string, databasePath: string): RecoveryNotice | null {
  const tables = Object.keys(SALVAGED_TABLES) as SalvagedTable[]
  const lost: SalvagedTable[] = []
  let damaged: Database | null = null
  const fresh = new Database(databasePath)
  try {
    try { damaged = new Database(damagedPath) }
    catch {}

    for (const table of tables) {
      try {
        if (!damaged) throw new Error('The damaged database could not be opened')
        const { rows, complete } = readRows(damaged, table)
        copyRows(fresh, table, rows)
        if (!complete) lost.push(table)
      }
      catch {
        lost.push(table)
      }
    }
  }
  finally {
    try { damaged?.close() }
    catch {}
    fresh.close()
  }

  if (lost.length === 0) return null
  const notice: RecoveryNotice = {
    at: new Date().toISOString(),
    savedAs: damagedPath,
    lost,
    lostLabels: lost.map(table => SALVAGED_TABLES[table]),
  }
  fs.writeFileSync(noticePath(databasePath), JSON.stringify(notice, null, 2))
  return notice
}

function currentDatabasePath(): string {
  return process.env.DB_DATABASE_PATH?.trim() ?? ''
}

/** What was lost, until the person has said they have seen it. */
export function readRecoveryNotice(databasePath = currentDatabasePath()): RecoveryNotice | null {
  if (!databasePath) return null
  try {
    return JSON.parse(fs.readFileSync(noticePath(databasePath), 'utf8')) as RecoveryNotice
  }
  catch {
    return null
  }
}

export function acknowledgeRecovery(databasePath = currentDatabasePath()): void {
  if (databasePath) fs.rmSync(noticePath(databasePath), { force: true })
}
