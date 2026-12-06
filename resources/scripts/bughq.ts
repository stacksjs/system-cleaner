/**
 * Webview error bridge and opt-in diagnostic reporter for BugHQ.
 *
 * Captures uncaught webview exceptions and unhandled promise rejections,
 * scrubs local usernames from paths before leaving the window, and forwards
 * them to `/api/bughq-error` — where the agent enforces the user's opt-in
 * `shareBugReports` preference before sending anything over the network.
 */
import { showMessageBox } from '@stacksjs/desktop/browser'
import { formatReadableError } from '../lib/error-messages'

interface BugHQReportPayload {
  title: string
  category?: string
  summary?: string
  issues?: string[]
  note?: string
  consent?: 'auto' | 'once' | 'always'
}

interface BugHQReportResponse {
  success: boolean
  configured?: boolean
  skipped?: boolean
  queued?: boolean
  issueId?: string
  error?: string
}

function scrubPaths(text: string): string {
  return text
    .replace(/\/Users\/[^/\s'"`<>),;:\]]+/g, '~')
    .replace(/\/home\/[^/\s'"`<>),;:\]]+/g, '~')
    .replace(/[A-Za-z]:\\Users\\[^\\\s'"`<>),;:\]]+/g, '~')
}

let recentCount = 0
let windowStart = Date.now()

function allowClientReport(): boolean {
  const now = Date.now()
  if (now - windowStart > 60_000) {
    windowStart = now
    recentCount = 0
  }
  if (recentCount >= 10)
    return false
  recentCount++
  return true
}

function postWebviewError(type: string, message: string, stack?: string): void {
  if (!message || !allowClientReport())
    return
  void fetch('/api/bughq-error', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    keepalive: true,
    body: JSON.stringify({
      type: scrubPaths(type).slice(0, 128),
      message: scrubPaths(message).slice(0, 2000),
      stack: stack ? scrubPaths(stack).slice(0, 12_000) : undefined,
      route: window.location.pathname,
    }),
  }).catch(() => {})
}

async function askReportConsent(): Promise<'once' | 'always' | null> {
  try {
    const answer = await showMessageBox({
      type: 'info',
      title: 'Share report with BugHQ',
      message: 'Share this failure report with BugHQ?',
      detail: 'Sends the error summary, app version, and OS details so issues like this can be fixed. Personal paths are shortened to ~/ before sending, and no files or usernames are included.',
      buttons: ['Share Once', 'Share & Always Opt In', 'Cancel'],
      defaultButton: 0,
      cancelButton: 2,
    })
    if (answer.response === 0) return 'once'
    if (answer.response === 1) return 'always'
    return null
  }
  catch {
    return null
  }
}

async function shareBugHQReport(
  payload: BugHQReportPayload,
  options?: { prompt?: boolean },
): Promise<BugHQReportResponse> {
  let consent = payload.consent ?? 'auto'
  if (options?.prompt) {
    const choice = await askReportConsent()
    if (!choice)
      return { success: false, skipped: true }
    consent = choice
  }
  try {
    const response = await fetch('/api/bughq-report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...payload,
        consent,
        title: scrubPaths(payload.title || 'Diagnostic report'),
        summary: payload.summary ? scrubPaths(payload.summary) : undefined,
        issues: Array.isArray(payload.issues) ? payload.issues.map(scrubPaths) : [],
      }),
    })
    return await response.json() as BugHQReportResponse
  }
  catch (err) {
    return { success: false, error: err instanceof Error ? err.message : 'Could not reach the local agent.' }
  }
}

window.addEventListener('error', (event) => {
  const err = event.error instanceof Error ? event.error : null
  postWebviewError(
    err?.name || 'Error',
    err?.message || event.message || 'Uncaught error',
    err?.stack,
  )
})

window.addEventListener('unhandledrejection', (event) => {
  const reason = event.reason
  if (reason instanceof Error) {
    postWebviewError(reason.name || 'UnhandledRejection', reason.message, reason.stack)
  }
  else if (typeof reason === 'string' && reason) {
    postWebviewError('UnhandledRejection', reason)
  }
})

Object.assign(window, { shareBugHQReport, formatReadableError })
