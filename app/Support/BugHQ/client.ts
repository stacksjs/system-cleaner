/**
 * BugHQ integration for SystemCleaner (desktop agent + webview).
 *
 * Strictly opt-in by default:
 *  - Automatic sessions, uncaught errors, and failure diagnostics only leave
 *    this machine when `shareBugReports` is enabled in Settings -> Privacy.
 *  - A user can also share an individual failure report from the activity card
 *    ("Share report with BugHQ") using `consent: 'once'` (shares that single
 *    report without enabling automatic reporting) or `consent: 'always'`
 *    (enables automatic reporting and shares).
 *
 * Every path, message, stack, and extra field is scrubbed client-side before
 * serialization so local usernames (`/Users/<name>/`, `C:\Users\<name>\`,
 * `/home/<name>/`) and tokens/keys never leave the device.
 */

import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'
import { EDITION, PLATFORM } from '@system-cleaner/core'
import pkg from '../../../package.json'

type PreferenceHooks = {
  isEnabled: () => Promise<boolean>
  setEnabled: (on: boolean) => Promise<boolean>
}

let customHooks: PreferenceHooks | null = null

/** Override DB-backed preference hooks in unit tests without initializing the DB singleton. */
export function setBugHQPreferenceHooksForTests(hooks: PreferenceHooks | null): void {
  customHooks = hooks
}

async function readBugReportsEnabled(): Promise<boolean> {
  if (customHooks)
    return customHooks.isEnabled()
  const { bugReportsEnabled } = await import('../Cleanup/history')
  return bugReportsEnabled()
}

async function writeBugReportsEnabled(on: boolean): Promise<boolean> {
  if (customHooks)
    return customHooks.setEnabled(on)
  const { setBugReportsEnabled } = await import('../Cleanup/history')
  return setBugReportsEnabled(on)
}

const DEFAULT_HOST = 'https://bughq.org'
const MAX_OUTBOX = 25
const SDK_INFO = { name: 'system-cleaner.desktop', version: pkg.version }

