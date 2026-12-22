import type { ScanKind } from '../../app/Workers/scan-jobs'
import { errorText } from '../lib/page-helpers'
import { activeScan, foundAnything, ScanSessions } from '../lib/scan-sessions'

const STREAM_IDLE_TIMEOUT_MS = 60_000

/** The server's own reason for refusing, when it gave one. */
async function refusal(response: Response): Promise<string> {
  const body = await response.json().catch(() => null) as { error?: unknown } | null
  return typeof body?.error === 'string' && body.error ? body.error : `HTTP ${response.status}`
}

/** Consume complete NDJSON records, including records split across network chunks. */
async function streamMeasurements(endpoint: string, data: Record<string, unknown>, onUpdate: (sizes: Record<string, number>) => void) {
  const controller = new AbortController()
  let idleTimer: ReturnType<typeof setTimeout> | undefined
  const resetIdle = () => {
    if (idleTimer) clearTimeout(idleTimer)
    idleTimer = setTimeout(() => controller.abort(), STREAM_IDLE_TIMEOUT_MS)
  }
  resetIdle()
  let response: Response
  try {
    response = await fetch(endpoint, {
      method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...data, stream: true }),
      signal: controller.signal,
    })
  }
  catch (err) {
    if (idleTimer) clearTimeout(idleTimer)
    throw err instanceof Error && err.name === 'AbortError'
      ? new Error('Measurement timed out while waiting for the local agent')
      : err
  }
  if (!response.ok || !response.body) {
    if (idleTimer) clearTimeout(idleTimer)
    throw new Error(await refusal(response))
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let pending = ''
  let result: { success?: boolean, complete?: boolean, sizes?: Record<string, number>, unmeasured?: string[], stale?: boolean, error?: string } | undefined
  const sizes: Record<string, number> = {}
  const handleLine = (line: string) => {
    const trimmed = line.trim()
    if (!trimmed) return
    let record: { success?: boolean, complete?: boolean, sizes?: Record<string, number>, unmeasured?: string[], stale?: boolean, error?: string }
    try {
      record = JSON.parse(trimmed)
    }
    catch {
      return
    }
    if (record.sizes && typeof record.sizes === 'object') {
      Object.assign(sizes, record.sizes)
      onUpdate({ ...sizes })
    }
    if (record.complete) result = record
  }
  try {
    while (true) {
      resetIdle()
      const { value, done } = await reader.read()
      pending += decoder.decode(value, { stream: !done })
      let end: number
      while ((end = pending.indexOf('\n')) >= 0) {
        const line = pending.slice(0, end)
        pending = pending.slice(end + 1)
        handleLine(line)
      }
      if (done) {
        if (pending.trim()) handleLine(pending)
        break
      }
    }
  }
  catch (err) {
    if (err instanceof Error && err.name === 'AbortError')
      throw new Error('Measurement timed out while waiting for the local agent')
    throw err
  }
  finally {
    if (idleTimer) clearTimeout(idleTimer)
    try { reader.releaseLock() }
    catch {}
  }
  if (!result?.success) throw new Error(result?.error || 'Measurement stream ended before completion')
  return result
}

const scanSessions = new ScanSessions(undefined, (session) => {
  if (session.parameters.backgroundRefresh) return
  const names = { tree: 'Disk Usage', 'large-files': 'Large Files', duplicates: 'Duplicates', similar: 'Similar Images' }
  const routes = { tree: '/app/disk', 'large-files': '/app/large-files', duplicates: '/app/duplicates', similar: '/app/similar' }
  const failed = session.status === 'failed'
  void window.notifyIfAway({
    title: `${names[session.kind]} scan ${failed ? 'could not finish' : 'finished'}`,
    body: failed ? 'Open SystemCleaner to see why and try again.' : 'Your results are ready.',
    route: routes[session.kind],
    elapsedMs: (session.finishedAt ?? Date.now()) - (session.startedAt ?? Date.now()),
  })
})
type ScanPage = {
  $el: HTMLElement,
  scanning: boolean, cancelling: boolean, cancelled: boolean, scanId: string, scanStatus: string,
  scanProgress: string, scanProgressPath: string, scanStalled?: boolean,
  /** Why the last scan failed, or what a cancelled one left behind. */
  scanError: string, scanNotice: string,
  scanRoot?: string, root?: string, customRoot?: string, minSizeMB?: number, resultMinSizeMB?: number,
  threshold?: number, includeDependencies?: boolean, sortBy?: string, keeperRule?: string,
  selected?: string[], filter?: string, activeCategory?: string,
  scanned: boolean, applyResult: (result: Record<string, unknown>) => void,
  toast: (message: string, type: string) => void,
}
const PRESET_ROOTS = new Set(['', 'Downloads', 'Desktop', 'Documents', 'Movies', 'Music', 'Pictures', 'Library'])
const pageState = new Map<ScanKind, Record<string, unknown>>()
const bindings = new Map<ScanKind, { owner: HTMLElement, detach: () => void }>()
window.addEventListener('stx:navigate', () => {
  for (const [kind, binding] of bindings) {
    if (binding.owner.isConnected) continue
    binding.detach()
    bindings.delete(kind)
  }
})
const savedFields = ['selected', 'filter', 'activeCategory', 'scanRoot', 'customRoot', 'minSizeMB', 'root', 'threshold', 'includeDependencies', 'sortBy', 'keeperRule'] as const

