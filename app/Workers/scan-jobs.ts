import { randomUUID } from 'node:crypto'
import { formatBytes } from '@system-cleaner/core'
import { extraCopyBytes } from '../../resources/lib/duplicate-totals'

export type ScanKind = 'tree' | 'large-files' | 'duplicates' | 'similar'
export type ScanStatus = 'queued' | 'running' | 'cancelling' | 'completed' | 'cancelled' | 'failed'
export type ScanResult = { success: boolean, cancelled?: boolean, truncated?: boolean, error?: string, [key: string]: unknown }
export interface ScanProgress {
  scanned: number
  path: string
  measuredBytes: number
  snapshot?: ScanResult
}
export interface ScanSession {
  id: string
  kind: ScanKind
  status: ScanStatus
  parameters: Record<string, unknown>
  createdAt: number
  startedAt?: number
  finishedAt?: number
  progress: ScanProgress
  result?: ScanResult
  /** Incremented whenever cached results are pruned after deletions. */
  resultVersion?: number
  /** True when the caller already holds `result` for this finished session id. */
  resultOmitted?: boolean
}
interface Job<Request> {
  session: ScanSession
  request: Request
  controller: AbortController
  result: Promise<ScanResult>
  resolve: (result: ScanResult) => void
}
export type ScanRunner<Request> = (request: Request, signal: AbortSignal, publish: (progress: ScanProgress) => void) => Promise<ScanResult>
export const isScanActive = (status: ScanStatus) => status === 'queued' || status === 'running' || status === 'cancelling'

function normalizePath(p: string): string {
  const trimmed = p.replace(/[\\/]+$/, '')
  return trimmed || p
}

function isPathRemoved(candidate: string, removed: string[]): boolean {
  const norm = normalizePath(candidate)
  for (const target of removed) {
    if (norm === target || norm.startsWith(`${target}/`) || norm.startsWith(`${target}\\`))
      return true
  }
  return false
}

function pruneTreeNode(node: Record<string, unknown>, removed: string[]): { changed: boolean, removedBytes: number } {
  const children = Array.isArray(node.children) ? (node.children as Record<string, unknown>[]) : null
  if (!children) return { changed: false, removedBytes: 0 }
  let changed = false
  let removedBytes = 0
  const kept: Record<string, unknown>[] = []
  for (const child of children) {
    if (child.aggregate) {
      kept.push(child)
      continue
    }
    const childPath = typeof child.path === 'string' ? child.path : ''
    if (childPath && isPathRemoved(childPath, removed)) {
      removedBytes += Number(child.sizeBytes || 0)
      changed = true
      continue
    }
    const sub = pruneTreeNode(child, removed)
    if (sub.changed) {
      changed = true
      removedBytes += sub.removedBytes
    }
    kept.push(child)
  }
  if (changed) {
    node.children = kept.sort((a, b) => Number(b.sizeBytes || 0) - Number(a.sizeBytes || 0))
    const nextSize = Math.max(0, Number(node.sizeBytes || 0) - removedBytes)
    node.sizeBytes = nextSize
    if (typeof node.sizeFormatted === 'string') node.sizeFormatted = formatBytes(nextSize)
  }
  return { changed, removedBytes }
}

/** One session per scan kind, retained until explicitly replaced by a new scan. */
export class ScanJobs<Request> {
  private jobs = new Map<ScanKind, Job<Request>>()
  private tail: Promise<unknown> = Promise.resolve()

  constructor(private runner: ScanRunner<Request>) {}

  start(kind: ScanKind, request: Request, parameters: Record<string, unknown> = {}): Promise<ScanResult> {
    const previous = this.jobs.get(kind)
    if (previous && isScanActive(previous.session.status)) return previous.result
    let resolve!: (result: ScanResult) => void
    const result = new Promise<ScanResult>((done) => { resolve = done })
    const job: Job<Request> = {
      request, result, resolve, controller: new AbortController(),
      session: { id: randomUUID(), kind, status: 'queued', parameters, createdAt: Date.now(), progress: { scanned: 0, path: '', measuredBytes: 0 } },
    }
    this.jobs.set(kind, job)
    this.tail = this.tail.then(() => this.run(job)).catch(() => {})
    return result
  }

  status(kind: ScanKind): ScanStatus | undefined {
    return this.jobs.get(kind)?.session.status
  }

