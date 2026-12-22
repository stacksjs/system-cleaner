import type { ScanKind, ScanResult, ScanSession } from '../../app/Workers/scan-jobs'
import { extraCopyBytes } from './duplicate-totals'
import { formatSize } from './page-helpers'

const endpoints: Record<ScanKind, string> = { tree: '/api/disk-scan', 'large-files': '/api/large-files', duplicates: '/api/duplicates-scan', similar: '/api/similar-images-scan' }
type ScanFetch = (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => ReturnType<typeof fetch>
const MAX_POLL_FAILURES = 6
export function foundAnything(result: ScanResult): boolean {
  const rows = result.files ?? result.groups
  return Array.isArray(rows) && rows.length > 0
}
export const activeScan = (session: ScanSession) => ['queued', 'running', 'cancelling'].includes(session.status)

type Matcher = (path: string) => boolean

/** `result` without the matching paths and with its totals recounted, or null when none of them are in it. */
function withoutPaths(kind: ScanKind, result: ScanResult, matches: Matcher): ScanResult | null {
  const res = { ...result }
  let changed = false
  if (kind === 'large-files' && Array.isArray(res.files)) {
    const prev = res.files as Array<{ path: string, sizeBytes?: number }>
    let removedBytes = 0
    const kept = prev.filter((f) => {
      if (matches(f.path)) {
        removedBytes += Number(f.sizeBytes || 0)
        changed = true
        return false
      }
      return true
    })
    if (changed) {
      res.files = kept
      res.matched = Math.max(kept.length, Number(res.matched || 0) - (prev.length - kept.length))
      res.totalBytes = Math.max(0, Number(res.totalBytes || 0) - removedBytes)
    }
  }
  else if (kind === 'duplicates' && Array.isArray(res.groups)) {
    const prev = res.groups as Array<{ sizeBytes?: number, count?: number, wastedBytes?: number, wastedFormatted?: string, wastedIsUpperBound?: boolean, files: Array<{ path: string, sizeBytes?: number, freeableBytes?: number, keep?: boolean }> }>
    const nextGroups = prev.map((g) => {
      const surviving = g.files.filter(f => !matches(f.path))
      if (surviving.length !== g.files.length) changed = true
      if (surviving.length < 2) return null
      const fixedFiles = surviving.some(f => f.keep)
        ? surviving
        : surviving.map((f, idx) => (idx === 0 ? { ...f, keep: true } : f))
      const wastedBytes = extraCopyBytes(fixedFiles, g.sizeBytes)
      return { ...g, count: fixedFiles.length, wastedBytes, wastedFormatted: formatSize(wastedBytes), files: fixedFiles }
    }).filter((g): g is NonNullable<typeof g> => g !== null)
    if (changed) {
      const duplicateCount = nextGroups.reduce((sum, g) => sum + Math.max(0, g.files.length - 1), 0)
      const wastedBytes = nextGroups.reduce((sum, g) => sum + Number(g.wastedBytes || 0), 0)
      res.groups = nextGroups
      res.groupCount = nextGroups.length
      res.duplicateCount = duplicateCount
      res.wastedBytes = wastedBytes
      res.wastedFormatted = formatSize(wastedBytes)
      res.wastedIsUpperBound = nextGroups.some(g => g.wastedIsUpperBound)
    }
  }
  else if (kind === 'similar' && Array.isArray(res.groups)) {
    const prev = res.groups as Array<{ keeperPath?: string, count?: number, wastedBytes?: number, wastedFormatted?: string, files: Array<{ path: string, sizeBytes?: number }> }>
    const nextGroups = prev.map((g) => {
      const surviving = g.files.filter(f => !matches(f.path))
      if (surviving.length !== g.files.length) changed = true
      if (surviving.length < 2) return null
      const keeper = surviving.find(f => f.path === g.keeperPath) ?? surviving[0]
      const totalGroupBytes = surviving.reduce((sum, f) => sum + Number(f.sizeBytes || 0), 0)
      const wastedBytes = Math.max(0, totalGroupBytes - Number(keeper?.sizeBytes || 0))
      return { ...g, keeperPath: keeper?.path ?? g.keeperPath, count: surviving.length, wastedBytes, wastedFormatted: formatSize(wastedBytes), files: surviving }
    }).filter((g): g is NonNullable<typeof g> => g !== null)
    if (changed) {
      const grouped = nextGroups.reduce((sum, g) => sum + g.files.length, 0)
      const totalWastedBytes = nextGroups.reduce((sum, g) => sum + Number(g.wastedBytes || 0), 0)
      res.groups = nextGroups
      res.grouped = grouped
      res.totalWastedBytes = totalWastedBytes
      res.totalWastedFormatted = formatSize(totalWastedBytes)
    }
  }
  return changed ? res : null
}

/** Agent sessions outlive routes; one client owns polling for every attached view. */
export class ScanSessions {
  private sessions = new Map<ScanKind, ScanSession>()
  private listeners = new Map<ScanKind, Set<(session: ScanSession) => void>>()
  private awaitingStart = new Map<ScanKind, string | undefined>()
  private timer?: ReturnType<typeof setTimeout>
  private pending?: Promise<void>
  private cancelling = new Set<string>()
  private generation = 0
  private consecutivePollFailures = 0
  /** The last list worth showing for each kind. A scan that fails or is cancelled must not take it away. */
  private kept = new Map<ScanKind, Pick<ScanSession, 'id' | 'parameters'> & { result: ScanResult }>()

  constructor(private request: ScanFetch = (input, init) => fetch(input, init), private onFinished?: (session: ScanSession) => void) {}

  private emit(session: ScanSession): void {
    const previous = this.sessions.get(session.kind)
    this.sessions.set(session.kind, session)
    const { kind, status, result } = session
    if (kind !== 'tree' && result?.success && (status === 'completed' || (status === 'cancelled' && foundAnything(result) && (this.kept.get(kind)?.id ?? session.id) === session.id)))
      this.kept.set(kind, { id: session.id, parameters: session.parameters, result })
    if (previous?.id === session.id && activeScan(previous) && (status === 'completed' || status === 'failed')) {
      try { this.onFinished?.(session) }
      catch {}
    }
    for (const listener of this.listeners.get(session.kind) ?? []) {
      try { listener(session) }
      catch {}
    }
  }

  /** An earlier scan than `session` whose results are still held, when there is one. */
  scanBefore(session: ScanSession) {
    const kept = this.kept.get(session.kind)
    return kept && kept.id !== session.id ? kept : undefined
  }

  private fail(session: ScanSession, error: string): void {
    this.emit({ ...session, status: 'failed', finishedAt: Date.now(), result: { success: false, error } })
  }

  subscribe(kind: ScanKind, listener: (session: ScanSession) => void): () => void {
    const listeners = this.listeners.get(kind) ?? new Set()
    listeners.add(listener)
    this.listeners.set(kind, listeners)
    const held = this.sessions.get(kind)
    if (held) listener(held)
    void this.refresh().catch(() => {})
    return () => { listeners.delete(listener) }
  }

  async refresh(): Promise<void> {
    if (this.pending) return this.pending
    const generation = this.generation
    this.pending = (async () => {
      const knownResults: Record<string, string> = {}
      for (const [kind, existing] of this.sessions) {
        if (!activeScan(existing) && existing.id && existing.result?.success)
          knownResults[kind] = existing.resultVersion ? `${existing.id}:${existing.resultVersion}` : existing.id
      }
      const response = await this.post('/api/scan-state', Object.keys(knownResults).length ? { knownResults } : {}, 15_000)
      this.consecutivePollFailures = 0
      if (generation !== this.generation) return
      const scans = Array.isArray(response.scans) ? (response.scans as ScanSession[]) : []
      for (const session of scans) {
        if (this.awaitingStart.has(session.kind)) {
          if (session.id === this.awaitingStart.get(session.kind)) continue
          this.awaitingStart.delete(session.kind)
        }
        if (session.resultOmitted) {
          const cached = this.sessions.get(session.kind)
          if (cached && cached.id === session.id && (cached.resultVersion ?? 0) === (session.resultVersion ?? 0) && cached.result) {
            session.result = cached.result
            delete session.resultOmitted
          }
        }
        if (this.cancelling.has(session.id) && activeScan(session)) session.status = 'cancelling'
        this.emit(session)
      }
      // The agent forgets its scans when it restarts, and would never report the end of this one.
      for (const held of [...this.sessions.values()]) {
        if (held.id && activeScan(held) && !scans.some(scan => scan.kind === held.kind))
          this.fail(held, 'The scan stopped because SystemCleaner restarted.')
      }
    })().catch((err) => {
      this.consecutivePollFailures = Math.min(this.consecutivePollFailures + 1, MAX_POLL_FAILURES)
      if (this.consecutivePollFailures === MAX_POLL_FAILURES) {
        for (const held of [...this.sessions.values()].filter(activeScan))
          this.fail(held, 'SystemCleaner stopped answering.')
      }
      throw err
    }).finally(() => {
      this.pending = undefined
      clearTimeout(this.timer)
      if ([...this.sessions.values()].some(activeScan)) {
        const delay = this.consecutivePollFailures > 0
          ? Math.min(400 * (2 ** this.consecutivePollFailures), 5_000)
          : 400
        this.timer = setTimeout(() => { void this.refresh().catch(() => {}) }, delay)
      }
    })
    return this.pending
  }

  async start(kind: ScanKind, parameters: Record<string, unknown>): Promise<void> {
    await this.refresh()
    const held = this.sessions.get(kind)
    if (held && activeScan(held)) return
    this.generation++
    this.awaitingStart.set(kind, held?.id)
    this.emit({ id: '', kind, status: 'queued', parameters, createdAt: Date.now(), progress: { scanned: 0, path: '', measuredBytes: 0 } })
    const request = this.post(endpoints[kind], parameters)
    void this.refresh().catch(() => {})
    try {
      const result = await request
      if (!result.success && result.status !== 409) throw new Error(result.error || 'Scan failed')
      // A conflict joins the existing session rather than inventing a second scan.
      if (result.status === 409) this.awaitingStart.delete(kind)
      await this.refresh()
    }
    catch (error) {
      this.awaitingStart.delete(kind)
      const session = this.sessions.get(kind)
      if (session && !session.id) this.fail(session, error instanceof Error ? error.message : 'Scan failed')
      throw error
    }
  }

  async cancel(kind: ScanKind): Promise<void> {
    const session = this.sessions.get(kind)
    if (!session?.id || !activeScan(session) || session.status === 'cancelling') return
    this.generation++
    this.cancelling.add(session.id)
    this.emit({ ...session, status: 'cancelling' })
    const result = await this.post('/api/cancel-scan', { id: session.id }, 15_000)
    if (!result.success) {
      this.cancelling.delete(session.id)
      await this.refresh()
      throw new Error(result.error || 'Could not cancel this scan')
    }
    this.cancelling.delete(session.id)
    if (result.scan) this.emit(result.scan)
    await this.pending
    await this.refresh()
  }

  pruneDeleted(paths: string[]): void {
    const removed = paths.filter(p => typeof p === 'string' && p.length > 0).map(p => p.replace(/[\\/]+$/, '') || p)
    if (removed.length === 0) return
    const matches = (candidate: string) => {
      const norm = candidate.replace(/[\\/]+$/, '') || candidate
      return removed.some(target => norm === target || norm.startsWith(`${target}/`) || norm.startsWith(`${target}\\`))
    }
    // The agent drops the same paths and moves its version on too.
    this.rewrite((kind, result) => withoutPaths(kind, result, matches), true)
  }

  /** Remember a protection change in the held results, so it is still there when the screen is reopened. */
  setProtected(paths: string[], isProtected: boolean): void {
    const changed = new Set(paths)
    this.rewrite((_kind, result) => {
      const files = result.files as Array<{ path: string, protected?: boolean }> | undefined
      if (!Array.isArray(files) || !files.some(file => changed.has(file.path))) return null
      return { ...result, files: files.map(file => changed.has(file.path) ? { ...file, protected: isProtected } : file) }
    }, false)
  }

  private rewrite(change: (kind: ScanKind, result: ScanResult) => ScanResult | null, bumpVersion: boolean): void {
    for (const [kind, kept] of this.kept) {
      const result = change(kind, kept.result)
      if (!result) continue
      this.kept.set(kind, { ...kept, result })
      const session = this.sessions.get(kind)
      if (session && session.id !== kept.id && (session.status === 'failed' || session.status === 'cancelled')) this.emit(session)
    }
    for (const [kind, session] of this.sessions) {
      if (activeScan(session) || !session.result) continue
      const result = change(kind, session.result)
      if (!result) continue
      this.emit({ ...session, result, ...(bumpVersion ? { resultVersion: (session.resultVersion ?? 0) + 1 } : {}) })
    }
  }

  dispose(): void {
    clearTimeout(this.timer)
    this.listeners.clear()
  }

  private async post(endpoint: string, data: Record<string, unknown>, timeoutMs?: number) {
    const controller = timeoutMs ? new AbortController() : undefined
    const timer = controller && timeoutMs ? setTimeout(() => controller.abort(), timeoutMs) : undefined
    try {
      const response = await this.request(endpoint, {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
        ...(controller ? { signal: controller.signal } : {}),
      })
      const body = await response.json().catch(() => null) as Record<string, unknown> | null
      if (!response.ok && ![400, 403, 409].includes(response.status))
        throw new Error(typeof body?.error === 'string' && body.error ? body.error : `HTTP ${response.status}`)
      if (!body) throw new Error(`Invalid response from ${endpoint} (HTTP ${response.status})`)
      return { ...body, status: response.status } as Record<string, any>
    }
    finally {
      if (timer) clearTimeout(timer)
    }
  }
}
