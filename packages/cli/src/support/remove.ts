import * as fs from 'node:fs'
import * as path from 'node:path'
import { classifyByGit, isPathSafe, refusesDeletion } from '@system-cleaner/core'
import { moveManyToTrash } from '@system-cleaner/disk'
import { databasePath, loadProtection, recordHistory } from './app-data'

export interface RemovalItem {
  path: string
  sizeBytes: number
}

export interface RemovalRequest {
  mode: 'trash' | 'permanent'
  /** The screen this matches in the app's history. */
  source: string
  /** The matching key in the app's activity list. */
  action: string
  dryRun?: boolean
  /** A last look before deleting. Return a reason to leave the item alone. */
  recheck?: (target: string) => string | undefined
  databaseFile?: string
  /** Stand-ins for tests, so none of them reaches the real Trash. */
  trash?: typeof moveManyToTrash
  isSafe?: typeof isPathSafe
}

export interface RemovalOutcome {
  succeeded: string[]
  skipped: Array<{ path: string, reason: string }>
  failed: Array<{ path: string, error: string }>
  /** Bytes the removed items held. Items in the Trash still hold them. */
  freedBytes: number
  historyError?: string
}

/**
 * Delete paths behind the same gates as `bulkDelete` in the app: git, the
 * Protected Paths list, and path safety.
 *
 * Protected Paths is read here, at the moment of deletion, so something
 * protected while a prompt was open still counts.
 */
export async function removePaths(items: RemovalItem[], request: RemovalRequest): Promise<RemovalOutcome> {
  const startedAt = Date.now()
  const databaseFile = request.databaseFile ?? databasePath()
  const isProtected = loadProtection(databaseFile)
  const isSafe = request.isSafe ?? isPathSafe
  const sizes = new Map(items.map(item => [path.resolve(item.path), item.sizeBytes]))
  const targets = [...sizes.keys()]
  const git = await classifyByGit(targets)
  const outcome: RemovalOutcome = { succeeded: [], skipped: [], failed: [], freedBytes: 0 }

  const deletable = targets.filter((target) => {
    const verdict = git.get(target) ?? 'unknown'
    const safety = isSafe(target)
    const reason = isProtected(target)
      ? 'Protected in SystemCleaner'
      : refusesDeletion(verdict)
        ? verdict === 'tracked' ? 'Git tracks files here' : 'Git could not say whether files here are tracked'
        : safety.safe ? request.recheck?.(target) : safety.reason || 'Unsafe path'
    if (reason)
      outcome.skipped.push({ path: target, reason })
    return !reason
  })

  if (request.dryRun) {
    outcome.succeeded = deletable
  }
  else if (request.mode === 'trash') {
    const moved = deletable.length > 0 ? await (request.trash ?? moveManyToTrash)(deletable) : { succeeded: [], failed: [] }
    outcome.succeeded = moved.succeeded
    outcome.failed = moved.failed
  }
  else {
    for (const target of deletable) {
      try {
        await fs.promises.rm(target, { recursive: true, force: true })
        outcome.succeeded.push(target)
      }
      catch (err) {
        outcome.failed.push({ path: target, error: err instanceof Error ? err.message : String(err) })
      }
    }
  }

  outcome.freedBytes = outcome.succeeded.reduce((sum, target) => sum + (sizes.get(path.resolve(target)) ?? 0), 0)
  if (!request.dryRun) {
    outcome.historyError = recordHistory({
      action: request.action,
      startedAt,
      done: outcome.succeeded.length,
      failed: outcome.failed.length,
      cleanup: { source: request.source, mode: request.mode, freedBytes: outcome.freedBytes },
    }, databaseFile)
  }
  return outcome
}
