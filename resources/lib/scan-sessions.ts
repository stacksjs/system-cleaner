import type { ScanKind, ScanSession } from '../../app/Workers/scan-jobs'

const endpoints: Record<ScanKind, string> = { tree: '/api/disk-scan', 'large-files': '/api/large-files', duplicates: '/api/duplicates-scan', similar: '/api/similar-images-scan' }
type ScanFetch = (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => ReturnType<typeof fetch>
export const activeScan = (session: ScanSession) => ['queued', 'running', 'cancelling'].includes(session.status)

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

  constructor(private request: ScanFetch = (input, init) => fetch(input, init), private onCompleted?: (session: ScanSession) => void) {}

  private emit(session: ScanSession): void {
    const previous = this.sessions.get(session.kind)
    this.sessions.set(session.kind, session)
    if (previous?.id === session.id && activeScan(previous) && session.status === 'completed') {
      try { this.onCompleted?.(session) }
      catch {}
    }
    for (const listener of this.listeners.get(session.kind) ?? []) {
      try { listener(session) }
      catch {}
    }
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
        if (!activeScan(existing) && existing.id && existing.result)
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
    })().catch((err) => {
      this.consecutivePollFailures = Math.min(this.consecutivePollFailures + 1, 6)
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
      if (session && !session.id) this.emit({ ...session, status: 'failed', finishedAt: Date.now(), result: { success: false, error: error instanceof Error ? error.message : 'Scan failed' } })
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
    const fmt = (bytes: number) => {
      if (!bytes) return '0 B'
      if (bytes >= 1e12) return `${(bytes / 1e12).toFixed(1)} TB`
      if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`
      if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`
      if (bytes >= 1e3) return `${(bytes / 1e3).toFixed(1)} KB`
      return `${bytes} B`
    }

    for (const [kind, session] of this.sessions) {
      if (activeScan(session) || !session.result) continue
      const res = { ...session.result }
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
        const prev = res.groups as Array<{ sizeBytes?: number, count?: number, wastedBytes?: number, wastedFormatted?: string, files: Array<{ path: string, sizeBytes?: number, keep?: boolean }> }>
        const nextGroups = prev.map((g) => {
          const surviving = g.files.filter(f => !matches(f.path))
          if (surviving.length !== g.files.length) changed = true
          if (surviving.length < 2) return null
          const fixedFiles = surviving.some(f => f.keep)
            ? surviving
            : surviving.map((f, idx) => (idx === 0 ? { ...f, keep: true } : f))
          const sizeBytes = Number(g.sizeBytes ?? surviving[0]?.sizeBytes ?? 0)
          const wastedBytes = sizeBytes * (fixedFiles.length - 1)
          return { ...g, count: fixedFiles.length, wastedBytes, wastedFormatted: fmt(wastedBytes), files: fixedFiles }
        }).filter((g): g is NonNullable<typeof g> => g !== null)
        if (changed) {
          const duplicateCount = nextGroups.reduce((sum, g) => sum + Math.max(0, g.files.length - 1), 0)
          const wastedBytes = nextGroups.reduce((sum, g) => sum + Number(g.wastedBytes || 0), 0)
          res.groups = nextGroups
          res.groupCount = nextGroups.length
          res.duplicateCount = duplicateCount
          res.wastedBytes = wastedBytes
          res.wastedFormatted = fmt(wastedBytes)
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
          return { ...g, keeperPath: keeper?.path ?? g.keeperPath, count: surviving.length, wastedBytes, wastedFormatted: fmt(wastedBytes), files: surviving }
        }).filter((g): g is NonNullable<typeof g> => g !== null)
        if (changed) {
          const grouped = nextGroups.reduce((sum, g) => sum + g.files.length, 0)
          const totalWastedBytes = nextGroups.reduce((sum, g) => sum + Number(g.wastedBytes || 0), 0)
          res.groups = nextGroups
          res.grouped = grouped
          res.totalWastedBytes = totalWastedBytes
          res.totalWastedFormatted = fmt(totalWastedBytes)
        }
      }
      if (changed) {
        this.emit({ ...session, result: res, resultVersion: (session.resultVersion ?? 0) + 1 })
      }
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
      if (!response.ok && ![400, 403, 409].includes(response.status)) throw new Error(`HTTP ${response.status}`)
      let body: Record<string, unknown>
      try {
        body = await response.json() as Record<string, unknown>
      }
      catch {
        throw new Error(`Invalid response from ${endpoint} (HTTP ${response.status})`)
      }
      return { ...body, status: response.status } as Record<string, any>
    }
    finally {
      if (timer) clearTimeout(timer)
    }
  }
}
