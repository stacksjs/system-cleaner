import type { CleanTarget, PrivacyItem } from '@system-cleaner/clean'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { cleanUnprotected } from '../src/commands/clean'
import { clearPrivacyItems } from '../src/commands/privacy'
import { loadProtection, recordHistory } from '../src/support/app-data'
import { removePaths } from '../src/support/remove'
import { createDatabase, databaseIn, makeHome, rows, runCli, write } from './_cli'

let home: string
let cleanup: () => void

beforeEach(() => { ({ home, cleanup } = makeHome()) })
afterEach(() => cleanup())

const target = (id: string, folder: string): CleanTarget => ({ id, name: id, path: folder, description: '', category: 'cache', icon: '', contentsOnly: true, requiresSudo: false, risk: 'safe' })

/** Records what it was given instead of deleting it. */
function fakeClean(seen: string[]) {
  return async (targets: CleanTarget[]) => {
    seen.push(...targets.map(entry => entry.id))
    return {
      results: targets.map(entry => ({ targetId: entry.id, targetName: entry.name, freedBytes: 100, freedFormatted: '100 B', reclaimedBytes: null, heldOpen: false, errors: [], skipped: [], success: true })),
      totalFreed: targets.length * 100,
      totalFreedFormatted: '',
    }
  }
}

describe('the Protected Paths list', () => {
  it('covers the path, what is in it, and what it is in', () => {
    const isProtected = loadProtection(createDatabase(home, { protect: [path.join(home, 'a/keep')] }))
    expect(isProtected(path.join(home, 'a/keep'))).toBe(true)
    expect(isProtected(path.join(home, 'a/keep/file'))).toBe(true)
    expect(isProtected(path.join(home, 'a'))).toBe(true)
    expect(isProtected(path.join(home, 'a/keeper'))).toBe(false)
  })

  it('follows links, and ignores case where the disk does', () => {
    write(path.join(home, 'real/file'))
    fs.symlinkSync(path.join(home, 'real'), path.join(home, 'link'))
    const isProtected = loadProtection(createDatabase(home, { protect: [path.join(home, 'real')] }))
    expect(isProtected(path.join(home, 'link/file'))).toBe(true)
    if (process.platform === 'darwin')
      expect(isProtected(path.join(home, 'REAL/file'))).toBe(true)
  })

  it('is empty when the app was never opened, and creates no database', () => {
    expect(loadProtection(databaseIn(home))(home)).toBe(false)
    recordHistory({ action: 'clean-dir', startedAt: 0, done: 1, failed: 0 }, databaseIn(home))
    expect(fs.existsSync(databaseIn(home))).toBe(false)
  })

  it('can be read after the app closed its database cleanly', () => {
    const file = createDatabase(home, { protect: [path.join(home, 'keep')] })
    fs.rmSync(`${file}-wal`, { force: true })
    fs.rmSync(`${file}-shm`, { force: true })
    expect(loadProtection(file)(path.join(home, 'keep'))).toBe(true)
  })

  for (const [what, contents] of [['damaged', 'not a database, just some text that is long enough to be read as one'], ['empty', '']]) {
    it(`stops everything when the database is ${what}`, async () => {
      const file = write(databaseIn(home), contents)
      const doomed = write(path.join(home, 'doomed'))
      const seen: string[] = []
      await expect(cleanUnprotected([target('a', home)], { databaseFile: file, clean: fakeClean(seen) })).rejects.toThrow('could not be read')
      await expect(removePaths([{ path: doomed, sizeBytes: 1 }], { mode: 'permanent', source: 's', action: 'a', databaseFile: file, isSafe: () => ({ safe: true }) })).rejects.toThrow('could not be read')
      expect(seen).toEqual([])
      expect(fs.existsSync(doomed)).toBe(true)
    })
  }
})