  sessions(knownResults?: Record<string, string>): ScanSession[] {
    return [...this.jobs.values()].map((job) => {
      const s = job.session
      const token = s.resultVersion ? `${s.id}:${s.resultVersion}` : s.id
      if (knownResults && !isScanActive(s.status) && s.result && knownResults[s.kind] === token) {
        return {
          id: s.id,
          kind: s.kind,
          status: s.status,
          parameters: structuredClone(s.parameters),
          createdAt: s.createdAt,
          startedAt: s.startedAt,
          finishedAt: s.finishedAt,
          resultVersion: s.resultVersion,
          progress: {
            scanned: s.progress.scanned,
            path: s.progress.path,
            measuredBytes: s.progress.measuredBytes,
          },
          resultOmitted: true,
        }
      }
      return structuredClone(s)
    })
  }

  /**
   * Drop paths that were just deleted from every cached scan result so
   * navigating back to Large Files, Duplicates, Similar Images, or Disk Usage
   * never resurrects items that are already gone.
   */
  pruneDeletedPaths(paths: string[]): number {
    const removed = [...new Set(paths.filter(p => typeof p === 'string' && p.length > 0).map(normalizePath))]
    if (removed.length === 0) return 0

    let updatedSessions = 0
    for (const job of this.jobs.values()) {
      const s = job.session
      const res = s.result
      if (!res || isScanActive(s.status)) continue

      let changed = false

      if (s.kind === 'large-files' && Array.isArray(res.files)) {
        const prev = res.files as Array<{ path: string, sizeBytes?: number }>
        const kept: typeof prev = []
        let removedBytes = 0
        for (const f of prev) {
          if (isPathRemoved(f.path, removed)) {
            removedBytes += Number(f.sizeBytes || 0)
            changed = true
          }
          else {
            kept.push(f)
          }
        }
        if (changed) {
          const deltaCount = prev.length - kept.length
          res.files = kept
          res.matched = Math.max(kept.length, Number(res.matched || 0) - deltaCount)
          res.totalBytes = Math.max(0, Number(res.totalBytes || 0) - removedBytes)
        }
      }
      else if (s.kind === 'duplicates' && Array.isArray(res.groups)) {
        const prevGroups = res.groups as Array<{
          sizeBytes?: number
          count?: number
          wastedBytes?: number
          wastedFormatted?: string
          wastedIsUpperBound?: boolean
          files: Array<{ path: string, sizeBytes?: number, freeableBytes?: number, keep?: boolean }>
        }>
        const nextGroups: typeof prevGroups = []
        for (const g of prevGroups) {
          const surviving = g.files.filter(f => !isPathRemoved(f.path, removed))
          if (surviving.length !== g.files.length) changed = true
          if (surviving.length < 2) continue
          const hasKeeper = surviving.some(f => f.keep)
          const fixedFiles = hasKeeper
            ? surviving
            : surviving.map((f, idx) => (idx === 0 ? { ...f, keep: true } : f))
          const wastedBytes = extraCopyBytes(fixedFiles, g.sizeBytes)
          nextGroups.push({
            ...g,
            count: fixedFiles.length,
            wastedBytes,
            wastedFormatted: formatBytes(wastedBytes),
            files: fixedFiles,
          })
        }
        if (changed) {
          const duplicateCount = nextGroups.reduce((sum, g) => sum + Math.max(0, g.files.length - 1), 0)
          const wastedBytes = nextGroups.reduce((sum, g) => sum + Number(g.wastedBytes || 0), 0)
          res.groups = nextGroups
          res.groupCount = nextGroups.length
          res.duplicateCount = duplicateCount
          res.wastedBytes = wastedBytes
          res.wastedFormatted = formatBytes(wastedBytes)
          res.wastedIsUpperBound = nextGroups.some(g => g.wastedIsUpperBound)
        }
      }
      else if (s.kind === 'similar' && Array.isArray(res.groups)) {
        const prevGroups = res.groups as Array<{
          keeperPath?: string
          count?: number
          wastedBytes?: number
          wastedFormatted?: string
          files: Array<{ path: string, sizeBytes?: number }>
        }>
        const nextGroups: typeof prevGroups = []
        for (const g of prevGroups) {
          const surviving = g.files.filter(f => !isPathRemoved(f.path, removed))
          if (surviving.length !== g.files.length) changed = true
          if (surviving.length < 2) continue
          const keeper = surviving.find(f => f.path === g.keeperPath) ?? surviving[0]
          const totalGroupBytes = surviving.reduce((sum, f) => sum + Number(f.sizeBytes || 0), 0)
          const wastedBytes = Math.max(0, totalGroupBytes - Number(keeper?.sizeBytes || 0))
          nextGroups.push({
            ...g,
            keeperPath: keeper?.path ?? g.keeperPath,
            count: surviving.length,
            wastedBytes,
            wastedFormatted: formatBytes(wastedBytes),
            files: surviving,
          })
        }
        if (changed) {
          const grouped = nextGroups.reduce((sum, g) => sum + g.files.length, 0)
          const totalWastedBytes = nextGroups.reduce((sum, g) => sum + Number(g.wastedBytes || 0), 0)
          res.groups = nextGroups
          res.grouped = grouped
          res.totalWastedBytes = totalWastedBytes
          res.totalWastedFormatted = formatBytes(totalWastedBytes)
        }
      }
      else if (s.kind === 'tree' && res.tree && typeof res.tree === 'object') {
        const pruned = pruneTreeNode(res.tree as Record<string, unknown>, removed)
        if (pruned.changed) {
          const nextTotal = Number((res.tree as Record<string, unknown>).sizeBytes || 0)
          res.totalBytes = nextTotal
          if (typeof res.totalFormatted === 'string') res.totalFormatted = formatBytes(nextTotal)
          changed = true
        }
      }

      if (changed) {
        s.resultVersion = (s.resultVersion ?? 0) + 1
        updatedSessions++
      }
    }
    return updatedSessions
  }

