import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'
import {
  captureBugHQError,
  flushBugHQOutbox,
  resetBugHQStateForTests,
  scrubBugHQText,
  scrubBugHQValue,
  setBugHQPreferenceHooksForTests,
  submitBugHQReport,
} from '../app/Support/BugHQ/client'

let tmpDir: string
let prevKey: string | undefined
let prevHost: string | undefined
let prevOutbox: string | undefined

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-bughq-test-'))
  prevKey = process.env.BUGHQ_KEY
  prevHost = process.env.BUGHQ_HOST
  prevOutbox = process.env.SYSTEM_CLEANER_BUGHQ_OUTBOX
  process.env.BUGHQ_KEY = 'bughq_test_key_123456'
  process.env.BUGHQ_HOST = 'https://bughq.example'
  process.env.SYSTEM_CLEANER_BUGHQ_OUTBOX = path.join(tmpDir, 'outbox.json')
  resetBugHQStateForTests()
})

afterEach(() => {
  setBugHQPreferenceHooksForTests(null)
  if (prevKey === undefined) delete process.env.BUGHQ_KEY
  else process.env.BUGHQ_KEY = prevKey
  if (prevHost === undefined) delete process.env.BUGHQ_HOST
  else process.env.BUGHQ_HOST = prevHost
  if (prevOutbox === undefined) delete process.env.SYSTEM_CLEANER_BUGHQ_OUTBOX
  else process.env.SYSTEM_CLEANER_BUGHQ_OUTBOX = prevOutbox
  fs.rmSync(tmpDir, { recursive: true, force: true })
  resetBugHQStateForTests()
})

describe('BugHQ desktop scrubbing', () => {
  it('anonymizes user home directories and redacts secrets', () => {
    expect(scrubBugHQText('/Users/chris/Library/Caches/Dia')).toBe('~/Library/Caches/Dia')
    expect(scrubBugHQText('/home/alex/.cache/bun')).toBe('~/.cache/bun')
    expect(scrubBugHQText('C:\\Users\\sam\\AppData\\Local')).toBe('~\\AppData\\Local')
    expect(scrubBugHQText('Bearer supersecret12345')).toBe('Bearer [redacted]')
    expect(scrubBugHQText('key bughq_abcdef123456')).toBe('key bughq_[redacted]')

    const scrubbed = scrubBugHQValue({
      path: '/Users/chris/.Trash',
      authKey: 'secret-token',
    }) as Record<string, unknown>
    expect(scrubbed.path).toBe('~/.Trash')
    expect(scrubbed.authKey).toBe('[redacted]')
  })
})

describe('BugHQ opt-in consent and offline batch outbox', () => {
  it('sends nothing when opted out and sends scrubbed report on explicit consent', async () => {
    let enabled = false
    setBugHQPreferenceHooksForTests({
      isEnabled: async () => enabled,
      setEnabled: async (on: boolean) => { enabled = on; return enabled },
    })
    const calls: Array<{ url: string, body: Record<string, any>, headers: Record<string, string> }> = []
    const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({
        url: String(url),
        body: JSON.parse(String(init?.body ?? '{}')),
        headers: (init?.headers ?? {}) as Record<string, string>,
      })
      return new Response(JSON.stringify({ ok: true, issue: 'iss_123' }), { status: 201 })
    }) as unknown as typeof fetch

    const autoErr = await captureBugHQError({ message: 'Should stay local' }, mockFetch)
    expect(autoErr.skipped).toBe(true)
    expect(calls).toHaveLength(0)

    const autoReport = await submitBugHQReport({ title: 'Quick Clean issues', consent: 'auto' }, mockFetch)
    expect(autoReport.skipped).toBe(true)
    expect(calls).toHaveLength(0)

    const manual = await submitBugHQReport({
      title: 'Quick Clean issues',
      category: 'quick-clean',
      summary: '55 cleaned · 1 failed',
      issues: ['/Users/chris/.zcompdump · ENOTDIR'],
      consent: 'once',
    }, mockFetch)
    expect(manual.success).toBe(true)
    expect(manual.issueId).toBe('iss_123')
    expect(enabled).toBe(false)
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('https://bughq.example/api/errors')
    expect(calls[0].headers['X-BugHQ-Key']).toBe('bughq_test_key_123456')
    expect(calls[0].body.consent).toBe('manual')
    expect(calls[0].body.report.issues).toEqual(['~/.zcompdump · ENOTDIR'])

    const always = await submitBugHQReport({
      title: 'Quick Clean issues',
      issues: ['/Users/chris/.zcompdump · ENOTDIR'],
      consent: 'always',
    }, mockFetch)
    expect(always.success).toBe(true)
    expect(enabled).toBe(true)
  })

  it('queues offline reports and replays them to /api/errors/batch on flush', async () => {
    setBugHQPreferenceHooksForTests({
      isEnabled: async () => true,
      setEnabled: async () => true,
    })
    let online = false
    const batchCalls: Array<{ url: string, body: Record<string, any> }> = []
    const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      if (!online)
        throw new Error('offline')
      batchCalls.push({ url: String(url), body: JSON.parse(String(init?.body ?? '{}')) })
      return new Response(JSON.stringify({ ok: true, accepted: 1 }), { status: 202 })
    }) as unknown as typeof fetch

    const queued = await submitBugHQReport({
      title: 'Offline Quick Clean issue',
      issues: ['/Users/chris/Library/Caches/Example · EPERM'],
      consent: 'auto',
    }, mockFetch)
    expect(queued.success).toBe(true)
    expect(queued.queued).toBe(true)

    online = true
    const flushed = await flushBugHQOutbox(mockFetch)
    expect(flushed).toEqual({ flushed: 1, remaining: 0 })
    expect(batchCalls).toHaveLength(1)
    expect(batchCalls[0].url).toBe('https://bughq.example/api/errors/batch')
    expect(batchCalls[0].body.events).toHaveLength(1)
    expect(batchCalls[0].body.events[0].report.issues).toEqual(['~/Library/Caches/Example · EPERM'])
  })

  it('wires opt-in UI in Settings and RemovalActivity', async () => {
    const settings = await Bun.file('resources/views/app/settings.stx').text()
    const activity = await Bun.file('resources/components/RemovalActivity.stx').text()
    expect(settings).toContain("data-switch='shareBugReports'")
    expect(activity).toContain('Send a bug report')
    expect(activity).toContain("entry.reportState === 'confirming'")
  })
})
