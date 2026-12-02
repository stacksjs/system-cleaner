type RemovalState = 'running' | 'complete' | 'partial' | 'failed'
type ReportState = 'idle' | 'sending' | 'sent' | 'error'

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

  return {
    state: isIncomplete ? (madeChanges || result.historyError || (skipped.length > 0 && !failed.length && !result.error) ? 'partial' : 'failed') : 'complete',
    detail: detail.join(' · ') || result.error || entry.target,
    issues: [...new Set([result.error, result.historyError, ...failed.map(issueText), ...skipped.map(issueText)].filter((issue): issue is string => Boolean(issue)))],
    madeChanges,
  } satisfies Pick<RemovalEntry, 'state' | 'detail' | 'issues'> & { madeChanges: boolean }
}

async function trackRemoval<T extends RemovalResult>(
  options: RemovalOptions,
  run: (advance: (done: number, meta?: RemovalProgressMeta) => void) => Promise<T>,
): Promise<T> {
  const startedAt = Date.now()
  let entry: RemovalEntry = {
    ...options,
    id: ++nextId,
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
  }
  publish(entry)
  try {
    const result = await run((done, meta) => {
      entry = {
        ...entry,
        done,
        current: meta?.current ?? entry.current,
        freedSoFar: typeof meta?.freedBytes === 'number' ? meta.freedBytes : entry.freedSoFar,
        elapsedText: formatElapsed(startedAt),
      }
      publish(entry)
    })
    const { madeChanges, ...summary } = summarize(result, entry)
    entry = { ...entry, ...summary, current: '', elapsedText: formatElapsed(startedAt) }
    publish(entry)
    if (madeChanges || summary.state === 'failed') {
      const title = summary.state === 'complete'
        ? entry.finished
        : summary.state === 'partial'
          ? 'Cleanup finished with issues'
          : 'Removal couldn’t finish'
      const subtitle = entry.target && entry.target !== title ? entry.target : undefined
      const detail = summary.state === 'complete' ? summary.detail : `${entry.target} · ${summary.detail}`
      void window.notifyCleanup(title, detail, subtitle)
    }
    if ((summary.state === 'partial' || summary.state === 'failed') && entry.issues.length > 0)
      void sendBugHQReportForEntry(entry.id, 'auto')
    return result
  }
  catch (error) {
    const message = error instanceof Error && error.message ? error.message : ''
    entry = {
      ...entry,
      state: 'failed',
      current: '',
      elapsedText: formatElapsed(startedAt),
      detail: 'Couldn’t confirm the result. Refresh the list before trying again.',
      issues: message ? [message] : [],
    }
    publish(entry)
    void window.notifyCleanup('Removal couldn’t finish', message ? `${entry.target} · ${message}` : entry.target, entry.target)
    if (entry.issues.length > 0)
      void sendBugHQReportForEntry(entry.id, 'auto')
    throw error
  }
}

async function sendBugHQReportForEntry(
  id: number,
  consent: 'auto' | 'once' | 'always',
  prompt = false,
): Promise<void> {
  const share = (window as unknown as {
    shareBugHQReport?: (
      payload: {
        title: string
        category?: string
        summary?: string
        issues?: string[]
        consent?: 'auto' | 'once' | 'always'
      },
      options?: { prompt?: boolean },
    ) => Promise<{ success: boolean, configured?: boolean, skipped?: boolean, queued?: boolean, error?: string }>
  }).shareBugHQReport
  if (typeof share !== 'function')
    return

  const current = entries.find(e => e.id === id)
  if (!current || current.issues.length === 0 || current.reportState === 'sending' || current.reportState === 'sent')
    return

  if (consent !== 'auto' && !prompt) {
    publish({ ...current, reportState: 'sending', reportMessage: '' })
  }

  const res = await share({
    title: `${current.target} issues`,
    category: current.target.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'cleanup',
    summary: current.detail,
    issues: current.issues,
    consent,
  }, { prompt })

  const latest = entries.find(e => e.id === id)
  if (!latest)
    return

  if (res.skipped) {
    if (latest.reportState === 'sending')
      publish({ ...latest, reportState: 'idle', reportMessage: '' })
    return
  }

  if (res.success) {
    publish({
      ...latest,
      reportState: 'sent',
      reportMessage: res.queued ? 'Queued for BugHQ (will send when online)' : 'Shared with BugHQ',
    })
  }
  else if (consent !== 'auto' || prompt) {
    publish({
      ...latest,
      reportState: 'error',
      reportMessage: res.error || 'Could not send report.',
    })
  }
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
    async shareReport(id: number) {
      await sendBugHQReportForEntry(id, 'once', true)
    },
    headline(entry: RemovalEntry) {
      if (entry.state === 'running') return entry.title
      if (entry.state === 'complete') return entry.finished
      return entry.state === 'partial' ? 'Some items need attention' : 'Removal couldn’t finish'
    },
    description(entry: RemovalEntry) {
      if (entry.state === 'running') {
        const parts: string[] = []
        if (entry.current) parts.push(entry.current)
        else if (entry.target) parts.push(entry.target)
        if (entry.freedSoFar > 0) parts.push(`${formatSize(entry.freedSoFar)} freed so far`)
        return parts.join(' · ')
      }
      const needsAttention = entry.state === 'partial' || entry.state === 'failed'
      return needsAttention && entry.detail !== entry.target ? `${entry.target} · ${entry.detail}` : entry.detail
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

Object.assign(window, { removalActivityPanel, trackRemoval })