  /** Lightweight read for the single active scan without cloning completed results. */
  activeProgress(): { id: string, kind: ScanKind, startedAt: number, progress: ScanProgress } | null {
    for (const job of this.jobs.values()) {
      if (job.session.status === 'running' || job.session.status === 'cancelling') {
        return {
          id: job.session.id,
          kind: job.session.kind,
          startedAt: job.session.startedAt!,
          progress: {
            scanned: job.session.progress.scanned,
            path: job.session.progress.path,
            measuredBytes: job.session.progress.measuredBytes,
            snapshot: job.session.progress.snapshot ? structuredClone(job.session.progress.snapshot) : undefined,
          },
        }
      }
    }
    return null
  }

  /** Return the last finished result for a single scan kind without cloning sibling kinds. */
  lastResult(kind: ScanKind): { at: number, result: ScanResult } | null {
    const job = this.jobs.get(kind)
    return job?.session.result
      ? { at: job.session.finishedAt!, result: structuredClone(job.session.result) }
      : null
  }

  async cancel(id: string): Promise<ScanSession | null> {
    const job = [...this.jobs.values()].find(item => item.session.id === id)
    if (!job) return null
    if (job.session.status === 'queued') {
      job.controller.abort()
      this.finish(job, 'cancelled', this.partial(job))
    }
    else if (job.session.status === 'running') {
      job.session.status = 'cancelling'
      job.controller.abort()
    }
    await job.result
    return structuredClone(job.session)
  }

  async cancelAll(): Promise<void> {
    const active = [...this.jobs.values()].filter(job => isScanActive(job.session.status))
    await Promise.all(active.map(job => this.cancel(job.session.id)))
  }

  /** Yield any low-priority startup file index when a user launches an explicit scan. */
  async cancelStartupScans(): Promise<void> {
    const startup = [...this.jobs.values()].filter(
      job => isScanActive(job.session.status) && job.session.parameters.startupIndex === true,
    )
    await Promise.all(startup.map(job => this.cancel(job.session.id)))
  }

  private partial(job: Job<Request>): ScanResult {
    return { ...job.session.progress.snapshot, success: true, cancelled: true, truncated: true,
      scanned: job.session.progress.scanned, scanTime: `${(((job.session.finishedAt ?? Date.now()) - (job.session.startedAt ?? Date.now())) / 1000).toFixed(1)}s` }
  }

  private finish(job: Job<Request>, status: ScanStatus, result: ScanResult): void {
    job.session.status = status
    job.session.finishedAt = Date.now()
    job.session.result = { ...result, scanId: job.session.id }
    // Drop the intermediate progress snapshot once the final result is stored
    // so completed scans do not retain two copies of large trees in memory.
    if (job.session.progress.snapshot !== undefined) {
      job.session.progress = {
        scanned: job.session.progress.scanned,
        path: job.session.progress.path,
        measuredBytes: job.session.progress.measuredBytes,
      }
    }
    job.resolve(job.session.result)
  }

  private async run(job: Job<Request>): Promise<void> {
    if (job.controller.signal.aborted) return
    job.session.status = 'running'
    job.session.startedAt = Date.now()
    try {
      const result = await this.runner(job.request, job.controller.signal, (progress) => {
        job.session.progress = progress
      })
      this.finish(job, job.controller.signal.aborted ? 'cancelled' : result.success ? 'completed' : 'failed',
        job.controller.signal.aborted ? this.partial(job) : result)
    }
    catch (error) {
      const cancelled = job.controller.signal.aborted && error instanceof Error && error.name === 'AbortError'
      this.finish(job, cancelled ? 'cancelled' : 'failed', cancelled
        ? this.partial(job)
        : { success: false, error: error instanceof Error ? error.message : 'Scan failed' })
    }
  }
}