function attachScanPage(page: ScanPage, kind: ScanKind): void {
  Object.assign(page, pageState.get(kind) ?? {})
  let previousId: string | undefined
  let lastProgressKey = ''
  let lastProgressAt = 0
  const detach = scanSessions.subscribe(kind, (session) => {
    if (previousId !== undefined && previousId !== session.id) {
      page.selected = []
      lastProgressKey = ''
      lastProgressAt = Date.now()
    }
    previousId = session.id
    page.scanId = session.id
    page.scanStatus = session.status
    page.scanning = activeScan(session)
    page.cancelling = session.status === 'cancelling'
    page.cancelled = session.status === 'cancelled'
    if (typeof session.parameters.path === 'string') {
      if (kind === 'similar') {
        page.root = session.parameters.path
        page.customRoot = PRESET_ROOTS.has(session.parameters.path) ? '' : session.parameters.path
      }
      else {
        page.scanRoot = session.parameters.path
        page.customRoot = PRESET_ROOTS.has(session.parameters.path) ? '' : session.parameters.path
      }
    }
    if (typeof session.parameters.minSizeMB === 'number') page.minSizeMB = session.parameters.minSizeMB
    if (typeof session.parameters.threshold === 'number') page.threshold = session.parameters.threshold
    if (typeof session.parameters.includeDependencies === 'boolean') page.includeDependencies = session.parameters.includeDependencies
    const failed = session.status === 'failed'
    const before = failed || page.cancelled ? scanSessions.scanBefore(session) : undefined
    const own = failed ? undefined : session.result ?? session.progress.snapshot
    // A cancelled scan that found nothing is not a finding of nothing.
    const result = before?.result ?? (page.cancelled && own && !foundAnything(own) ? undefined : own)
    page.applyResult(result ?? {})
    page.scanned = !!result
    page.resultMinSizeMB = Number((before ?? session).parameters.minSizeMB) || page.minSizeMB
    page.scanError = failed
      ? `Could not finish scanning${before ? ', so these are the last results' : ''}. ${errorText(session.result?.error)}`
      : ''
    page.scanNotice = !page.cancelled ? ''
      : before ? 'Scan cancelled, so these are the results from before.'
        : result ? 'Scan cancelled. These are the results found before it stopped.'
          : 'Scan cancelled before it found anything.'
    const elapsedMs = Math.max(0, (session.finishedAt ?? Date.now()) - (session.startedAt ?? Date.now()))
    const elapsed = Math.round(elapsedMs / 1000)
    const scannedCount = session.progress?.scanned ?? 0
    const measuredBytes = session.progress?.measuredBytes ?? 0
    const progressPath = session.progress?.path ?? ''
    const count = scannedCount.toLocaleString()
    page.scanProgress = session.status === 'queued' ? 'Queued behind another scan'
      : `${page.cancelling ? 'Cancelling… · ' : ''}${count} items · ${elapsed}s`
    page.scanProgressPath = progressPath
    if (page.scanning) {
      const progressKey = `${scannedCount}:${measuredBytes}:${progressPath}`
      const now = Date.now()
      if (progressKey !== lastProgressKey) {
        lastProgressKey = progressKey
        lastProgressAt = now
      }
      page.scanStalled = (scannedCount === 0 && elapsedMs >= 8000)
        || (lastProgressAt > 0 && now - lastProgressAt >= 15000)
    }
    else {
      lastProgressKey = ''
      lastProgressAt = 0
      page.scanStalled = false
    }
  })
  // STX's navigate event follows the content swap and precedes the next
  // route's setup. Detach that route's observer, never the shared scan itself.
  bindings.get(kind)?.detach()
  bindings.set(kind, { owner: page.$el, detach: () => {
    pageState.set(kind, Object.fromEntries(savedFields.map(key => [key, Array.isArray(page[key]) ? [...page[key] as unknown[]] : page[key]])))
    detach()
  } })
}
function startScanPage(page: ScanPage, kind: ScanKind, parameters: Record<string, unknown>): void {
  void scanSessions.start(kind, parameters).catch((error) => {
    // A scan that began and then failed has already said so.
    if (!page.scanning && !page.scanError) page.scanError = `Could not start scanning. ${errorText(error)}`
  })
}
function cancelScanPage(page: ScanPage, kind: ScanKind): void {
  void scanSessions.cancel(kind).catch(error => page.toast(`Could not cancel the scan. ${errorText(error)}`, 'error'))
}

