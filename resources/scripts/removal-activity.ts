import { clipboard } from '@stacksjs/desktop/browser'
import { formatReadableError } from '../lib/error-messages'
import { bounceDock, hapticNotification } from '../lib/native-bridge'

type RemovalState = 'running' | 'complete' | 'partial' | 'failed'
type ActivityKind = 'removal' | 'error'
/**
 * The report flow, shown in the card itself rather than a native dialog, so
 * every step is visible and none of them can fail silently:
 * idle → confirming (inline consent) → sending → sent | error (retry).
 * `unavailable` means this build has no BugHQ key, so the card offers Copy
 * details instead of a button that can never succeed.
 */
type ReportState = 'idle' | 'confirming' | 'sending' | 'sent' | 'error' | 'unavailable'
type CopyState = 'idle' | 'copied' | 'error'

interface RemovalStat {
  text: string
  tone: 'good' | 'warn' | 'muted'
}

interface RemovalOptions {
  title: string
  finished: string
  target: string
  verb?: string
  trash?: boolean
  total?: number
}

interface RemovalResult {
  success?: boolean
  succeeded?: unknown[]
  removed?: unknown[] | number
  cleaned?: unknown[]
  shredded?: unknown[]
  targets?: number
  skipped?: unknown[]
  failed?: unknown[]
  errors?: unknown[]
  error?: string
  freedBytes?: number
  freedFormatted?: string
  measuredBytes?: number
  measured?: boolean
  heldOpen?: boolean
  keptCookies?: number
  historyError?: string
}

interface RemovalProgressMeta {
  current?: string
  freedBytes?: number
}

interface RemovalEntry extends RemovalOptions {
  id: number
  kind: ActivityKind
  state: RemovalState
  detail: string
  issues: string[]
  done: number
  current: string
  freedSoFar: number
  startedAt: number
  elapsedText: string
  reportState: ReportState
  reportMessage: string
  copyState: CopyState
  stats: RemovalStat[]
  failedCount: number
}

interface ErrorNoticeInput {
  title?: string
  message: string
  technical?: string
  category?: string
}

const activityChanged = new EventTarget()
let entries: RemovalEntry[] = []
let nextId = 0
let elapsedTimer: ReturnType<typeof setInterval> | null = null

