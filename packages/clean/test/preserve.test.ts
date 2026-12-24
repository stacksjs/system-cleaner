import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { HOME } from '@system-cleaner/core'
import { CLEAN_TARGETS } from '../src/categories'
import { cleanAll, cleanDirectory } from '../src/cleaner'
import type { PreserveRule } from '../src/preserve'
import { PRESERVE_RULES, preservedFor, removeContents, removeContentsAsync, sessionInUse } from '../src/preserve'

// A Quick Clean of "Claude Code Session History" on 2026-11-23 removed every
// project's memory/ folder along with the transcripts. These tests rebuild that
// layout in a scratch folder - never the real ~/.claude - and clean it through
// the same entry points the app and the CLI use.
//
// The scratch folder sits under the home directory, as in
// tests/held-open-accounting.test.ts, because that is the one place isCleanable
// allows on every CI runner: os.tmpdir() is /private/var/folders on macOS and
// /tmp on Linux, both refused, so every clean there would be a no-op and every
// assertion that something survived would pass vacuously. The third test below
// is the control that proves cleans really delete here.

const SCRATCH_PREFIX = '.sc-preserve-test-'
let ROOT: string
let PROJECTS: string
let RULES: PreserveRule[]

function write(rel: string, body = 'x'): void {
  const p = path.join(PROJECTS, rel)
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, body)
}

const exists = (rel: string) => fs.existsSync(path.join(PROJECTS, rel))

beforeEach(() => {
  ROOT = fs.mkdtempSync(path.join(os.homedir(), SCRATCH_PREFIX))
  PROJECTS = path.join(ROOT, '.claude', 'projects')
  RULES = [{ root: PROJECTS, pattern: ['*', 'memory'], why: 'test' }]
  write('-Users-a-app/1111.jsonl')
  write('-Users-a-app/1111/subagents/agent.jsonl')
  write('-Users-a-app/memory/MEMORY.md', '- [note](note.md)')
  write('-Users-a-app/memory/note.md', 'kept')
  write('-Users-b-lib/2222.jsonl')
  write('-Users-c-empty/memory/MEMORY.md')
})

afterEach(() => {
  const resolved = fs.realpathSync(ROOT)
  if (path.dirname(resolved) !== fs.realpathSync(os.homedir()) || !path.basename(resolved).startsWith(SCRATCH_PREFIX))
    throw new Error(`refusing to rm anything but this test's scratch folder: ${resolved}`)
  fs.rmSync(resolved, { recursive: true, force: true })
})

describe('the rule list', () => {
  it('covers Claude Code memory under the session-history target, on every platform table', () => {
    const target = CLEAN_TARGETS.find(t => t.id === 'claude-code-projects')
    expect(target).toBeDefined()
    const rule = PRESERVE_RULES.find(r => r.root === target!.path)
    expect(rule?.pattern).toEqual(['*', 'memory'])
    expect(rule?.root).toBe(path.join(HOME, '.claude', 'projects'))
  })

  it('says on the row that memory is kept', () => {
    const target = CLEAN_TARGETS.find(t => t.id === 'claude-code-projects')!
    expect(target.description).toContain('memory folder is kept')
  })
})

describe('cleaning the session history folder', () => {
  it('removes transcripts and keeps every memory folder', async () => {
    const r = await cleanDirectory(PROJECTS, RULES)
    expect(r.errors).toEqual([])
    expect(exists('-Users-a-app/1111.jsonl')).toBe(false)
    expect(exists('-Users-a-app/1111')).toBe(false)
    expect(exists('-Users-b-lib')).toBe(false)
    expect(fs.readFileSync(path.join(PROJECTS, '-Users-a-app/memory/note.md'), 'utf8')).toBe('kept')
    expect(exists('-Users-a-app/memory/MEMORY.md')).toBe(true)
    expect(exists('-Users-c-empty/memory/MEMORY.md')).toBe(true)
    expect(r.kept.length).toBe(2)
  })

  it('holds when the clean starts above the target, at ~/.claude', async () => {
    await cleanDirectory(path.join(ROOT, '.claude'), RULES)
    expect(exists('-Users-a-app/1111.jsonl')).toBe(false)
    expect(exists('-Users-a-app/memory/note.md')).toBe(true)
  })

  it('holds when the clean starts inside, at one project or its memory folder', async () => {
    await cleanDirectory(path.join(PROJECTS, '-Users-a-app'), RULES)
    expect(exists('-Users-a-app/1111.jsonl')).toBe(false)
    expect(exists('-Users-a-app/memory/note.md')).toBe(true)

    await cleanDirectory(path.join(PROJECTS, '-Users-a-app', 'memory'), RULES)
    expect(exists('-Users-a-app/memory/note.md')).toBe(true)
  })

  it('without a rule, the same clean removes everything (the old behaviour)', async () => {
    await cleanDirectory(PROJECTS, [])
    expect(fs.readdirSync(PROJECTS)).toEqual([])
  })
})

