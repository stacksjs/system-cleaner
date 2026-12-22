import type { RemovalOutcome } from './remove'
import type { Ui } from './ui'
import process from 'node:process'
import { formatBytes } from '@system-cleaner/core'
import { shortPath } from './folder'

/** Report a removal, as text or as the JSON document, and set the exit code. */
export function reportRemoval(ui: Ui, outcome: RemovalOutcome, options: { mode: 'trash' | 'permanent', dryRun?: boolean }): void {
  const dryRun = options.dryRun === true
  if (outcome.failed.length > 0)
    process.exitCode = 1

  if (ui.json) {
    ui.result({ mode: options.mode, dryRun, ...outcome, freedFormatted: formatBytes(outcome.freedBytes) })
    return
  }

  for (const { path, reason } of outcome.skipped)
    ui.log.info(`Skipped ${shortPath(path)}: ${reason}`)
  for (const { path, error } of outcome.failed)
    ui.log.warn(`Could not remove ${shortPath(path)}: ${error}`)

  const what = `${outcome.succeeded.length} item(s), ${formatBytes(outcome.freedBytes)}`
  if (dryRun)
    ui.log.info(`[DRY RUN] Would ${options.mode === 'trash' ? 'move to the Trash' : 'delete'}: ${what}`)
  else if (outcome.succeeded.length > 0)
    ui.log.success(options.mode === 'trash' ? `Moved to the Trash: ${what}. Empty the Trash to get the space back.` : `Deleted: ${what}`)
  if (outcome.historyError)
    ui.log.warn(outcome.historyError)
}