function formatElapsed(startedAt: number): string {
  const seconds = Math.max(0, Math.floor((Date.now() - startedAt) / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  return `${minutes}m ${seconds % 60}s`
}

function syncElapsedTimer(): void {
  const hasRunning = entries.some(entry => entry.state === 'running')
  if (hasRunning && !elapsedTimer) {
    elapsedTimer = setInterval(() => {
      if (!entries.some(entry => entry.state === 'running')) {
        syncElapsedTimer()
        return
      }
      entries = entries.map(entry =>
        entry.state === 'running' ? { ...entry, elapsedText: formatElapsed(entry.startedAt) } : entry,
      )
      activityChanged.dispatchEvent(new Event('change'))
    }, 1000)
  }
  else if (!hasRunning && elapsedTimer) {
    clearInterval(elapsedTimer)
    elapsedTimer = null
  }
}

function removeEntry(id: number) {
  entries = entries.filter(entry => entry.id !== id)
  syncElapsedTimer()
  activityChanged.dispatchEvent(new Event('change'))
}

function publish(entry: RemovalEntry) {
  entries = [entry, ...entries.filter(previous => previous.id !== entry.id
    && (entry.state !== 'complete' || previous.state !== 'complete'))]
  syncElapsedTimer()
  activityChanged.dispatchEvent(new Event('change'))
}

function issueText(detail: unknown): string {
  if (typeof detail === 'string') return detail
  if (!detail || typeof detail !== 'object') return ''
  const { path, error, reason } = detail as { path?: string, error?: string, reason?: string }
  const message = error || reason || ''
  return path && message ? `${path} · ${message}` : message
}

function formatSize(bytes: number) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const unit = Math.max(0, Math.min(Math.floor(Math.log10(bytes) / 3), units.length - 1))
  const size = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(bytes / 1000 ** unit)
  return `${size} ${units[unit]}`
}

function summarize(result: RemovalResult, entry: RemovalEntry) {
  const reportedCount = result.succeeded ?? result.removed ?? result.cleaned ?? result.shredded ?? result.targets
  const count = Array.isArray(reportedCount) ? reportedCount.length : reportedCount
  const skipped = result.skipped || []
  const failed = [...(result.failed || []), ...(result.errors || [])]
  const isIncomplete = result.success === false || skipped.length > 0 || failed.length > 0 || Boolean(result.error || result.historyError)
  const madeChanges = (count ?? 0) > 0 || (result.freedBytes ?? 0) > 0 || result.measured === false
  const changedLabel = entry.verb || (entry.trash ? 'moved' : 'removed')
  const detail: string[] = []
  if (count !== undefined) detail.push(`${count} ${changedLabel}`)
  if (skipped.length) detail.push(`${skipped.length} skipped`)
  if (failed.length) detail.push(`${failed.length} failed`)
  if (result.keptCookies) detail.push(result.keptCookies + (result.keptCookies === 1 ? ' cookie kept' : ' cookies kept'))
  if (entry.trash && madeChanges) detail.push('Space is reclaimed when you empty the Trash.')
  else if (result.heldOpen) detail.push('Space will be reclaimed when apps close the files.')
  else if (result.freedBytes && result.measured !== false) detail.push((result.freedFormatted || formatSize(result.freedBytes)) + ' freed')
  else if (result.measuredBytes) detail.push(formatSize(result.measuredBytes) + ' measured')

  const stats: RemovalStat[] = []
  const freedText = result.freedBytes && result.measured !== false && !entry.trash && !result.heldOpen
    ? (result.freedFormatted || formatSize(result.freedBytes))
    : ''
  if (freedText) stats.push({ text: `${freedText} freed`, tone: 'good' })
  if (count !== undefined && count > 0) stats.push({ text: `${count} ${changedLabel}`, tone: 'muted' })
  if (failed.length) stats.push({ text: `${failed.length} couldn’t be removed`, tone: 'warn' })
  if (skipped.length) stats.push({ text: `${skipped.length} skipped`, tone: 'muted' })

  return {
    stats,
    failedCount: failed.length + skipped.length,
    state: isIncomplete ? (madeChanges || result.historyError || (skipped.length > 0 && !failed.length && !result.error) ? 'partial' : 'failed') : 'complete',
    detail: detail.join(' · ') || result.error || entry.target,
    issues: [...new Set([result.error, result.historyError, ...failed.map(issueText), ...skipped.map(issueText)].filter((issue): issue is string => Boolean(issue)))],
    madeChanges,
  } satisfies Pick<RemovalEntry, 'state' | 'detail' | 'issues' | 'stats' | 'failedCount'> & { madeChanges: boolean }
}

async function trackRemoval<T extends RemovalResult>(
  options: RemovalOptions,
  run: (advance: (done: number, meta?: RemovalProgressMeta) => void) => Promise<T>,
): Promise<T> {
  const startedAt = Date.now()
  let entry: RemovalEntry = {
    ...options,
    id: ++nextId,
    kind: 'removal',
    state: 'running',
    detail: options.target,
    issues: [],
    done: 0,
    current: '',
    freedSoFar: 0,
    startedAt,
    elapsedText: '0s',
    reportState: 'idle',
    reportMessage: '',
    copyState: 'idle',
    stats: [],
    failedCount: 0,
  }
  let publishedRunning = false
  const showRunningTimer = setTimeout(() => {
    if (entry.state === 'running') {
      publishedRunning = true
      publish(entry)
    }
  }, 450)
  try {
    const result = await run((done, meta) => {
      entry = {
        ...entry,
        done,
        current: meta?.current ?? entry.current,
        freedSoFar: typeof meta?.freedBytes === 'number' ? meta.freedBytes : entry.freedSoFar,
        elapsedText: formatElapsed(startedAt),
      }
      if (publishedRunning || (entry.total && done > 0)) {
        publishedRunning = true
        publish(entry)
      }
    })
    if (typeof clearTimeout === 'function') clearTimeout(showRunningTimer)
    const { madeChanges, ...summary } = summarize(result, entry)
    entry = { ...entry, ...summary, current: '', elapsedText: formatElapsed(startedAt) }
    // Deliver completions and issue-free results as native macOS Notification
    // Center banners instead of leaving floating in-app toast cards on screen.
    // Only keep an in-app diagnostic sheet when there are inspectable per-path
    // failures or BugHQ details the user can review.
    if ((summary.state === 'complete' || summary.issues.length === 0) && summary.state !== 'failed') {
      removeEntry(entry.id)
      hapticNotification(summary.state === 'complete' ? 'success' : 'warning')
    }
    else if (summary.state === 'failed' && summary.issues.length === 0) {
      removeEntry(entry.id)
      hapticNotification('error')
    }
    else {
      publish(entry)
      hapticNotification(summary.state === 'partial' ? 'warning' : 'error')
      if (summary.state === 'failed' && typeof document !== 'undefined' && typeof document.hasFocus === 'function' && !document.hasFocus())
        bounceDock('critical')
    }
    if (madeChanges || summary.state === 'failed' || summary.state === 'partial') {
      const title = summary.state === 'complete'
        ? entry.finished
        : summary.state === 'partial'
          ? 'Cleanup finished with issues'
          : 'Removal couldn’t finish'
      const subtitle = entry.target && entry.target !== title ? entry.target : undefined
      const detail = summary.state === 'complete' ? summary.detail : `${entry.target} · ${summary.detail}`
      if (summary.state === 'failed' && typeof window.nativeNotify === 'function')
        // With issues to list, the card above is already on screen.
        void window.nativeNotify(detail, { title, subtitle, type: 'error', card: summary.issues.length === 0 })
      else
        void window.notifyCleanup(title, detail, subtitle)
    }
    if ((summary.state === 'partial' || summary.state === 'failed') && entry.issues.length > 0) {
      const id = entry.id
      // Hide Send a bug report up front on a build that cannot send one;
      // Copy details stays.
      void canReport().then((ok) => {
        if (!ok && entries.find(e => e.id === id)?.reportState === 'idle') update(id, { reportState: 'unavailable' })
      })
      void sendBugHQReportForEntry(id, 'auto')
    }
    return result
  }
  catch (error) {
    if (typeof clearTimeout === 'function') clearTimeout(showRunningTimer)
    const rawMessage = error instanceof Error && error.message ? error.message : ''
    const formatted = formatReadableError(rawMessage, 'Couldn’t confirm the result. Refresh the list before trying again.')
    entry = {
      ...entry,
      state: 'failed',
      current: '',
      elapsedText: formatElapsed(startedAt),
      detail: formatted.readable,
      issues: formatted.technical ? [formatted.technical] : [],
      stats: [],
      failedCount: 0,
    }
    publish(entry)
    hapticNotification('error')
    if (typeof document !== 'undefined' && typeof document.hasFocus === 'function' && !document.hasFocus())
      bounceDock('critical')
    void window.notifyCleanup('Removal couldn’t finish', formatted.readable ? `${entry.target} · ${formatted.readable}` : entry.target, entry.target)
    if (entry.issues.length > 0)
      void sendBugHQReportForEntry(entry.id, 'auto')
    throw error
  }
}

let lastErrorNoticeKey = ''
let lastErrorNoticeAt = 0

/**
 * Show an in-app error notification card with a human-readable message.
 * Internal defects are forwarded to BugHQ automatically when opted in. An
 * ordinary error (a denied permission, a missing file) never is, whatever the
 * setting: it is only sent if the user presses "Notify BugHQ" in the card.
 */
function reportErrorNotice(input: ErrorNoticeInput): number | null {
  const formatted = formatReadableError(input.technical || input.message)
  const title = (input.title || 'Something went wrong').trim()
  const category = (input.category || 'SystemCleaner').trim()
  const readable = input.message && input.message !== input.technical ? input.message.trim() : formatted.readable
  const technical = formatted.technical || readable

  const dedupeKey = `${title}|${technical}`
  const now = Date.now()
  if (dedupeKey === lastErrorNoticeKey && now - lastErrorNoticeAt < 3000)
    return null
  lastErrorNoticeKey = dedupeKey
  lastErrorNoticeAt = now

  const id = ++nextId
  const entry: RemovalEntry = {
    id,
    kind: 'error',
    title,
    finished: title,
    target: category,
    state: 'failed',
    detail: readable,
    issues: [technical],
    done: 0,
    current: '',
    freedSoFar: 0,
    startedAt: now,
    elapsedText: '0s',
    reportState: 'idle',
    reportMessage: '',
    copyState: 'idle',
    stats: [],
    failedCount: 0,
  }
  publish(entry)
  void canReport().then((ok) => {
    if (!ok && entries.find(e => e.id === id)?.reportState === 'idle')
      update(id, { reportState: 'unavailable' })
  })
  if (formatted.isInternalBug)
    void sendBugHQReportForEntry(id, 'auto')
  return id
}

interface ShareResponse {
  success: boolean
  configured?: boolean
  skipped?: boolean
  queued?: boolean
  issueId?: string
  error?: string
}

type ShareFn = (
  payload: { title: string, category?: string, summary?: string, issues?: string[], consent?: 'auto' | 'once' | 'always' },
  options?: { prompt?: boolean },
) => Promise<ShareResponse>

function shareFn(): ShareFn | null {
  const share = (window as unknown as { shareBugHQReport?: ShareFn }).shareBugHQReport
  return typeof share === 'function' ? share : null
}

/**
 * Whether this build can send reports at all, asked of the agent once.
 * A build without a BugHQ key answers `configured: false`; offering a Share
 * button there only produces an error after the user has already said yes.
 */
let reportingConfigured: Promise<boolean> | null = null
function canReport(): Promise<boolean> {
  reportingConfigured ??= fetch('/api/bughq-status', { method: 'POST' })
    .then(response => response.json())
    .then((status: { configured?: boolean }) => status.configured !== false)
    .catch(() => true)
  return reportingConfigured
}

function update(id: number, patch: Partial<RemovalEntry>): RemovalEntry | null {
  const current = entries.find(e => e.id === id)
  if (!current) return null
  const next = { ...current, ...patch }
  publish(next)
  return next
}

function reportFailure(res: ShareResponse): string {
  if (res.configured === false) return 'Bug reports aren’t available in this build. Copy the details instead.'
  return `Couldn’t send the report${res.error ? `: ${res.error}` : '.'}`
}

async function sendBugHQReportForEntry(id: number, consent: 'auto' | 'once' | 'always'): Promise<void> {
  const share = shareFn()
  const current = entries.find(e => e.id === id)
  if (!share || !current || current.issues.length === 0 || current.reportState === 'sending' || current.reportState === 'sent')
    return

  const manual = consent !== 'auto'
  if (manual) update(id, { reportState: 'sending', reportMessage: 'Sending the report…' })

  let res: ShareResponse
  try {
    res = await share({
      title: `${current.target} issues`,
      category: current.target.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'cleanup',
      summary: current.detail,
      issues: current.issues,
      consent,
    })
  }
  catch (error) {
    res = { success: false, error: error instanceof Error ? error.message : undefined }
  }

  // An automatic report the user has not opted into is skipped quietly;
  // the card keeps offering the manual button.
  if (res.skipped) {
    if (manual) update(id, { reportState: 'error', reportMessage: 'The report wasn’t sent. Try again.' })
    return
  }

  if (res.success) {
    const reference = res.issueId ? ` Reference ${res.issueId.slice(0, 8)}.` : ''
    update(id, {
      reportState: 'sent',
      reportMessage: res.queued
        ? 'Report saved. It will be sent when you’re back online.'
        : manual ? `Report sent. Thank you.${reference}` : `Report sent automatically.${reference}`,
    })
    return
  }

  if (res.configured === false) {
    reportingConfigured = Promise.resolve(false)
    update(id, { reportState: 'unavailable', reportMessage: manual ? reportFailure(res) : '' })
    return
  }
  if (manual) update(id, { reportState: 'error', reportMessage: reportFailure(res) })
}

function displayIssue(issue: string): { path: string, reason: string } {
  const short = issue.replace(/\/Users\/[^/\s]+/g, '~')
  const at = short.lastIndexOf(' · ')
  return at === -1 ? { path: '', reason: short } : { path: short.slice(0, at), reason: short.slice(at + 3) }
}

function removalActivityPanel() {
  let refresh: () => void
  let lastAnnouncement = ''
  return {
    entries,
    announcement: '',
    init() {
      refresh = () => {
        this.entries = entries
        const latest = entries[0]
        if (!latest) return
        const key = `${latest.id}:${latest.state}`
        if (key === lastAnnouncement) return
        lastAnnouncement = key
        this.announcement = [this.headline(latest), this.description(latest)].join(' ')
      }
      refresh()
      activityChanged.addEventListener('change', refresh)
    },
    stop() { activityChanged.removeEventListener('change', refresh) },
    dismiss(id: number) {
      entries = entries.filter(entry => entry.id !== id || entry.state === 'running')
      syncElapsedTimer()
      activityChanged.dispatchEvent(new Event('change'))
    },
    dismissAll() {
      entries = entries.filter(entry => entry.state === 'running')
      syncElapsedTimer()
      activityChanged.dispatchEvent(new Event('change'))
    },
    dismissibleCount() {
      return this.entries.filter((entry: RemovalEntry) => entry.state !== 'running').length
    },
    async askToShare(id: number) {
      if (!(await canReport())) {
        update(id, { reportState: 'unavailable', reportMessage: 'Bug reports aren’t available in this build. Copy the details instead.' })
        return
      }
      update(id, { reportState: 'confirming', reportMessage: '' })
    },
    cancelShare(id: number) {
      update(id, { reportState: 'idle', reportMessage: '' })
    },
    async share(id: number, always: boolean) {
      await sendBugHQReportForEntry(id, always ? 'always' : 'once')
    },
    async notifyBugHQ(id: number) {
      await sendBugHQReportForEntry(id, 'once')
    },
    async copyDetails(id: number) {
      const entry = entries.find(e => e.id === id)
      if (!entry) return
      const text = [`${this.headline(entry)}`, entry.detail, '', ...entry.issues.map(issue => `- ${issue.replace(/\/Users\/[^/\s]+/g, '~')}`)].join('\n')
      // NSPasteboard through the bridge: navigator.clipboard in a WKWebView
      // needs a user gesture the bridge does not always carry.
      try {
        await clipboard.writeText(text)
        update(id, { copyState: 'copied' })
      }
      catch {
        update(id, { copyState: 'error' })
      }
      setTimeout(() => {
        const latest = entries.find(e => e.id === id)
        if (latest && latest.copyState !== 'idle') update(id, { copyState: 'idle' })
      }, 2400)
    },
    issuePath(issue: string) { return displayIssue(issue).path },
    issueReason(issue: string) { return displayIssue(issue).reason },
    // A partial result names the freed space in its heading; don't repeat it.
    visibleStats(entry: RemovalEntry) {
      return entry.state === 'partial' ? entry.stats.filter(stat => stat.tone !== 'good') : entry.stats
    },
    canAskToShare(entry: RemovalEntry) {
      return entry.reportState === 'idle' || entry.reportState === 'error'
    },
    headline(entry: RemovalEntry) {
      if (entry.kind === 'error') return entry.title || 'Something went wrong'
      if (entry.state === 'running') return entry.title
      if (entry.state === 'complete') return entry.finished
      if (entry.state === 'partial') {
        const freed = entry.stats.find(stat => stat.tone === 'good')
        return freed ? `${entry.target} freed ${freed.text.replace(/ freed$/, '')}` : `${entry.target} finished with issues`
      }
      return 'Removal couldn’t finish'
    },
    description(entry: RemovalEntry) {
      if (entry.kind === 'error') return entry.detail
      if (entry.state === 'running') {
        const parts: string[] = []
        if (entry.current) parts.push(entry.current)
        else if (entry.target) parts.push(entry.target)
        if (entry.freedSoFar > 0) parts.push(`${formatSize(entry.freedSoFar)} freed so far`)
        return parts.join(' · ')
      }
      if (entry.state === 'partial' && entry.failedCount > 0) {
        const items = entry.failedCount === 1 ? '1 item was' : `${entry.failedCount} items were`
        return `${items} left in place. The list below says why.`
      }
      if (entry.state === 'failed') return entry.detail !== entry.target ? `${entry.target} · ${entry.detail}` : entry.detail
      // The chips carry the numbers; keep only the sentences (the Trash and
      // held-open notes) so the line under the heading never repeats them.
      return entry.stats.length ? entry.detail.split(' · ').filter(part => part.endsWith('.')).join(' ') : entry.detail
    },
    progressText(entry: RemovalEntry) {
      const verb = entry.verb || (entry.trash ? 'moved' : 'removed')
      if (entry.total) {
        const pct = Math.min(100, Math.round((entry.done / entry.total) * 100))
        return `${entry.done} of ${entry.total} ${verb} (${pct}%) · ${entry.elapsedText}`
      }
      return `Working · ${entry.elapsedText}`
    },
  }
}

Object.assign(window, { removalActivityPanel, trackRemoval, reportErrorNotice })
