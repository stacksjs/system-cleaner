import type { LocalSnapshot, OrphanedItem, PrivacyItem } from '@system-cleaner/clean'
import type { AppInfo, AppRemnant, StartupItem, uninstallApp } from '@system-cleaner/uninstall'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { findDuplicates } from '@system-cleaner/disk'
import { copyStillRedundant, redundantCopies } from '../src/commands/duplicates'
import { removableUnasked } from '../src/commands/leftovers'
import { selectPrivacyItems } from '../src/commands/privacy'
import { deletableDates } from '../src/commands/snapshots'
import { changeStartupItems, matchStartupItems } from '../src/commands/startup'
import { planUninstall, uninstallUnprotected } from '../src/commands/uninstall'
import { removePaths } from '../src/support/remove'
import { createDatabase, databaseIn, makeHome, rows, runCli, write } from './_cli'

let home: string
let cleanup: () => void

beforeEach(() => { ({ home, cleanup } = makeHome()) })
afterEach(() => cleanup())

const unprotected = (): boolean => false

describe('duplicates', () => {
  const contents = Buffer.alloc(2_000_000, 7)
  /** Deletes instead of using the Trash, and only what the test made. */
  const trash = async (paths: string[]) => {
    for (const file of paths) fs.rmSync(file)
    return { succeeded: paths, failed: [] }
  }

  function scan() {
    return findDuplicates({ roots: [path.join(home, 'd')] }).groups
  }

  async function remove(groups: ReturnType<typeof scan>) {
    return removePaths(redundantCopies(groups, unprotected), { mode: 'trash', source: 'duplicates', action: 'bulk-delete', databaseFile: databaseIn(home), trash, isSafe: () => ({ safe: true }), recheck: copyStillRedundant(groups) })
  }

  it('keeps one copy of every group', async () => {
    for (const name of ['a', 'b', 'c'])
      write(path.join(home, 'd', name), contents)
    const outcome = await remove(scan())
    expect(outcome.succeeded).toHaveLength(2)
    expect(fs.readdirSync(path.join(home, 'd'))).toHaveLength(1)
  })

  it('keeps the rest when the copy to keep went away after the scan', async () => {
    for (const name of ['a', 'b'])
      write(path.join(home, 'd', name), contents)
    const groups = scan()
    fs.rmSync(groups[0].files.find(file => file.keep)!.path)
    expect((await remove(groups)).succeeded).toEqual([])
    expect(fs.readdirSync(path.join(home, 'd'))).toHaveLength(1)
  })

  it('does not delete the kept file through its other name', () => {
    const a = write(path.join(home, 'd/a'), contents)
    const b = path.join(home, 'd/b')
    fs.linkSync(a, b)
    const modifiedAt = fs.statSync(a).mtime.toISOString()
    const file = (target: string, keep: boolean) => ({ path: target, name: '', directory: '', sizeBytes: contents.length, freeableBytes: contents.length, modifiedAt, keep })
    const groups = [{ id: 'x', sizeBytes: 0, sizeFormatted: '', count: 2, wastedBytes: 0, wastedFormatted: '', wastedIsUpperBound: true, files: [file(a, true), file(b, false)] }]
    expect(copyStillRedundant(groups)(b)).toContain('same file')
  })

  it('never offers a protected copy, or a group with no copy to keep', () => {
    for (const name of ['a', 'b'])
      write(path.join(home, 'd', name), contents)
    const groups = scan()
    expect(redundantCopies(groups, () => true)).toEqual([])
    expect(redundantCopies(groups.map(group => ({ ...group, files: group.files.map(file => ({ ...file, keep: false })) })), unprotected)).toEqual([])
  })

  it('lists by default, and will not delete unconfirmed', async () => {
    for (const name of ['a', 'b'])
      write(path.join(home, 'd', name), contents)
    const listed = await runCli(home, ['duplicates', 'd', '--json'])
    expect(JSON.parse(listed.stdout).groups[0].count).toBe(2)
    const preview = await runCli(home, ['duplicates', 'd', '--delete', '--dry-run', '--json'])
    expect(JSON.parse(preview.stdout).dryRun).toBe(true)
    const refused = await runCli(home, ['duplicates', 'd', '--delete', '--json'])
    expect(refused.code).toBe(1)
    expect(JSON.parse(refused.stdout).error).toContain('--yes')
    expect(fs.readdirSync(path.join(home, 'd'))).toHaveLength(2)
  })
})

