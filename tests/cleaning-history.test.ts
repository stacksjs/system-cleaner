import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'

/** What cleaning leaves in the history, through the same routes the screens call. */
let root: string
let store: typeof import('../app/Support/Database/store')
let activity: typeof import('../app/Support/Activity/history')
let history: typeof import('../app/Support/Cleanup/history')
const routes = new Map<string, (request: Request) => Response | Promise<Response>>()
const before = { path: process.env.DB_DATABASE_PATH, agent: process.env.SYSTEM_CLEANER_AGENT }

beforeAll(async () => {
  // Under home: the route refuses anything outside it.
  root = fs.mkdtempSync(path.join(os.homedir(), '.system-cleaner-test-'))
  process.env.DB_DATABASE_PATH = path.join(root, 'test.sqlite')
  process.env.SYSTEM_CLEANER_AGENT = '1'
  const { ensureSchema } = await import('../app/Desktop/server')
  ensureSchema(process.env.DB_DATABASE_PATH, path.join(import.meta.dir, '../database/migrations'))
  store = await import('../app/Support/Database/store')
  store.closeSqlite()
  activity = await import('../app/Support/Activity/history')
  history = await import('../app/Support/Cleanup/history')
  const register = (await import('../routes/api')).default
  const add = async (name: string, handler: (request: Request) => Promise<Response>) => {
    routes.set(name, activity.trackActivity(name.slice(1), handler))
  }
  await register({ post: add, get: add } as never)
})

afterAll(() => {
  store?.closeSqlite()
  if (before.path === undefined) delete process.env.DB_DATABASE_PATH
  else process.env.DB_DATABASE_PATH = before.path
  if (before.agent === undefined) delete process.env.SYSTEM_CLEANER_AGENT
  else process.env.SYSTEM_CLEANER_AGENT = before.agent
  fs.rmSync(root, { recursive: true, force: true })
})

beforeEach(() => {
  store.sqlite().run('DELETE FROM cleanup_runs')
  store.sqlite().run('DELETE FROM activity_events')
})

const call = async (route: string, body: unknown = {}) => {
  const response = await routes.get(route)!(new Request(`http://127.0.0.1/api${route}`, { method: 'POST', body: JSON.stringify(body) }))
  return { status: response.status, json: await response.json() as Record<string, any> }
}
function folder(name: string): string {
  const full = path.join(root, name)
  fs.mkdirSync(full, { recursive: true })
  fs.writeFileSync(path.join(full, 'data.bin'), Buffer.alloc(200_000, 1))
  return full
}
const actions = () => store.sqlite().query('SELECT action, status FROM activity_events').all()

describe('one click, many folders', () => {
  it('is one clean in the history and one entry in the timeline', async () => {
    const run = 'run-0001-abcd'
    const results = await Promise.all(['a', 'b', 'c'].map(name => call('/clean-dir', { path: folder(name), run })))
    expect(results.every(result => result.json.success)).toBe(true)
    const rows = store.listAllCleanupRuns()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ source: 'quick-clean', mode: 'permanent', item_count: 3 })
    expect(rows[0].freed_bytes).toBe(results.reduce((sum, result) => sum + result.json.freedBytes, 0))
    expect(actions()).toEqual([{ action: 'clean-dirs', status: 'completed' }])
  })

  it('says a run was partial when one of its folders was refused', async () => {
    const run = 'run-0002-abcd'
    await call('/clean-dir', { path: folder('d'), run, source: 'developer' })
    expect((await call('/clean-dir', { path: '/etc', run, source: 'developer' })).status).toBe(403)
    expect(actions()).toEqual([{ action: 'clean-developer', status: 'partial' }])
    expect(store.listAllCleanupRuns()[0].source).toBe('developer')
  })

  it('keeps separate clicks, and cleans without a run, apart', async () => {
    await call('/clean-dir', { path: folder('e'), run: 'run-0003-abcd' })
    await call('/clean-dir', { path: folder('f'), run: 'run-0004-abcd' })
    await call('/clean-dir', { path: folder('g') })
    await call('/clean-dir', { path: folder('h'), run: '../bad' })
    expect(store.listAllCleanupRuns()).toHaveLength(4)
  })

  it('writes nothing while history is off', async () => {
    await history.setHistoryEnabled(false)
    try {
      await call('/clean-dir', { path: folder('i'), run: 'run-0005-abcd' })
      await call('/clean-dir', { path: folder('j'), run: 'run-0005-abcd' })
      expect(store.listAllCleanupRuns()).toHaveLength(0)
      expect(actions()).toHaveLength(0)
    }
    finally { await history.setHistoryEnabled(true) }
  })
})

