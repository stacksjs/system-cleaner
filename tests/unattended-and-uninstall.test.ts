import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { Database } from 'bun:sqlite'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'
import { ensureSchema } from '../app/Desktop/server'

/**
 * The scheduled clean and the uninstaller delete on their own judgement, so
 * both run for real here: in a child process whose home folder is a temporary
 * one. The child refuses to start if that did not take.
 */
const ROOT = path.join(import.meta.dir, '..')
let home: string
let database: string

beforeAll(() => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'system-cleaner-home-')))
  database = path.join(home, 'test.sqlite')
  ensureSchema(database, path.join(ROOT, 'database/migrations'))
})
afterAll(() => fs.rmSync(home, { recursive: true, force: true }))

async function inTemporaryHome<T>(body: string): Promise<T> {
  const script = path.join(home, `run-${Math.random().toString(36).slice(2)}.ts`)
  fs.writeFileSync(script, `
    import * as os from 'node:os'
    import * as fs from 'node:fs'
    import * as path from 'node:path'
    if (os.homedir() !== ${JSON.stringify(home)}) throw new Error('not the temporary home: ' + os.homedir())
    const from = (file: string) => import(${JSON.stringify(`${ROOT}/`)} + file)
    ${body}
  `)
  const child = Bun.spawn([process.execPath, script], {
    cwd: ROOT,
    env: { ...process.env, HOME: home, DB_CONNECTION: 'sqlite', DB_DATABASE_PATH: database, SYSTEM_CLEANER_AGENT: '1' },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  if (code !== 0) throw new Error(err || out)
  return JSON.parse(out.trim().split('\n').at(-1)!) as T
}

const put = (relative: string, text = 'data') => {
  const full = path.join(home, relative)
  fs.mkdirSync(path.dirname(full), { recursive: true })
  fs.writeFileSync(full, text)
  return full
}
const has = (relative: string) => fs.existsSync(path.join(home, relative))

describe.skipIf(process.platform !== 'darwin')('a scheduled clean', () => {
  it('cleans what was chosen, and leaves protected, risky and git-tracked folders', async () => {
    const result = await inTemporaryHome<Record<string, any>>(`
      const { CLEAN_TARGETS } = await from('packages/clean/src/index.ts')
      const { isPermissionGated } = await from('packages/core/src/index.ts')
      const { saveCleanScheduleRow, getCleanScheduleRow, listAllCleanupRuns, sqlite } = await from('app/Support/Database/store.ts')
      const own = CLEAN_TARGETS.filter(t => t.path.startsWith(os.homedir() + '/') && !t.requiresSudo && !isPermissionGated(t.path))
      const apart = []
      for (const t of own.filter(t => t.risk !== 'caution')) {
        if (!apart.some(o => o.path.startsWith(t.path + '/') || t.path.startsWith(o.path + '/') || o.path === t.path)) apart.push(t)
      }
      const [plain, guarded] = apart
      const risky = own.find(t => t.risk === 'caution')
      const file = t => path.join(t.path, 'inner', 'kept.bin')
      for (const t of [plain, guarded, risky]) {
        fs.mkdirSync(path.dirname(file(t)), { recursive: true })
        fs.writeFileSync(file(t), Buffer.alloc(50_000, 1))
      }
      const now = new Date().toISOString()
      sqlite().query('INSERT INTO protected_paths (path, created_at, updated_at) VALUES (?, ?, ?)').run(path.dirname(file(guarded)), now, now)
      saveCleanScheduleRow({ enabled: true, frequency: 'daily', hour: 3, minute: 0, weekday: 0, day: 1,
        targetIds: JSON.stringify([plain.id, guarded.id, risky.id, 'no-such-target']), includePrivacy: false, emptyTrash: false })
      const { runScheduledClean } = await from('app/Support/Cleanup/schedule.ts')
      const outcome = await runScheduledClean()
      console.log(JSON.stringify({
        outcome,
        left: [plain, guarded, risky].map(t => fs.existsSync(file(t))),
        run: listAllCleanupRuns()[0], runs: listAllCleanupRuns().length, row: getCleanScheduleRow(),
      }))
    `)
    expect(result.left).toEqual([false, true, true])
    expect(result.outcome).toMatchObject({ targets: 1, errors: [] })
    expect(result.outcome.freedBytes).toBeGreaterThanOrEqual(50_000)
    expect(result.runs).toBe(1)
    expect(result.run).toMatchObject({ source: 'schedule', mode: 'permanent', item_count: 1, freed_bytes: result.outcome.freedBytes })
    expect(result.row).toMatchObject({ last_freed_bytes: result.outcome.freedBytes })
    expect(result.row.last_status).toStartWith('Cleaned 1 item(s)')
  }, 60_000)
})

describe.skipIf(process.platform !== 'darwin')('uninstalling an app', () => {
  const app = (name: string, id: string) => put(`Applications/${name}.app/Contents/Info.plist`, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${id}</string><key>CFBundleName</key><string>${name}</string></dict></plist>`)
  const remove = (name: string, paths: string[]) => inTemporaryHome<any>(`
    const { uninstall } = await from('app/Support/Cleanup/uninstall.ts')
    const at = relative => path.join(os.homedir(), relative)
    console.log(JSON.stringify(await uninstall(at('Applications/${name}.app'), ${JSON.stringify(paths)}.map(at), 'permanent')))
  `)

  it('removes the app and its own files, and nothing the scan did not find', async () => {
    app('Zqtest', 'org.zqtest.app')
    app('Zqtest Pro', 'org.zqtest.app.pro')
    put('Library/Caches/org.zqtest.app/a')
    put('Library/Caches/org.zqtest.app.pro/a')
    put('Documents/letter.txt')
    const result = await remove('Zqtest', ['Applications/Zqtest.app', 'Library/Caches/org.zqtest.app', 'Library/Caches/org.zqtest.app.pro', 'Documents/letter.txt'])
    expect(result.app).toBe('Zqtest')
    expect(result.outcome.succeeded).toHaveLength(2)
    expect([has('Applications/Zqtest.app'), has('Library/Caches/org.zqtest.app')]).toEqual([false, false])
    expect([has('Applications/Zqtest Pro.app'), has('Library/Caches/org.zqtest.app.pro/a'), has('Documents/letter.txt')]).toEqual([true, true, true])
  }, 60_000)

  it('does nothing for a system app or something that is not an app', async () => {
    app('Zqsystem', 'com.apple.finder')
    expect(await remove('Zqsystem', ['Applications/Zqsystem.app'])).toBeNull()
    expect(await remove('Missing', ['Documents/letter.txt'])).toBeNull()
    expect([has('Applications/Zqsystem.app'), has('Documents/letter.txt')]).toEqual([true, true])
  }, 60_000)
})
