import { Database } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'
import { ensureSchema } from '../app/Desktop/server'
import { runScheduledClean } from '../app/Support/Cleanup/schedule'
import { acknowledgeRecovery, quarantineDatabase, readRecoveryNotice, salvageDatabase } from '../app/Support/Database/recovery'

const MIGRATIONS = path.join(import.meta.dir, '../database/migrations')
let dir = ''
let file = ''

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-recovery-'))
  file = path.join(dir, 'app.sqlite')
  ensureSchema(file, MIGRATIONS)
  const db = new Database(file)
  for (let i = 1; i <= 400; i++)
    db.query('INSERT INTO protected_paths (path) VALUES (?)').run(`/Users/me/${'long-folder-name/'.repeat(4)}${i}`)
  db.query('INSERT INTO kept_cookies (domain) VALUES (?)').run('example.com')
  db.query('INSERT INTO clean_schedules (enabled, frequency) VALUES (1, ?)').run('daily')
  db.run('PRAGMA wal_checkpoint(TRUNCATE)')
  db.close()
})

afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

function count(table: string): number {
  const db = new Database(file)
  try { return (db.query(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n }
  finally { db.close() }
}

describe('a damaged database', () => {
  it('carries everything over when it can all be read, and has nothing to report', () => {
    const damaged = quarantineDatabase(file)
    ensureSchema(file, MIGRATIONS)
    expect(salvageDatabase(damaged, file)).toBeNull()
    expect(count('protected_paths')).toBe(400)
    expect(count('kept_cookies')).toBe(1)
    expect(count('clean_schedules')).toBe(1)
    expect(readRecoveryNotice(file)).toBeNull()
  })

  it('keeps the rows before the damage and says which table was cut short', () => {
    const db = new Database(file)
    const pageSize = (db.query('PRAGMA page_size').get() as { page_size: number }).page_size
    db.close()
    const bytes = fs.readFileSync(file)
    // Wreck the pages that hold row 300: one in the table, one in its index.
    const needle = `${'long-folder-name/'.repeat(4)}300`
    let wrecked = 0
    for (let at = bytes.indexOf(needle); at !== -1; at = bytes.indexOf(needle)) {
      const page = Math.floor(at / pageSize) * pageSize
      bytes.fill(0xFF, page, page + pageSize)
      wrecked++
    }
    expect(wrecked).toBe(2)
    fs.writeFileSync(file, bytes)

    const damaged = quarantineDatabase(file)
    ensureSchema(file, MIGRATIONS)
    const notice = salvageDatabase(damaged, file)
    expect(notice?.lost).toEqual(['protected_paths'])
    expect(notice?.lostLabels).toEqual(['protected items'])
    expect(count('protected_paths')).toBeGreaterThan(0)
    expect(count('protected_paths')).toBeLessThan(400)
    expect(count('kept_cookies')).toBe(1)
  })

  it('pauses the scheduled clean until the loss has been seen', async () => {
    fs.writeFileSync(file, 'not a database at all, just some bytes that will not open')
    ensureSchema(file, MIGRATIONS)
    expect(readRecoveryNotice(file)?.lost).toContain('protected_paths')

    const previous = process.env.DB_DATABASE_PATH
    process.env.DB_DATABASE_PATH = file
    try {
      await expect(runScheduledClean()).rejects.toThrow('Paused')
      acknowledgeRecovery()
      expect(readRecoveryNotice()).toBeNull()
    }
    finally {
      if (previous === undefined) delete process.env.DB_DATABASE_PATH
      else process.env.DB_DATABASE_PATH = previous
    }
  })
})
