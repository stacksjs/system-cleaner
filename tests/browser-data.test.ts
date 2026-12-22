import { Database } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'
import { clearDatabaseRows, geckoServiceWorkerPaths, isGeckoBrowser, recentItemLists } from '@system-cleaner/clean'

let dir = ''
beforeAll(() => { dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sc-browser-'))) })
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

function firefoxDatabase(): Database {
  const db = new Database(':memory:')
  db.run('CREATE TABLE moz_places (id INTEGER PRIMARY KEY, url TEXT, visit_count INTEGER, last_visit_date INTEGER)')
  db.run('CREATE TABLE moz_bookmarks (id INTEGER PRIMARY KEY, fk INTEGER)')
  db.run('CREATE TABLE moz_historyvisits (id INTEGER PRIMARY KEY, place_id INTEGER)')
  db.run(`INSERT INTO moz_places VALUES (1, 'https://bookmarked.test', 9, 5), (2, 'https://visited.test', 3, 5)`)
  db.run('INSERT INTO moz_bookmarks VALUES (1, 1), (2, NULL)')
  db.run('INSERT INTO moz_historyvisits VALUES (1, 1), (2, 2)')
  return db
}

describe('clearing Firefox history', () => {
  it.each(['Firefox', 'Zen'])('keeps bookmark addresses in %s', (browser) => {
    const db = firefoxDatabase()
    clearDatabaseRows(db, 'history', browser)
    expect(db.query('SELECT url, visit_count, last_visit_date FROM moz_places').all()).toEqual([{ url: 'https://bookmarked.test', visit_count: 0, last_visit_date: null }])
    expect(db.query('SELECT COUNT(*) AS n FROM moz_historyvisits').get()).toEqual({ n: 0 })
  })

  it('leaves the pages alone when it cannot tell what is bookmarked', () => {
    const db = firefoxDatabase()
    db.run('DROP TABLE moz_bookmarks')
    expect(() => db.transaction(() => clearDatabaseRows(db, 'history', 'Firefox'))()).toThrow('left alone')
    expect(db.query('SELECT COUNT(*) AS n FROM moz_places').get()).toEqual({ n: 2 })
    expect(db.query('SELECT COUNT(*) AS n FROM moz_historyvisits').get()).toEqual({ n: 2 })
  })

  it('does not report success when it recognised nothing', () => {
    expect(() => clearDatabaseRows(new Database(':memory:'), 'history', 'Chrome')).toThrow('Nothing here')
  })
})

describe('what a browser clean points at', () => {
  it('takes a site\'s offline copies and not its saved data', () => {
    for (const folder of ['cache', 'idb', 'ls']) fs.mkdirSync(path.join(dir, 'p/storage/default/https+++a.test', folder), { recursive: true })
    fs.mkdirSync(path.join(dir, 'p/storage/default/https+++b.test/idb'), { recursive: true })
    expect(geckoServiceWorkerPaths(path.join(dir, 'p'))).toEqual([path.join(dir, 'p/storage/default/https+++a.test/cache')])
  })

  it('takes the recents lists and not the Finder sidebar', () => {
    const lists = path.join(dir, 'lists')
    fs.mkdirSync(lists)
    for (const name of ['com.apple.LSSharedFileList.RecentDocuments.sfl3', 'com.apple.LSSharedFileList.FavoriteItems.sfl3'])
      fs.writeFileSync(path.join(lists, name), '')
    expect(recentItemLists(lists).map(p => path.basename(p))).toEqual(['com.apple.LSSharedFileList.RecentDocuments.sfl3'])
  })

  it('knows which browsers are built on Firefox', () => {
    expect(['Firefox', 'Zen', 'Chrome', 'Safari'].map(isGeckoBrowser)).toEqual([true, true, false, false])
  })
})

// The browser tables are read from the home folder at load, so this half runs
// in a process with a throwaway one.
describe.if(process.platform === 'darwin')('a home folder with several profiles', () => {
  it('counts a shared cache once and tells the same extension apart per profile', () => {
    const chrome = 'Library/Application Support/Google/Chrome'
    const id = 'cjpalhdlnbpafiamejdnhcphjbkeiagm'
    for (const profile of ['Default', 'Profile 1']) {
      const version = path.join(dir, 'home', chrome, profile, 'Extensions', id, '1.0_0')
      fs.mkdirSync(version, { recursive: true })
      fs.writeFileSync(path.join(version, 'manifest.json'), JSON.stringify({ name: 'Blocker', version: '1.0' }))
      fs.writeFileSync(path.join(dir, 'home', chrome, profile, 'Preferences'), '{}')
      fs.writeFileSync(path.join(dir, 'home', chrome, profile, 'History'), '')
    }
    fs.mkdirSync(path.join(dir, 'home/Library/Caches/Google/Chrome'), { recursive: true })

    const proc = Bun.spawnSync([process.execPath, '-e', `
      const clean = await import('@system-cleaner/clean')
      const items = await clean.scanPrivacyItemsAsync()
      console.log(JSON.stringify({
        shared: items.filter(i => i.browser === 'Chrome' && i.paths.some(p => p.endsWith('Caches/Google/Chrome'))).map(i => i.id),
        extensions: clean.getAllExtensions().map(e => e.id).sort(),
      }))
    `], { cwd: path.join(import.meta.dir, '..'), env: { ...process.env, HOME: path.join(dir, 'home') }, stderr: 'pipe' })
    if (!proc.success) throw new Error(proc.stderr.toString())
    expect(JSON.parse(proc.stdout.toString().trim().split('\n').at(-1)!)).toEqual({
      shared: ['chrome::shared-cache'],
      extensions: [`chrome-Default-${id}`, `chrome-Profile 1-${id}`],
    })
  })
})