it('counts bytes as reclaimed when the Trash is emptied, not when files go in', () => {
  const run = { itemCount: 1, failedCount: 0, freedBytes: 100 }
  store.insertCleanupRun({ ...run, source: 'large-files', mode: 'trash' })
  expect(store.getCleanupRunTotals().lifetimeBytes).toBe(0)
  store.insertCleanupRun({ ...run, source: 'trash', mode: 'permanent' })
  expect(store.getCleanupRunTotals()).toEqual({ lifetimeBytes: 100, runCount: 2 })
})

describe('how long activity is kept', () => {
  const DAY = 86_400_000
  const age = (days: number, status = 'completed') => store.insertActivityEvent({
    kind: 'action', action: 'disk-scan', source: 'user', status, startedAt: Date.now() - days * DAY, finishedAt: 0, ownerPid: 0,
  })

  it('is forever unless Settings says otherwise', async () => {
    age(4000)
    expect((await call('/app-preferences')).json.historyDays).toBe(0)
    expect(activity.trimActivity()).toBe(0)
  })

  it('deletes what is older, and keeps the totals and anything still running', async () => {
    age(100)
    age(10)
    age(100, 'running')
    store.insertCleanupRun({ source: 'trash', mode: 'permanent', itemCount: 1, failedCount: 0, freedBytes: 7 })
    expect((await call('/app-preferences-save', { historyDays: 90 })).json.historyDays).toBe(90)
    const left = store.sqlite().query('SELECT status FROM activity_events WHERE action = ?').all('disk-scan')
    expect(left).toEqual([{ status: 'completed' }, { status: 'running' }])
    expect(store.getCleanupRunTotals().lifetimeBytes).toBe(7)
    expect((await call('/app-preferences')).json.recordHistory).toBe(true)
    await call('/app-preferences-save', { historyDays: 0 })
  })

  it('refuses a number Settings does not offer', async () => {
    expect((await call('/app-preferences-save', { historyDays: 1 })).status).toBe(400)
  })

  it('finds events by date through an index', () => {
    const plan = store.sqlite().query('EXPLAIN QUERY PLAN SELECT * FROM activity_events WHERE started_at >= 1 AND started_at < 2').all()
    expect(JSON.stringify(plan)).toContain('activity_events_started_at')
  })
})

describe('sharing a report', () => {
  const recorded = () => store.sqlite().query('SELECT status FROM activity_events WHERE action = ?').all('bughq-report')
  const report = (body: object) => activity.trackActivity('bughq-report', async () => Response.json(body))(new Request('http://127.0.0.1/', { method: 'POST' }))

  it('is not listed as failed when sharing is off and nothing was sent', async () => {
    const response = await report({ success: false, configured: true, skipped: true })
    expect(await response.json()).toMatchObject({ skipped: true })
    expect(recorded()).toEqual([])
  })

  it('is listed when it was sent, or tried', async () => {
    await report({ success: true, configured: true })
    await report({ success: false, configured: true, error: 'HTTP 400' })
    expect(recorded()).toEqual([{ status: 'completed' }, { status: 'failed' }])
  })
})
