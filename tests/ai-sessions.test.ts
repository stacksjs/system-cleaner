import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { Database } from 'bun:sqlite'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'
import { screenState } from './support/screen'

// Under $HOME and imported late for the reasons `bulk-delete.test.ts` gives.
const MIGRATIONS = path.join(import.meta.dir, '../database/migrations')
const DAY = 86_400_000
const A = '11111111-2222-3333-4444-555555555555'
const B = '66666666-2222-3333-4444-555555555555'

let root: string
let home: string
let ai: typeof import('../app/Support/Cleanup/ai-sessions')
let bulk: typeof import('../app/Support/Cleanup/bulk-delete')
let closeSqlite: (() => void) | undefined

function write(relative: string, ageDays = 5): string {
  const full = path.join(home, relative)
  fs.mkdirSync(path.dirname(full), { recursive: true })
  fs.writeFileSync(full, 'x'.repeat(100))
  const when = new Date(Date.now() - ageDays * DAY)
  for (let at = full; at !== home; at = path.dirname(at)) fs.utimesSync(at, when, when)
  return full
}

const idle = { isOpen: async () => new Set<string>() }
const exists = (relative: string) => fs.existsSync(path.join(home, relative))
const scan = async () => new Map((await ai.listAISessions({ home, ...idle })).map(item => [path.relative(home, item.id).replaceAll('\\', '/'), item]))

beforeAll(async () => {
  root = fs.mkdtempSync(path.join(os.homedir(), '.system-cleaner-ai-test-'))
  const dbPath = path.join(root, 'test.sqlite')
  const db = new Database(dbPath)
  for (const file of fs.readdirSync(MIGRATIONS).sort()) db.run(fs.readFileSync(path.join(MIGRATIONS, file), 'utf8'))
  db.close()
  process.env.DB_CONNECTION = 'sqlite'
  process.env.DB_DATABASE_PATH = dbPath
  ;({ closeSqlite } = await import('../app/Support/Database/store'))
  ai = await import('../app/Support/Cleanup/ai-sessions')
  bulk = await import('../app/Support/Cleanup/bulk-delete')
})

beforeEach(() => { home = fs.mkdtempSync(path.join(root, 'home-')) })
afterAll(() => {
  closeSqlite?.()
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      fs.rmSync(root, { recursive: true, force: true })
      return
    }
    catch {
      Bun.sleepSync(100)
    }
  }
})