describe('confirmation prompts', () => {
  it('never read a cancelled prompt as a yes', async () => {
    // Ctrl+C answers with a symbol, which is truthy, so an answer cast to a
    // boolean went ahead and deleted.
    for await (const file of new Bun.Glob('src/**/*.ts').scan(path.join(import.meta.dir, '..'))) {
      const source = await Bun.file(path.join(import.meta.dir, '..', file)).text()
      expect(source, file).not.toContain('as unknown as boolean')
    }
  })
})

describe('large-files', () => {
  it('lists, and will not delete without somebody to pick', async () => {
    const big = write(path.join(home, 'big.bin'), Buffer.alloc(2_000_000, 1))
    const { stdout } = await runCli(home, ['large-files', '.', '--min-size', '1', '--json'])
    expect(JSON.parse(stdout).files.map((file: { name: string }) => file.name)).toEqual(['big.bin'])
    const refused = await runCli(home, ['large-files', '.', '--min-size', '1', '--delete'])
    expect(refused.code).toBe(1)
    expect(refused.stderr).toContain('needs a terminal')
    expect(fs.existsSync(big)).toBe(true)
  })
})

describe('leftovers', () => {
  it('--yes leaves protected items and possible user data alone', () => {
    const item = (name: string, holdsUserData: boolean): OrphanedItem => ({ path: `/${name}`, bundleId: name, type: 'cache', sizeBytes: 1, daysSinceModified: 90, holdsUserData })
    const items = [item('cache', false), item('documents', true), item('kept', false)]
    expect(removableUnasked(items, target => target === '/kept').map(entry => entry.path)).toEqual(['/cache'])
  })
})

describe('privacy', () => {
  const item = (id: string, sensitive: boolean): PrivacyItem => ({ id, browser: 'Test', browserIcon: '', profile: '', profilePath: '', kind: 'cache', label: id, description: '', strategy: 'delete-paths', paths: [`/${id}`], sizeBytes: 1, sizeFormatted: '1 B', sensitive, keepable: false })
  const items = [item('cache', false), item('cookies', true)]

  it('takes sign-in data only when it is named', () => {
    expect(selectPrivacyItems(items, [], unprotected).map(entry => entry.id)).toEqual(['cache'])
    expect(selectPrivacyItems(items, ['cookies'], unprotected).map(entry => entry.id)).toEqual(['cookies'])
    expect(selectPrivacyItems(items, ['cookies'], () => true)).toEqual([])
    expect(() => selectPrivacyItems(items, ['nope'], unprotected)).toThrow('nope')
  })

  it.if(process.platform !== 'win32')('previews from the command line without clearing', async () => {
    const history = write(path.join(home, '.zsh_history'), 'ls')
    const id = `${process.platform === 'win32' ? 'windows' : 'macos'}::shell-history`
    const { stdout } = await runCli(home, ['privacy', '--clear', id, '--dry-run', '--json'])
    expect(JSON.parse(stdout).items.map((entry: PrivacyItem) => entry.id)).toEqual([id])
    const refused = await runCli(home, ['privacy', '--clear', id, '--json'])
    expect(refused.code).toBe(1)
    expect(fs.existsSync(history)).toBe(true)
  })
})