/** Consume progressive NDJSON scan records (progress, batches, and completion). */
async function streamScanRecords(
  endpoint: string,
  data: Record<string, unknown>,
  onRecord: (record: Record<string, unknown>) => void,
  externalSignal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const controller = new AbortController()
  let timedOut = false
  let idleTimer: ReturnType<typeof setTimeout> | undefined
  const resetIdle = () => {
    if (idleTimer) clearTimeout(idleTimer)
    idleTimer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, STREAM_IDLE_TIMEOUT_MS)
  }
  const onExternalAbort = () => controller.abort(externalSignal?.reason)
  if (externalSignal?.aborted) {
    controller.abort(externalSignal.reason)
  }
  else {
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true })
  }
  resetIdle()

  let response: Response
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...data, stream: true }),
      signal: controller.signal,
    })
  }
  catch (err) {
    if (idleTimer) clearTimeout(idleTimer)
    externalSignal?.removeEventListener('abort', onExternalAbort)
    if (timedOut)
      throw new Error('Scan timed out while waiting for the local agent')
    throw err
  }
  if (!response.ok) {
    if (idleTimer) clearTimeout(idleTimer)
    externalSignal?.removeEventListener('abort', onExternalAbort)
    throw new Error(await refusal(response))
  }

  const contentType = response.headers.get('content-type') || ''
  if (!contentType.includes('ndjson') || !response.body) {
    try {
      const json = await response.json() as Record<string, unknown>
      onRecord({ ...json, complete: true })
      return json
    }
    finally {
      if (idleTimer) clearTimeout(idleTimer)
      externalSignal?.removeEventListener('abort', onExternalAbort)
    }
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let pending = ''
  let finalRecord: Record<string, unknown> | undefined
  const handleLine = (line: string) => {
    const trimmed = line.trim()
    if (!trimmed) return
    let record: Record<string, unknown>
    try { record = JSON.parse(trimmed) as Record<string, unknown> }
    catch { return }
    onRecord(record)
    if (record.complete) finalRecord = record
  }
  try {
    while (true) {
      resetIdle()
      const { value, done } = await reader.read()
      pending += decoder.decode(value, { stream: !done })
      let end: number
      while ((end = pending.indexOf('\n')) >= 0) {
        handleLine(pending.slice(0, end))
        pending = pending.slice(end + 1)
      }
      if (done) {
        if (pending.trim()) handleLine(pending)
        break
      }
    }
  }
  catch (err) {
    if (timedOut)
      throw new Error('Scan timed out while waiting for the local agent')
    throw err
  }
  finally {
    if (idleTimer) clearTimeout(idleTimer)
    externalSignal?.removeEventListener('abort', onExternalAbort)
    try { reader.releaseLock() }
    catch {}
  }
  if (!finalRecord)
    throw new Error('Scan stream ended before completion')
  return finalRecord
}

declare global {
  interface Window {
    streamMeasurements: typeof streamMeasurements
    streamScanRecords: typeof streamScanRecords
    scanSessions: ScanSessions
    attachScanPage: typeof attachScanPage
    startScanPage: typeof startScanPage
    cancelScanPage: typeof cancelScanPage
  }
}
window.streamMeasurements = streamMeasurements
window.streamScanRecords = streamScanRecords
window.scanSessions = scanSessions
window.attachScanPage = attachScanPage
window.startScanPage = startScanPage
window.cancelScanPage = cancelScanPage
export {}
