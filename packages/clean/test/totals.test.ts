import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'

/** The home folder is read at load, so these run in a process with a throwaway one. */
let home = ''

beforeAll(() => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sc-totals-')))
  fs.mkdirSync(path.join(home, 'Library/Caches/inner'), { recursive: true })
  fs.writeFileSync(path.join(home, 'Library/Caches/inner/data'), Buffer.alloc(2 * 1024 * 1024, 1))
  fs.mkdirSync(path.join(home, 'project'))
  fs.writeFileSync(path.join(home, 'project/.DS_Store'), 'x')
  fs.mkdirSync(path.join(home, 'locked'), { mode: 0 })
})
afterAll(() => {
  fs.chmodSync(path.join(home, 'locked'), 0o700)
  fs.rmSync(home, { recursive: true, force: true })
})

function run(body: string): any {
  const proc = Bun.spawnSync([process.execPath, '-e', `
    const clean = await import(${JSON.stringify(path.join(import.meta.dir, '../src/index.ts'))})
    console.log(JSON.stringify(await (async () => { ${body} })()))
  `], { env: { ...process.env, HOME: home }, stderr: 'pipe' })
  if (!proc.success) throw new Error(proc.stderr.toString())
  return JSON.parse(proc.stdout.toString().trim().split('\n').at(-1)!)
}

describe('totals', () => {
  it('a dry run adds a folder inside another target once', () => {
    const { results, totalFreed } = run(`
      const target = (id, path) => ({ id, name: id, path, category: 'cache', description: '', icon: '', risk: 'safe' })
      const home = ${JSON.stringify(home)}
      return await clean.cleanTargets([target('outer', home + '/Library/Caches'), target('inner', home + '/Library/Caches/inner')], { dryRun: true })`)
    expect(results).toHaveLength(2)
    expect(results[1].freedBytes).toBeGreaterThan(0)
    expect(totalFreed).toBe(results[0].freedBytes)
  })
})

describe.if(process.platform !== 'win32' && process.getuid?.() !== 0)('finding .DS_Store files', () => {
  it('still reports what it found after one folder it may not read', () => {
    expect(run('return await clean.findDsStoreFiles()')).toEqual({ paths: [path.join(home, 'project/.DS_Store')], count: 1 })
  })
})