const MACOS_HOME_RE = /\/Users\/[^/\s'"`<>),;:\]]+/g
const LINUX_HOME_RE = /\/home\/[^/\s'"`<>),;:\]]+/g
const WIN_HOME_RE = /[A-Za-z]:\\Users\\[^\\\s'"`<>),;:\]]+/g
const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/\bBearer\s+[A-Za-z0-9._~+/-]{8,}=*/gi, 'Bearer [redacted]'],
  [/\bbughq_[A-Za-z0-9_-]{8,}\b/g, 'bughq_[redacted]'],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, '[redacted-token]'],
  [/\b(LOCALTUNNELS_AUTH_KEY|AUTH_KEY|API_KEY|ACCESS_TOKEN|SECRET_KEY)=([^\s'"`;&]+)/gi, '$1=[redacted]'],
]
const SENSITIVE_KEY_RE = /^(?:password|passwd|secret|token|auth[_-]?key|api[_-]?key|access[_-]?token|refresh[_-]?token|authorization|cookie|set-cookie|private[_-]?key)$/i

export interface BugHQReportInput {
  title: string
  category?: string
  summary?: string
  issues?: string[]
  note?: string
  extra?: Record<string, unknown>
  consent?: 'auto' | 'once' | 'always'
}

export interface BugHQErrorInput {
  type?: string
  message: string
  stack?: string
  level?: 'error' | 'warning' | 'fatal'
  source?: 'agent' | 'webview' | 'schedule'
  route?: string
  extra?: Record<string, unknown>
}

export interface BugHQStatus {
  configured: boolean
  enabled: boolean
  host: string
  queuedCount: number
  lastSentAt: string | null
}

export interface BugHQSendResult {
  success: boolean
  configured: boolean
  skipped?: boolean
  queued?: boolean
  issueId?: string
  error?: string
}

let sessionId: string | null = null
let sessionStarted = false
let lastSentAt: string | null = null

export function scrubBugHQText(text: string): string {
  if (!text)
    return text
  let out = text
    .replace(MACOS_HOME_RE, '~')
    .replace(LINUX_HOME_RE, '~')
    .replace(WIN_HOME_RE, '~')
  for (const [pattern, replacement] of SECRET_PATTERNS)
    out = out.replace(pattern, replacement)
  return out
}

export function scrubBugHQValue(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined)
    return value
  if (typeof value === 'string')
    return scrubBugHQText(value)
  if (typeof value !== 'object')
    return value
  if (depth >= 5)
    return '[truncated]'
  if (Array.isArray(value))
    return value.slice(0, 60).map(item => scrubBugHQValue(item, depth + 1))
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = SENSITIVE_KEY_RE.test(k) ? '[redacted]' : scrubBugHQValue(v, depth + 1)
  }
  return out
}

export function bughqConfig(): { key: string, host: string, configured: boolean } {
  const key = (process.env.BUGHQ_KEY || '').trim()
  const host = (process.env.BUGHQ_HOST || DEFAULT_HOST).trim().replace(/\/+$/, '') || DEFAULT_HOST
  return { key, host, configured: key.length > 0 }
}

function bughqPlatform(): 'macos' | 'windows' | 'linux' {
  if (PLATFORM === 'windows') return 'windows'
  if (PLATFORM === 'linux') return 'linux'
  return 'macos'
}

function currentRelease(): string {
  return `${pkg.version}+${EDITION}`
}

function currentSessionId(): string {
  if (!sessionId)
    sessionId = crypto.randomUUID()
  return sessionId
}

function baseContexts(): Record<string, unknown> {
  return {
    app: {
      name: 'SystemCleaner',
      version: pkg.version,
      edition: EDITION,
    },
    os: {
      name: bughqPlatform(),
      release: os.release(),
      arch: process.arch,
    },
  }
}

export function outboxPath(): string {
  if (process.env.SYSTEM_CLEANER_BUGHQ_OUTBOX)
    return path.resolve(process.env.SYSTEM_CLEANER_BUGHQ_OUTBOX)
  if (process.platform === 'darwin')
    return path.join(os.homedir(), 'Library', 'Application Support', 'SystemCleaner', 'bughq-outbox.json')
  if (process.platform === 'win32')
    return path.join(process.env.LOCALAPPDATA || os.homedir(), 'SystemCleaner', 'bughq-outbox.json')
  return path.join(os.homedir(), '.local', 'share', 'system-cleaner', 'bughq-outbox.json')
}

function readOutbox(): Array<Record<string, unknown>> {
  try {
    const raw = fs.readFileSync(outboxPath(), 'utf8')
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object')) : []
  }
  catch {
    return []
  }
}

function writeOutbox(events: Array<Record<string, unknown>>): void {
  try {
    const target = outboxPath()
    fs.mkdirSync(path.dirname(target), { recursive: true })
    if (events.length === 0) {
      fs.rmSync(target, { force: true })
      return
    }
    fs.writeFileSync(target, JSON.stringify(events.slice(-MAX_OUTBOX)), { mode: 0o600 })
  }
  catch { /* Outbox persistence must never disrupt app operations. */ }
}

function enqueueOutbox(event: Record<string, unknown>): void {
  const queue = readOutbox()
  queue.push(event)
  writeOutbox(queue)
}

async function postBugHQ(
  endpoint: string,
  payload: Record<string, unknown>,
  fetchFn: typeof fetch = fetch,
): Promise<{ ok: boolean, status?: number, data?: Record<string, unknown>, error?: string }> {
  const { key, host, configured } = bughqConfig()
  if (!configured)
    return { ok: false, error: 'BugHQ is not configured in this build.' }
  try {
    const response = await fetchFn(`${host}${endpoint}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-BugHQ-Key': key,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8_000),
    })
    let data: Record<string, unknown> | undefined
    try {
      data = await response.json() as Record<string, unknown>
    }
    catch { /* 204 or non-JSON */ }
    if (response.ok)
      lastSentAt = new Date().toISOString()
    return { ok: response.ok, status: response.status, data }
  }
  catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export async function bugHQStatus(): Promise<BugHQStatus> {
  const { host, configured } = bughqConfig()
  const enabled = await readBugReportsEnabled()
  return {
    configured,
    enabled,
    host,
    queuedCount: readOutbox().length,
    lastSentAt,
  }
}

/** Flush offline queued events via BugHQ's batch endpoint. */
export async function flushBugHQOutbox(fetchFn: typeof fetch = fetch): Promise<{ flushed: number, remaining: number }> {
  const { configured } = bughqConfig()
  if (!configured || !await readBugReportsEnabled())
    return { flushed: 0, remaining: readOutbox().length }

  const queue = readOutbox()
  if (queue.length === 0)
    return { flushed: 0, remaining: 0 }

  const batch = queue.slice(0, MAX_OUTBOX)
  const res = await postBugHQ('/api/errors/batch', {
    platform: bughqPlatform(),
    release: currentRelease(),
    environment: process.env.APP_ENV || 'production',
    events: batch,
  }, fetchFn)

  if (res.ok) {
    const remaining = queue.slice(batch.length)
    writeOutbox(remaining)
    return { flushed: batch.length, remaining: remaining.length }
  }
  return { flushed: 0, remaining: queue.length }
}

/** Report a desktop launch session for release crash-free rate (opt-in only). */
export async function startBugHQSession(fetchFn: typeof fetch = fetch): Promise<boolean> {
  if (sessionStarted)
    return true
  const { configured } = bughqConfig()
  if (!configured || !await readBugReportsEnabled())
    return false

  sessionStarted = true
  const res = await postBugHQ('/api/sessions', {
    id: currentSessionId(),
    platform: bughqPlatform(),
    release: currentRelease(),
    environment: process.env.APP_ENV || 'production',
    status: 'ok',
    started_at: new Date().toISOString(),
  }, fetchFn)
  void flushBugHQOutbox(fetchFn).catch(() => {})
  return res.ok
}

/** Capture an agent or webview error (opt-in only). */
export async function captureBugHQError(
  input: BugHQErrorInput,
  fetchFn: typeof fetch = fetch,
): Promise<BugHQSendResult> {
  const { configured } = bughqConfig()
  if (!await readBugReportsEnabled())
    return { success: false, configured, skipped: true }
  if (!configured)
    return { success: false, configured: false, error: 'BugHQ is not configured in this build.' }

  const event: Record<string, unknown> = {
    platform: bughqPlatform(),
    type: scrubBugHQText(input.type || 'Error').slice(0, 255),
    message: scrubBugHQText(input.message || 'Unknown error').slice(0, 4096),
    stack: input.stack ? scrubBugHQText(input.stack).slice(0, 24 * 1024) : undefined,
    level: input.level || 'error',
    release: currentRelease(),
    environment: process.env.APP_ENV || 'production',
    session: { id: currentSessionId() },
    contexts: baseContexts(),
    tags: {
      source: input.source || 'agent',
      edition: EDITION,
      ...(input.route ? { route: scrubBugHQText(input.route).slice(0, 128) } : {}),
    },
    extra: input.extra ? scrubBugHQValue(input.extra) : undefined,
    consent: 'opt-in',
    sdk: SDK_INFO,
    timestamp: new Date().toISOString(),
  }

  const res = await postBugHQ('/api/errors', event, fetchFn)
  if (!res.ok) {
    if (!res.status || res.status >= 500 || res.status === 429) {
      enqueueOutbox(event)
      return { success: true, configured: true, queued: true }
    }
    return { success: false, configured: true, error: res.error || `HTTP ${res.status}` }
  }

  return {
    success: true,
    configured: true,
    issueId: typeof res.data?.issue === 'string' ? res.data.issue : undefined,
  }
}

/**
 * Submit a structured diagnostic failure report (e.g. from Quick Clean or VPN).
 *
 * - `consent: 'auto'` (default): sends only if `shareBugReports` is enabled.
 * - `consent: 'once'`: sends this single user-approved report without changing Settings.
 * - `consent: 'always'`: enables `shareBugReports` in Settings and sends.
 */
export async function submitBugHQReport(
  input: BugHQReportInput,
  fetchFn: typeof fetch = fetch,
): Promise<BugHQSendResult> {
  const consent = input.consent ?? 'auto'
  const { configured } = bughqConfig()

  if (consent === 'always')
    await writeBugReportsEnabled(true)

  const allowed = consent === 'once' || consent === 'always' || await readBugReportsEnabled()
  if (!allowed)
    return { success: false, configured, skipped: true }

  if (!configured) {
    return {
      success: false,
      configured: false,
      error: 'BugHQ reporting is not configured in this build (set BUGHQ_KEY).',
    }
  }

  const category = scrubBugHQText(input.category || 'general').slice(0, 64)
  const title = scrubBugHQText(input.title || 'Diagnostic report').slice(0, 240)
  const summary = scrubBugHQText(input.summary || '').slice(0, 1024)
  const issues = (input.issues || []).slice(0, 50).map(item => scrubBugHQText(String(item)).slice(0, 512))
  const message = summary ? `${title} — ${summary}` : title

  const event: Record<string, unknown> = {
    platform: bughqPlatform(),
    type: 'DiagnosticReport',
    message,
    level: 'warning',
    release: currentRelease(),
    environment: process.env.APP_ENV || 'production',
    session: { id: currentSessionId() },
    contexts: baseContexts(),
    tags: {
      report_kind: 'user_diagnostic',
      category,
      edition: EDITION,
      issue_count: String(issues.length),
    },
    fingerprint: ['desktop-report', bughqPlatform(), category, title],
    report: {
      action: category,
      summary,
      note: input.note ? scrubBugHQText(input.note).slice(0, 1024) : '',
      issues,
    },
    extra: input.extra ? scrubBugHQValue(input.extra) : undefined,
    consent: consent === 'once' ? 'manual' : 'opt-in',
    sdk: SDK_INFO,
    timestamp: new Date().toISOString(),
  }

  const res = await postBugHQ('/api/errors', event, fetchFn)
  if (!res.ok) {
    if (!res.status || res.status >= 500 || res.status === 429) {
      enqueueOutbox(event)
      return { success: true, configured: true, queued: true }
    }
    return { success: false, configured: true, error: res.error || `HTTP ${res.status}` }
  }

  return {
    success: true,
    configured: true,
    issueId: typeof res.data?.issue === 'string' ? res.data.issue : undefined,
  }
}

/** Reset module-level session flag (for unit tests). */
export function resetBugHQStateForTests(): void {
  sessionId = null
  sessionStarted = false
  lastSentAt = null
}
