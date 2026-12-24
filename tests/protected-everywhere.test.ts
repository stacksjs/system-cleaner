import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { findIncompleteDownloads } from '@system-cleaner/clean'
import { cleanableRoots } from '../app/Support/Cleanup/schedule'

/** "Never delete" has to hold on every route that deletes, not only the ones with a checkbox. */

let dir: string
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-protected-')) })
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

const answer = (stdout: string, exitCode: number, timedOut = false) => ({ stdout, stderr: '', exitCode, ok: exitCode === 0, timedOut })
const names = (files: Array<{ name: string }>) => files.map(file => file.name).sort()

describe('unfinished downloads', () => {
  const put = (name: string) => fs.writeFileSync(path.join(dir, name), 'part')
  const listed = () => answer(fs.readdirSync(dir).map(name => path.join(dir, name)).join('\n'), 0)

  it('leaves out protected ones', async () => {
    put('a.crdownload')
    put('b.part')
    const found = await findIncompleteDownloads(p => p.endsWith('b.part'), dir, async command => command.startsWith('find') ? listed() : answer('', 1))
    expect(names(found)).toEqual(['a.crdownload'])
  })

  it('leaves out one that is still downloading', async () => {
    put('a.crdownload')
    put('b.part')
    const found = await findIncompleteDownloads(undefined, dir, async command =>
      command.startsWith('find') ? listed() : answer(`p1\nn${path.join(dir, 'a.crdownload')}`, 1))
    expect(names(found)).toEqual(['b.part'])
  })

  it('offers nothing when lsof ran out of time or is missing', async () => {
    put('a.crdownload')
    for (const reply of [answer('', -1, true), answer('', 127)]) {
      const found = await findIncompleteDownloads(undefined, dir, async command => command.startsWith('find') ? listed() : reply)
      expect(found).toEqual([])
    }
  })
})

describe('a scheduled clean', () => {
  const caches = path.resolve('/h/Caches')
  const one = path.join(caches, 'one')
  const two = path.join(caches, 'two')
  const logs = path.resolve('/h/Logs')
  const targets = [caches, one, two, logs].map(p => ({ path: p }))

  it('cleans each folder once', () => {
    expect(cleanableRoots(targets, () => false).map(t => t.path)).toEqual([caches, logs])
  })

  it('still cleans the folders beside a protected one', () => {
    const refused = (p: string) => p === caches || p === one
    expect(cleanableRoots(targets, refused).map(t => t.path)).toEqual([two, logs])
  })
})

it('every cleaner that takes a protection check is given one', async () => {
  for (const file of ['routes/api.ts', 'app/Support/Cleanup/schedule.ts']) {
    const source = await Bun.file(file).text()
    for (const [call] of source.matchAll(/(?<!function )\b(?:cleanDsStoreFiles|cleanIncompleteDownloads|findIncompleteDownloads|cleanPrivacyItems)\([^\n]*/g))
      expect(call, file).toMatch(/protectionCheck\(\)|isProtected/)
  }
})

describe.skipIf(process.platform === 'win32')('clearing shell history', () => {
  /** HOME is read once at import, so the clean runs in a process with its own. */
  async function clear(protect: string | null): Promise<{ cleaned: string[], skipped: Array<{ id: string, reason: string }> }> {
    const script = path.join(dir, 'clear.ts')
    fs.writeFileSync(script, `
      import * as os from 'node:os'
      if (os.homedir() !== ${JSON.stringify(dir)}) throw new Error('not the temporary home')
      const { cleanPrivacyItems, scanPrivacyItemsAsync } = await import(${JSON.stringify(path.resolve('packages/clean/src/index.ts'))})
      const ids = (await scanPrivacyItemsAsync()).filter(item => item.paths.some(p => p.endsWith('.zsh_history'))).map(item => item.id)
      const outcome = await cleanPrivacyItems(ids, { isProtected: p => p === ${JSON.stringify(protect)} })
      console.log(JSON.stringify(outcome))
    `)
    const child = Bun.spawn([process.execPath, script], { cwd: process.cwd(), env: { ...process.env, HOME: dir }, stdout: 'pipe', stderr: 'pipe' })
    const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    if (code !== 0) throw new Error(err || out)
    return JSON.parse(out.trim().split('\n').at(-1)!)
  }

  beforeEach(() => {
    dir = fs.realpathSync(dir)
    fs.writeFileSync(path.join(dir, '.zsh_history'), 'secret')
    fs.mkdirSync(path.join(dir, '.zsh_sessions'))
    fs.writeFileSync(path.join(dir, '.zsh_sessions', 'one.history'), 'secret')
  })

  it('takes the copies Terminal keeps for each window too', async () => {
    expect((await clear(null)).cleaned).toHaveLength(1)
    expect(fs.existsSync(path.join(dir, '.zsh_history'))).toBe(false)
    expect(fs.existsSync(path.join(dir, '.zsh_sessions'))).toBe(false)
  })

  it('is skipped, with the reason, when one of its files is protected', async () => {
    const outcome = await clear(path.join(dir, '.zsh_history'))
    expect(outcome.cleaned).toEqual([])
    expect(outcome.skipped.map(entry => entry.reason)).toEqual(['Protected in SystemCleaner'])
    expect(fs.existsSync(path.join(dir, '.zsh_history'))).toBe(true)
    expect(fs.existsSync(path.join(dir, '.zsh_sessions', 'one.history'))).toBe(true)
  })
})