describe('startup', () => {
  const item = (label: string, filepath: string): StartupItem => ({ id: label, name: label, label, vendor: '', icon: '', category: 'other', scope: 'user', type: 'agent', runAtLoad: true, keepAlive: false, disabled: false, filepath, program: '', targetMissing: false })
  const items = [item('one', '/u/one.plist'), item('two', '/u/two.plist'), item('two', '/s/two.plist')]

  it('matches names exactly and refuses to guess', () => {
    expect(matchStartupItems(items, ['one', '/s/two.plist']).map(entry => entry.filepath)).toEqual(['/u/one.plist', '/s/two.plist'])
    expect(() => matchStartupItems(items, ['two'])).toThrow('/s/two.plist')
    expect(() => matchStartupItems(items, ['on'])).toThrow('No startup item')
  })

  it('does not remove a protected item, and records the rest', async () => {
    const file = createDatabase(home, { protect: ['/u/one.plist'] })
    const seen: string[] = []
    const outcome = await changeStartupItems(items, 'remove', { databaseFile: file, remove: async (paths) => { seen.push(...paths); return { succeeded: paths, failed: [] } } })
    expect(seen).toEqual(['/u/two.plist', '/s/two.plist'])
    expect(outcome.skipped.map(entry => entry.filepath)).toEqual(['/u/one.plist'])
    expect(rows(file, 'SELECT action, status FROM activity_events')).toEqual([{ action: 'remove-startup', status: 'completed' }])
  })
})

describe('snapshots', () => {
  it('only ever deletes what Time Machine manages', () => {
    const snapshot = (date: string, timeMachineManaged: boolean) => ({ date, timeMachineManaged }) as LocalSnapshot
    const list = [snapshot('2026-11-03-091500', true), snapshot('2026-11-03-101500', true), snapshot('', false)]
    expect(deletableDates(list, [])).toEqual(['2026-11-03-091500', '2026-11-03-101500'])
    expect(deletableDates(list, ['2026-11-03-101500'])).toEqual(['2026-11-03-101500'])
    expect(() => deletableDates(list, ['2025-01-01-000000'])).toThrow('Not a Time Machine snapshot')
  })
})

describe('uninstall', () => {
  const app = { name: 'Demo', bundleId: 'com.demo.app', path: '/Applications/Demo.app', sizeBytes: 100 } as AppInfo
  const remnant = (target: string, holdsUserData?: boolean): AppRemnant => ({ path: target, type: 'caches', sizeBytes: 10, exists: true, holdsUserData })
  const remnants = [remnant('/cache'), remnant('/models', true), remnant('/protected')]
  const isProtected = (target: string): boolean => target === '/protected'

  it('lists user data as kept and leaves it out of the total', () => {
    const plan = planUninstall(app, remnants, { isProtected })
    expect(plan.remove.map(entry => entry.path)).toEqual(['/cache'])
    expect(plan.kept.map(entry => entry.remnant.path)).toEqual(['/models', '/protected'])
    expect(plan.totalBytes).toBe(110)
    expect(planUninstall(app, remnants, { isProtected, includeUserData: true }).totalBytes).toBe(120)
  })

  it('refuses a protected app', () => {
    expect(() => planUninstall(app, [], { isProtected: () => true })).toThrow('protected')
  })

  it('passes the options on, keeps protected remnants, and records the run', async () => {
    const kept = write(path.join(home, 'kept'))
    const gone = write(path.join(home, 'gone'))
    const file = createDatabase(home, { protect: [kept] })
    let passed: Parameters<typeof uninstallApp>[1]
    const { result } = await uninstallUnprotected({ ...app, path: gone }, {
      mode: 'permanent',
      deep: true,
      installedBundleIds: ['com.demo.app', 'com.demo.app.beta'],
      databaseFile: file,
      uninstall: async (target, options) => {
        passed = options
        const removedPaths: string[] = []
        const errors: string[] = []
        for (const entry of [gone, kept]) {
          const removal = await options!.removePath!(entry, options!.mode!)
          if (removal.success) removedPaths.push(entry)
          else errors.push(`${entry}: ${removal.error}`)
        }
        return { app: target, removedPaths, errors, totalFreed: 1, totalFreedFormatted: '1 B', success: errors.length === 0 }
      },
    })
    expect(passed?.installedBundleIds).toEqual(['com.demo.app', 'com.demo.app.beta'])
    expect(passed?.mode).toBe('permanent')
    expect(passed?.includeUserData).toBeUndefined()
    expect(result.success).toBe(true)
    expect([fs.existsSync(gone), fs.existsSync(kept)]).toEqual([false, true])
    expect(rows(file, 'SELECT source, mode, item_count, failed_count FROM cleanup_runs')).toEqual([{ source: 'uninstall', mode: 'permanent', item_count: 1, failed_count: 0 }])
  })
})
