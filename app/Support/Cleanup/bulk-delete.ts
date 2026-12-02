import * as fs from 'node:fs'
import * as path from 'node:path'
import { formatBytes, getDirSize, isPathSafe, classifyByGit, refusesDeletion } from '@system-cleaner/core'
import { moveManyToTrash } from '@system-cleaner/disk'
import CleanupRun from '../../Models/CleanupRun'
import ProtectedPath from '../../Models/ProtectedPath'
import { overlapsProtectedPath } from './disk-worktrees'
import { recordRemoval } from './history'

/**
 * Upper bound on one bulk request. Well above any plausible manual selection,
 * low enough that a malformed client can't ask the server to stat a million
 * paths inside one request.
 */
export const MAX_BULK_PATHS = 1000

export type DeleteMode = 'trash' | 'permanent'

export interface BulkDeleteOutcome {
  succeeded: string[]
  failed: { path: string, error: string }[]
  skipped: { path: string, reason: string }[]
  freedBytes: number
  freedFormatted: string
}

/** Every path the user has marked as never-delete, as absolute paths. */
export async function protectedPathSet(): Promise<Set<string>> {
  const rows = await ProtectedPath.all() as Array<{ path: string }>
  return new Set(rows.map(row => path.resolve(row.path)))
}

export async function listProtectedPaths(): Promise<Array<{ id: number, path: string, reason: string | null }>> {
  const rows = await ProtectedPath.orderByDesc('id').get() as Array<{
    id: number
    path: string
    reason: string | null
  }>
  return rows.map(row => ({ id: row.id, path: row.path, reason: row.reason ?? null }))
}

export async function protectPath(target: string, reason?: string): Promise<{ path: string }> {
  const resolved = path.resolve(target)
  // Idempotent: protecting an already-protected path is a no-op, not a
  // unique-constraint error the UI would have to special-case.
  await ProtectedPath.firstOrCreate({ path: resolved }, { reason: reason ?? null })
  return { path: resolved }
}

export async function unprotectPath(target: string): Promise<{ removed: boolean }> {
  const resolved = path.resolve(target)
  const existing = await ProtectedPath.where('path', resolved).first() as { id: number } | undefined
  if (!existing)
    return { removed: false }
  await ProtectedPath.remove(existing.id)
  return { removed: true }
}

export interface CleanupHistory {
  lifetimeFreedBytes: number
  lifetimeFreedFormatted: string
  runCount: number
  runs: Array<{
    id: number
    source: string
    mode: string
    itemCount: number
    failedCount: number
    freedBytes: number
    freedFormatted: string
    createdAt: string
  }>
}

export async function cleanupHistory(limit = 20): Promise<CleanupHistory> {
  const rows = await CleanupRun.orderByDesc('id').limit(limit).get() as Array<{
    id: number
    source: string
    mode: string
    item_count: number
    failed_count: number
    freed_bytes: number
    created_at: string
  }>

  const lifetime = Number(await CleanupRun.sum('freedBytes')) || 0

  return {
    lifetimeFreedBytes: lifetime,
    lifetimeFreedFormatted: formatBytes(lifetime),
    runCount: Number(await CleanupRun.count()) || 0,
    runs: rows.map(row => ({
      id: row.id,
      source: row.source,
      mode: row.mode,
      itemCount: row.item_count,
      failedCount: row.failed_count,
      freedBytes: row.freed_bytes,
      freedFormatted: formatBytes(row.freed_bytes),
      createdAt: row.created_at,
    })),
  }
}

/**
 * Size a path before it is deleted.
 *
 * Has to happen up front: once the item is in the Trash the original path no
 * longer resolves, and "you reclaimed 0 bytes" is the least useful possible
 * answer to a bulk cleanup.
 */
async function sizeOf(target: string): Promise<number> {
  try {
    const stat = await fs.promises.lstat(target)
    return stat.isDirectory() ? await getDirSize(target, 5_000) : stat.size
  }
  catch {
    return 0
  }
}

