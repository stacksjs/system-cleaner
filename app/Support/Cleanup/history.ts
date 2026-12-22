import { addToCleanupRun, getHistoryDays, getPreferenceRow, insertCleanupRun, listAllCleanupRuns, savePreference } from '../Database/store'
import type { CleanupRunRow, PreferenceRow } from '../Database/store'

/**
 * Whether cleans are written down, and the one place that writes them.
 *
 * "Keep activity history" in Settings is the switch. It has to work for every
 * clean the agent runs, the scheduled one included, and that process has no
 * window to ask, so the answer lives in the database next to the history it
 * governs. Every clean that used to call `CleanupRun.create` itself goes
 * through {@link recordCleanupRun} instead, so the switch cannot be missed by
 * a new endpoint copying an old one.
 */

export interface CleanupRunRecord {
  source: string
  mode: string
  itemCount: number
  failedCount: number
  freedBytes: number
}

async function preferenceRow(): Promise<PreferenceRow | undefined> {
  return getPreferenceRow()
}

/**
 * On unless someone turned it off.
 *
 * A missing row and a missing table both read as on. The first is a Mac that
 * never opened Settings; the second is a development database older than the
 * table. Neither is a decision to stop recording.
 */
export async function historyEnabled(): Promise<boolean> {
  try {
    const row = await preferenceRow()
    if (!row || row.record_history === null || row.record_history === undefined)
      return true
    return Boolean(row.record_history)
  }
  catch {
    return true
  }
}

export async function setHistoryEnabled(on: boolean): Promise<boolean> {
  savePreference({ recordHistory: on })
  return historyEnabled()
}

/** How long Settings offers to keep activity, in days. 0 is forever, and the default. */
export const HISTORY_DAYS = [0, 30, 90, 365]

export function historyDays(): number {
  try { return getHistoryDays() }
  catch { return 0 }
}

/**
 * Strictly opt-in: off unless the user explicitly enabled BugHQ reporting.
 */
export async function bugReportsEnabled(): Promise<boolean> {
  try {
    const row = await preferenceRow()
    if (!row || row.share_bug_reports === null || row.share_bug_reports === undefined)
      return false
    return Boolean(row.share_bug_reports)
  }
  catch {
    return false
  }
}

export async function setBugReportsEnabled(on: boolean): Promise<boolean> {
  savePreference({ shareBugReports: on })
  return bugReportsEnabled()
}

/** Write one clean to the history, unless the history is switched off. */
export async function recordCleanupRun(run: CleanupRunRecord): Promise<boolean> {
  if (!await historyEnabled())
    return false
  insertCleanupRun(run)
  return true
}

interface CleanupTotals {
  permanentBytes: number
  trashedBytes: number
  permanentItems: number
  trashedItems: number
  worktrees: number
}

function emptyTotals(): CleanupTotals {
  return { permanentBytes: 0, trashedBytes: 0, permanentItems: 0, trashedItems: 0, worktrees: 0 }
}

type SummaryRow = Pick<CleanupRunRow, 'source' | 'mode' | 'item_count' | 'freed_bytes' | 'created_at'>

function addRemoval(totals: CleanupTotals, row: SummaryRow): void {
  if (row.mode === 'trash') {
    totals.trashedBytes += row.freed_bytes
    totals.trashedItems += row.item_count
  }
  else {
    totals.permanentBytes += row.freed_bytes
    totals.permanentItems += row.item_count
    if (row.source === 'ai-worktrees') totals.worktrees += row.item_count
  }
}

export async function cleanupStats() {
  const rows = listAllCleanupRuns()
  const lifetime = emptyTotals()
  const years = new Map<number, { totals: CleanupTotals, sources: Map<string, CleanupTotals> }>()
  years.set(new Date().getFullYear(), { totals: emptyTotals(), sources: new Map() })
  for (const row of rows) {
    if (row.item_count <= 0) continue
    addRemoval(lifetime, row)
    // SQLite supplies bare UTC timestamps. Model-written ISO timestamps
    // already include their offset. Group both by the user's local year.
    if (!row.created_at) continue
    const timestamp = row.created_at.includes('T') ? row.created_at : row.created_at.replace(' ', 'T') + 'Z'
    const year = new Date(timestamp).getFullYear()
    if (!Number.isFinite(year)) continue
    if (!years.has(year)) years.set(year, { totals: emptyTotals(), sources: new Map() })
    const entry = years.get(year)!
    addRemoval(entry.totals, row)
    if (!entry.sources.has(row.source)) entry.sources.set(row.source, emptyTotals())
    addRemoval(entry.sources.get(row.source)!, row)
  }
  return {
    recording: await historyEnabled(),
    lifetime,
    years: [...years].sort(([a], [b]) => b - a).map(([year, entry]) => ({
      year,
      ...entry.totals,
      sources: [...entry.sources].map(([source, totals]) => ({ source, ...totals }))
        .sort((a, b) => b.permanentBytes - a.permanentBytes || b.trashedBytes - a.trashedBytes),
    })),
  }
}

/** The id a screen gives one click's worth of folders. */
export function isRunId(value: unknown): value is string {
  return typeof value === 'string' && /^[\w-]{8,64}$/.test(value)
}

const openRuns = new Map<string, Promise<number | undefined>>()
const MAX_OPEN_RUNS = 32

/** One row per run: the first folder writes it and the rest add to it. */
async function recordPart(part: CleanupRunRecord, runId: string): Promise<void> {
  const open = openRuns.get(runId)
  if (open) {
    const id = await open.catch(() => undefined)
    if (id !== undefined && addToCleanupRun(id, part)) return
  }
  const written = historyEnabled().then(on => on ? insertCleanupRun(part) : undefined)
  openRuns.set(runId, written)
  if (openRuns.size > MAX_OPEN_RUNS) openRuns.delete(openRuns.keys().next().value!)
  await written
}

/** A history error must not make a completed removal appear to have failed. */
export async function recordRemoval(run: CleanupRunRecord, runId?: string): Promise<string | undefined> {
  try {
    if (runId) await recordPart(run, runId)
    else await recordCleanupRun(run)
  }
  catch {
    return 'The removal was completed, but its history could not be saved.'
  }
}