describe('sessions in use', () => {
  const OPEN = '0f8fad5b-d9cb-469f-a165-70867728950e'
  const RECENT = '7c9e6679-7425-40de-944b-e07fc1f90ae7'
  const OLD = '550e8400-e29b-41d4-a716-446655440000'

  it('keeps an open or just-written session with its folder, and takes old ones', async () => {
    const before = new Date(Date.now() - 86_400_000)
    for (const id of [OPEN, RECENT, OLD]) {
      write(`-Users-a-app/${id}.jsonl`)
      write(`-Users-a-app/${id}/subagents/agent.jsonl`)
      fs.utimesSync(path.join(PROJECTS, `-Users-a-app/${id}`), before, before)
      if (id !== RECENT) fs.utimesSync(path.join(PROJECTS, `-Users-a-app/${id}.jsonl`), before, before)
    }
    const sessions = path.join(ROOT, '.claude', 'sessions')
    fs.mkdirSync(sessions)
    fs.writeFileSync(path.join(sessions, `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: OPEN }))

    await cleanDirectory(PROJECTS, [...RULES, { root: PROJECTS, pattern: ['*', () => sessionInUse(ROOT)], why: 'test' }])

    for (const id of [OPEN, RECENT]) {
      expect(exists(`-Users-a-app/${id}.jsonl`)).toBe(true)
      expect(exists(`-Users-a-app/${id}/subagents/agent.jsonl`)).toBe(true)
    }
    expect(exists(`-Users-a-app/${OLD}.jsonl`)).toBe(false)
    expect(exists(`-Users-a-app/${OLD}`)).toBe(false)
  })

  it('covers the Claude Code and Codex targets', () => {
    const roots = PRESERVE_RULES.filter(r => r.pattern.some(segment => typeof segment === 'function')).map(r => r.root)
    for (const id of ['claude-code-projects', 'codex-sessions'])
      expect(roots).toContain(CLEAN_TARGETS.find(t => t.id === id)!.path)
  })
})

describe('preservedFor', () => {
  it('names only folders that exist and that the clean could reach', () => {
    const kept = preservedFor(PROJECTS, RULES).map(p => path.relative(fs.realpathSync(PROJECTS), p)).sort()
    expect(kept).toEqual([path.join('-Users-a-app', 'memory'), path.join('-Users-c-empty', 'memory')])
    expect(preservedFor(path.join(ROOT, 'elsewhere'), RULES)).toEqual([])
  })

  it('still applies top-level skip patterns', () => {
    const out = { errors: [] as string[], kept: [] as string[] }
    removeContents(PROJECTS, preservedFor(PROJECTS, RULES), out, [/^-Users-b-/])
    expect(exists('-Users-b-lib/2222.jsonl')).toBe(true)
    expect(exists('-Users-a-app/1111.jsonl')).toBe(false)
  })

  it('removeContentsAsync preserves kept folders and applies skip patterns asynchronously', async () => {
    const out = { errors: [] as string[], kept: [] as string[] }
    await removeContentsAsync(PROJECTS, preservedFor(PROJECTS, RULES), out, [/^-Users-b-/])
    expect(out.errors).toEqual([])
    expect(exists('-Users-b-lib/2222.jsonl')).toBe(true)
    expect(exists('-Users-a-app/1111.jsonl')).toBe(false)
    expect(exists('-Users-a-app/memory/note.md')).toBe(true)
    expect(exists('-Users-c-empty/memory/MEMORY.md')).toBe(true)
    expect(out.kept.length).toBe(3)
    expect(out.kept).toContain('-Users-b-lib')
  })

  it('preserves kept folders when passed through a symlinked root path', async () => {
    const alias = path.join(ROOT, 'projects-alias')
    fs.symlinkSync(PROJECTS, alias)
    const keepViaAlias = [path.join(alias, '-Users-a-app', 'memory')]
    const out = { errors: [] as string[], kept: [] as string[] }
    await removeContentsAsync(alias, keepViaAlias, out)
    expect(out.errors).toEqual([])
    expect(exists('-Users-a-app/memory/note.md')).toBe(true)
    expect(exists('-Users-a-app/1111.jsonl')).toBe(false)
  })

  it('cleanDirectory handles an already-empty directory without errors', async () => {
    const first = await cleanDirectory(PROJECTS, [])
    expect(first.errors).toEqual([])
    expect(fs.readdirSync(PROJECTS)).toEqual([])

    const second = await cleanDirectory(PROJECTS, [])
    expect(second.errors).toEqual([])
    expect(second.freedBytes).toBe(0)
  })

  it('removeContentsAsync batches many subdirectories including dash-prefixed names safely', async () => {
    const bulk = path.join(ROOT, 'bulk-modules')
    fs.mkdirSync(bulk, { recursive: true })
    for (let i = 0; i < 60; i++) {
      const sub = path.join(bulk, i % 5 === 0 ? `-dash-${i}` : `pkg-${i}`)
      fs.mkdirSync(sub, { recursive: true })
      fs.writeFileSync(path.join(sub, 'index.js'), 'module.exports = 1\n')
    }
    const out = { errors: [] as string[], kept: [] as string[], removedCount: 0 }
    await removeContentsAsync(bulk, [], out)
    expect(out.errors).toEqual([])
    expect(out.removedCount).toBe(60)
    expect(fs.readdirSync(bulk)).toEqual([])
  })
})

describe('cleanAll', () => {
  it('leaves caution targets out unless asked', async () => {
    const caution = CLEAN_TARGETS.filter(t => t.risk === 'caution').map(t => t.id)
    expect(caution).toContain('claude-code-projects')
    // A dry run reports what it would clean without touching anything.
    const { results } = await cleanAll({ dryRun: true, categories: ['developer'] })
    for (const id of caution)
      expect(results.some(r => r.targetId === id)).toBe(false)
  }, 120_000)
})