/**
 * Delete many paths in one pass, recording the result as a {@link CleanupRun}.
 *
 * Three separate outcomes, kept distinct on purpose:
 *   - `skipped`  — refused before touching the disk (unsafe or protected)
 *   - `failed`   — attempted and the filesystem said no
 *   - `succeeded`— gone
 *
 * Collapsing the first two would tell a user that a file they explicitly
 * protected "failed to delete", which reads like a bug in the app rather than
 * the app doing exactly what they asked.
 */
export async function bulkDelete(
  paths: string[],
  mode: DeleteMode,
  source: string,
): Promise<BulkDeleteOutcome> {
  const skipped: { path: string, reason: string }[] = []
  const failed: { path: string, error: string }[] = []
  const sizes = new Map<string, number>()

  const protectedPaths = await protectedPathSet()

  // Deduplicate first: a client that sends the same path twice would
  // otherwise count its bytes twice in the freed total.
  const unique = [...new Set(paths.map(p => path.resolve(p)))]

  // One batched question for the whole set, beside the other gates rather
  // than above them, so `/bulk-delete`, `/clean-orphans` and `/app-uninstall`
  // all inherit it. Refusals go onto the existing `skipped` channel, which
  // both modes already surface, instead of failing the whole call.
  const disposition = await classifyByGit(unique)

  const deletable: string[] = []
  for (const target of unique) {
    const verdict = disposition.get(target) ?? 'unknown'
    if (refusesDeletion(verdict)) {
      skipped.push({
        path: target,
        reason: verdict === 'tracked'
          ? 'Git tracks files here. Deleting it would destroy committed work.'
          : 'Inside a git repository and git could not be asked what is tracked',
      })
      continue
    }

    if (overlapsProtectedPath(target, protectedPaths)) {
      skipped.push({ path: target, reason: 'Protected. Remove it from the protected list first.' })
      continue
    }

    const check = isPathSafe(target)
    if (!check.safe) {
      skipped.push({ path: target, reason: check.reason || 'Unsafe path' })
      continue
    }

    deletable.push(target)
  }

  // Size deletable targets in parallel batches instead of serially so large
  // selections start deleting promptly without blocking the event loop.
  const SIZE_CONCURRENCY = 16
  for (let i = 0; i < deletable.length; i += SIZE_CONCURRENCY) {
    const batch = deletable.slice(i, i + SIZE_CONCURRENCY)
    await Promise.all(batch.map(async (target) => {
      sizes.set(target, await sizeOf(target))
    }))
  }

  const succeeded: string[] = []

  if (mode === 'permanent') {
    // Deepest first, grouped by path depth so children finish before parents
    // while sibling paths at the same depth delete concurrently via async rm.
    const byDepth = new Map<number, string[]>()
    for (const target of deletable) {
      const depth = target.split(/[\\/]+/).length
      const bucket = byDepth.get(depth)
      if (bucket) bucket.push(target)
      else byDepth.set(depth, [target])
    }
    const depths = [...byDepth.keys()].sort((a, b) => b - a)
    const RM_CONCURRENCY = 8
    for (const depth of depths) {
      const level = byDepth.get(depth)!
      for (let i = 0; i < level.length; i += RM_CONCURRENCY) {
        const batch = level.slice(i, i + RM_CONCURRENCY)
        await Promise.all(batch.map(async (target) => {
          try {
            await fs.promises.rm(target, { recursive: true, force: true })
            succeeded.push(target)
          }
          catch (err) {
            failed.push({ path: target, error: err instanceof Error ? err.message : 'Delete failed' })
          }
        }))
      }
    }
  }
  else {
    const result = await moveManyToTrash(deletable)
    succeeded.push(...result.succeeded)
    failed.push(...result.failed)
  }

  const freedBytes = succeeded.reduce((sum, target) => sum + (sizes.get(target) ?? 0), 0)

  // Only record runs that actually did something. A selection where every
  // path was protected is not a cleanup, and logging it would make the
  // history unreadable.
  if (succeeded.length > 0 || failed.length > 0) {
    await recordRemoval({
      source,
      mode,
      itemCount: succeeded.length,
      failedCount: failed.length,
      freedBytes,
    })
  }

  return {
    succeeded,
    failed,
    skipped,
    freedBytes,
    freedFormatted: formatBytes(freedBytes),
  }
}