describe('AI session data', () => {
  it('lists sessions and work folders, and nothing else in the tool folders', async () => {
    write('.codex/sessions/2026/11/02/rollout-a.jsonl')
    write('.codex/archived_sessions/rollout-b.jsonl.zst')
    write('.codex/farm-map.9FGgCxmi/out.zip')
    write('.codex/auth.json')
    write('.codex/config.toml')
    write('.codex/private/accounts.json')
    write('.codex/skills/mine/SKILL.md')
    write('.codex/plugins.disabled/x')
    write('.codex/worktrees/abc/repo/file')
    write(`.claude/projects/-p/${A}.jsonl`)
    write(`.claude/projects/-p/${A}/subagents/x.jsonl`)
    write('.claude/projects/-p/memory/MEMORY.md')
    write('.claude/settings.json')
    expect([...(await scan()).keys()].sort()).toEqual([
      `.claude/projects/-p/${A}`,
      '.codex/archived_sessions/rollout-b.jsonl.zst',
      '.codex/farm-map.9FGgCxmi',
      '.codex/sessions/2026/11/02/rollout-a.jsonl',
    ])
  })

  it('deletes a session whole and leaves project memory', async () => {
    write(`.claude/projects/-p/${A}.jsonl`)
    write(`.claude/projects/-p/${A}/subagents/x.jsonl`)
    write(`.claude/projects/-p/${B}.jsonl`)
    write('.claude/projects/-p/memory/MEMORY.md')
    const id = path.join(home, '.claude/projects/-p', A)
    const outcome = await ai.deleteAISessions([id], 'permanent', { home, ...idle })
    expect(outcome).toMatchObject({ succeeded: [id], failed: [], skipped: [] })
    expect(outcome.freedBytes).toBeGreaterThan(0)
    expect(fs.readdirSync(path.join(home, '.claude/projects/-p')).sort()).toEqual([`${B}.jsonl`, 'memory'])
  })

  it('refuses a path the scan would not list', async () => {
    const auth = write('.codex/auth.json')
    const memory = write('.claude/projects/-p/memory/MEMORY.md')
    const outcome = await ai.deleteAISessions([auth, memory, path.dirname(auth)], 'permanent', { home, ...idle })
    expect(outcome.succeeded).toEqual([])
    expect(outcome.skipped).toHaveLength(3)
    expect(exists('.codex/auth.json') && exists('.claude/projects/-p/memory/MEMORY.md')).toBe(true)
  })

  it('keeps what is in use, recent, protected, or holds a repository', async () => {
    const used = write('.codex/sessions/2026/11/02/rollout-open.jsonl')
    write('.codex/sessions/2026/11/02/rollout-new.jsonl', 0)
    const mine = write('.codex/keep-this.Ab3dEf9h/result.txt')
    write('.codex/clone.Zz3dEf9h/deep/repo/.git/HEAD')
    write(`.claude/projects/-p/${A}.jsonl`)
    write(`.claude/sessions/${process.pid}.json`)
    fs.writeFileSync(path.join(home, `.claude/sessions/${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: A }))
    await bulk.protectPath(mine)
    const options = { home, isOpen: async () => new Set([used]) }
    const items = await ai.listAISessions(options)
    expect(Object.fromEntries(items.map(item => [path.basename(item.id), item.kept]))).toEqual({
      'rollout-open.jsonl': 'Open in Codex',
      'rollout-new.jsonl': 'Used in the last 10 minutes',
      'keep-this.Ab3dEf9h': 'Protected in SystemCleaner',
      'clone.Zz3dEf9h': 'Contains a Git repository',
      [A]: 'Open in Claude Code',
    })
    const outcome = await ai.deleteAISessions(items.map(item => item.id), 'permanent', options)
    expect(outcome.succeeded).toEqual([])
    expect(outcome.skipped).toHaveLength(5)
    await bulk.unprotectPath(mine)
  })

  it('takes a database with its side files, and only when nothing has it open', async () => {
    for (const suffix of ['', '-wal', '-shm']) write(`.codex/thread_history_1.sqlite${suffix}`)
    write('.codex/state_5.sqlite')
    const id = path.join(home, '.codex/thread_history_1.sqlite')
    const unknown = await ai.deleteAISessions([id], 'permanent', { home, isOpen: async () => null })
    expect(unknown.skipped[0].reason).toContain('Could not check')
    const open = await ai.deleteAISessions([id], 'permanent', { home, isOpen: async () => new Set([`${id}-wal`]) })
    expect(open.succeeded).toEqual([])
    await ai.deleteAISessions([id], 'permanent', { home, ...idle })
    expect(fs.readdirSync(path.join(home, '.codex'))).toEqual(['state_5.sqlite'])
  })

  it('clears emptied date folders but never the sessions folder', async () => {
    const id = write('.codex/sessions/2026/11/02/rollout-a.jsonl')
    write('.codex/sessions/2026/12/01/rollout-b.jsonl')
    await ai.deleteAISessions([id], 'permanent', { home, ...idle })
    expect(fs.readdirSync(path.join(home, '.codex/sessions/2026'))).toEqual(['12'])
  })

  it('does not follow a linked folder', async () => {
    const outside = path.join(home, 'elsewhere')
    write('elsewhere/rollout-a.jsonl')
    fs.mkdirSync(path.join(home, '.codex'))
    fs.symlinkSync(outside, path.join(home, '.codex/archived_sessions'))
    expect((await scan()).size).toBe(0)
  })

  it.skipIf(process.platform !== 'darwin')('sees a file this process has open', async () => {
    const file = write('.codex/sessions/2026/11/02/rollout-a.jsonl')
    const handle = fs.openSync(file, 'r')
    try { expect([...(await ai.openFiles([file]))!]).toEqual([fs.realpathSync(file)]) }
    finally { fs.closeSync(handle) }
    expect((await ai.openFiles([file]))!.size).toBe(0)
  })

  it('knows a mktemp folder from one a person named', () => {
    for (const name of ['farm-map.9FGgCxmi', 'wheat.Joy0iwgM', 'grower-9821a2a.dcySt2an', 'drone-pd.T5UJdWTi'])
      expect(ai.isWorkFolderName(name)).toBe(true)
    for (const name of ['plugins.disabled', 'backup.20261116', 'sessions', '.tmp.Ab3dEf9h', 'notes.txt', 'Old.Original'])
      expect(ai.isWorkFolderName(name)).toBe(false)
  })
})

describe('AI Sessions screen', () => {
  const answer = {
    success: true,
    batch: 2,
    tools: { codex: 'Codex', claude: 'Claude Code' },
    groups: [{ id: 'cs', tool: 'codex', label: 'Sessions', detail: '' }, { id: 'cl', tool: 'claude', label: 'Sessions', detail: '' }],
    items: [
      { id: '/a', group: 'cs', name: 'a', bytes: 4e9, measured: true, kept: '', modifiedAt: Date.now() - 40 * DAY },
      { id: '/b', group: 'cs', name: 'b', bytes: 2e9, measured: true, kept: '', modifiedAt: Date.now() - DAY },
      { id: '/c', group: 'cs', name: 'c', bytes: 1e9, measured: true, kept: 'Open in Codex', modifiedAt: Date.now() - 40 * DAY },
      { id: '/d', group: 'cl', name: 'd', bytes: 1e9, measured: true, kept: '', modifiedAt: Date.now() - 40 * DAY },
    ],
  }

  async function screen(agree = true) {
    const sent: any[] = []
    const confirms: any[] = []
    const state = await screenState('ai-sessions', {
      window: { nativeConfirm: async (options: any) => { confirms.push(options); return agree } },
      trackRemoval: async (_options: unknown, run: (advance: () => void) => unknown) => await run(() => {}),
      fetch: async (url: string, init: { body: string }) => {
        if (url === '/api/ai-sessions') return Response.json(answer)
        const body = JSON.parse(init.body)
        sent.push(body)
        return Response.json({ success: true, succeeded: body.ids, failed: [], skipped: [], freedBytes: 1 })
      },
    })
    await state.load(false)
    return { state, sent, confirms }
  }

  it('sends one tool\'s deletable items in batches under one run', async () => {
    const { state, sent, confirms } = await screen()
    await state.remove('all')
    expect(sent.map(body => body.ids)).toEqual([['/a', '/b'], ['/d']])
    expect(sent[0].run).toBe(sent[1].run)
    expect(confirms[0].message).toContain('3 items')
    expect(confirms[0].message).toContain('1 item is in use')
  })

  it('removes only what the age filter reaches', async () => {
    const { state, sent, confirms } = await screen()
    state.days = 30
    expect(state.rows().map((row: any) => [row.key, state.rowSize(row)])).toEqual([['codex', '4.0 GB'], ['cs', '4.0 GB'], ['claude', '1.0 GB'], ['cl', '1.0 GB']])
    await state.remove('codex')
    expect(sent.map(body => body.ids)).toEqual([['/a']])
    expect(confirms[0].title).toBe('Delete all Codex data older than 30 days?')
  })

  it('deletes nothing without a yes', async () => {
    const { state, sent } = await screen(false)
    await state.remove('all')
    expect(sent).toEqual([])
    expect(state.deleting).toBe('')
  })
})