describe('clean', () => {
  it('skips protected targets, still cleans their neighbours, and records the run', async () => {
    const caches = path.join(home, 'Caches')
    const file = createDatabase(home, { protect: [path.join(caches, 'keep')] })
    const seen: string[] = []
    const run = await cleanUnprotected([target('all', caches), target('one', path.join(caches, 'one'))], { databaseFile: file, clean: fakeClean(seen) })

    expect(seen).toEqual(['one'])
    expect(run.shielded.map(entry => entry.id)).toEqual(['all'])
    expect(rows(file, 'SELECT source, mode, item_count, failed_count, freed_bytes FROM cleanup_runs')).toEqual([{ source: 'quick-clean', mode: 'permanent', item_count: 1, failed_count: 0, freed_bytes: 100 }])
    expect(rows(file, 'SELECT kind, action, source, status FROM activity_events')).toEqual([{ kind: 'action', action: 'clean-dir', source: 'user', status: 'completed' }])
  })

  it('records nothing for a dry run, or when history is off', async () => {
    const file = createDatabase(home, { recordHistory: false })
    await cleanUnprotected([target('one', home)], { databaseFile: file, clean: fakeClean([]) })
    expect(rows(file, 'SELECT * FROM cleanup_runs')).toEqual([])
  })

  it('records nothing for a dry run with history on', async () => {
    const file = createDatabase(home)
    await cleanUnprotected([target('one', home)], { databaseFile: file, dryRun: true, clean: fakeClean([]) })
    expect(rows(file, 'SELECT * FROM cleanup_runs')).toEqual([])
  })
})

describe('purge', () => {
  function project(name: string): string {
    write(path.join(home, 'Code', name, 'package.json'), '{}')
    write(path.join(home, 'Code', name, 'bun.lock'), '')
    write(path.join(home, 'Code', name, 'node_modules/big.js'), Buffer.alloc(1_500_000, 1))
    return path.join(home, 'Code', name, 'node_modules')
  }

  it('leaves protected projects alone and records what it deleted', async () => {
    const kept = project('kept')
    const gone = project('gone')
    const file = createDatabase(home, { protect: [path.dirname(kept)] })
    const { stdout, stderr, code } = await runCli(home, ['purge', '--path', path.join(home, 'Code'), '--all'])

    expect(code, stdout + stderr).toBe(0)
    expect(fs.existsSync(kept)).toBe(true)
    expect(fs.existsSync(gone)).toBe(false)
    expect(rows(file, 'SELECT source, mode, item_count FROM cleanup_runs')).toEqual([{ source: 'developer', mode: 'permanent', item_count: 1 }])
  })

  it('deletes nothing when the list cannot be read', async () => {
    const artifact = project('any')
    write(databaseIn(home), '')
    const { stderr, code } = await runCli(home, ['purge', '--path', path.join(home, 'Code'), '--all'])
    expect(code).toBe(1)
    expect(stderr).toContain('nothing was deleted')
    expect(fs.existsSync(artifact)).toBe(true)
  })
})

describe('privacy', () => {
  const item = (id: string, file: string): PrivacyItem => ({ id, browser: 'Test', browserIcon: '', profile: '', profilePath: home, kind: 'cache', label: id, description: '', strategy: 'delete-paths', paths: [file], sizeBytes: 1, sizeFormatted: '1 B', sensitive: false, keepable: false })

  it('skips protected data and passes on the cookies to keep', async () => {
    const file = createDatabase(home, { protect: [path.join(home, 'keep')] })
    const { Database } = await import('bun:sqlite')
    const db = new Database(file)
    db.run('INSERT INTO kept_cookies (domain) VALUES (\'github.com\')')
    db.close()

    let asked: unknown
    const outcome = await clearPrivacyItems([item('a', path.join(home, 'keep/a')), item('b', path.join(home, 'b'))], {
      databaseFile: file,
      clean: async (ids, options) => {
        asked = { ids, options }
        return { cleaned: ids, skipped: [], errors: [], freedBytes: 1, freedFormatted: '1 B', keptCookies: 0 }
      },
    })
    expect(asked).toEqual({ ids: ['b'], options: { keepDomains: ['github.com'] } })
    expect(outcome.skipped.map(entry => entry.id)).toEqual(['a'])
    expect(rows(file, 'SELECT source, mode FROM cleanup_runs')).toEqual([{ source: 'privacy', mode: 'permanent' }])
  })
})
