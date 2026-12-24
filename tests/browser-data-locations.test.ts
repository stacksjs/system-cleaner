import { Database } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { clearDatabaseRows, geckoLocalStoragePaths } from '../packages/clean/src'

let dir = ''
beforeAll(() => { dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sc-browser-'))) })
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

const make = (...parts: string[]) => fs.mkdirSync(path.join(dir, ...parts), { recursive: true })

describe('browser data that was reported cleared and was not', () => {
  it('clears saved addresses from where Chromium keeps them now', () => {
    const db = new Database(':memory:')
    db.run('CREATE TABLE autofill (name TEXT, value TEXT)')
    db.run('CREATE TABLE addresses (guid TEXT)')
    db.run('CREATE TABLE address_type_tokens (guid TEXT, value TEXT)')
    db.run('CREATE TABLE credit_cards (guid TEXT)')
    for (const table of ['addresses', 'credit_cards']) db.run(`INSERT INTO ${table} VALUES ('a')`)
    db.run(`INSERT INTO address_type_tokens VALUES ('a', '1 Main Street')`)
    clearDatabaseRows(db, 'autofill', 'Chrome')
    const count = (table: string) => (db.query(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n
    expect([count('addresses'), count('address_type_tokens'), count('credit_cards')]).toEqual([0, 0, 1])
  })

  it('finds what sites stored in Firefox, and leaves extension settings alone', () => {
    make('ff/storage/default/https+++a.test/ls')
    make('ff/storage/default/https+++b.test/idb')
    make('ff/storage/default/moz-extension+++1234/ls')
    expect(geckoLocalStoragePaths(path.join(dir, 'ff'))).toEqual([path.join(dir, 'ff/storage/default/https+++a.test/ls')])
  })
})
