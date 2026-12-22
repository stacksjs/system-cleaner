import type { CLI } from '@stacksjs/clapp'
import type { LocalSnapshot } from '@system-cleaner/clean'
import process from 'node:process'
import { deleteLocalSnapshots, listLocalSnapshots } from '@system-cleaner/clean'
import { recordHistory } from '../support/app-data'
import { CliError, confirmChange, createUi, listOption } from '../support/ui'

/**
 * The dates that may be deleted, narrowed to the ones asked for.
 *
 * Only what Time Machine manages. The others are what a Mac boots from or
 * rolls a bad update back to.
 */
export function deletableDates(snapshots: LocalSnapshot[], requested: string[]): string[] {
  const managed = [...new Set(snapshots.filter(snapshot => snapshot.timeMachineManaged).map(snapshot => snapshot.date))]
  const refused = requested.filter(date => !managed.includes(date))
  if (refused.length > 0)
    throw new CliError(`Not a Time Machine snapshot on this Mac: ${refused.join(', ')}. Run \`system-cleaner snapshots\` to see the dates.`)
  return requested.length > 0 ? managed.filter(date => requested.includes(date)) : managed
}

export function registerSnapshotsCommand(app: CLI): void {
  app.command('snapshots', 'List local Time Machine and system snapshots, which hold space from deleted files')
    .option('--delete [dates]', 'Permanently delete these comma-separated Time Machine snapshots, or pick from a list')
    .option('-y, --yes', 'With --delete, do not ask. Without dates this takes every Time Machine snapshot')
    .option('--dry-run', 'With --delete, preview what would be deleted')
    .option('--json', 'Output as JSON')
    .action(async (options: any) => {
      const ui = await createUi(options)
      ui.intro('System Cleaner — Local Snapshots')
      const scan = await listLocalSnapshots()
      if (scan.unavailable)
        throw new CliError(scan.reason || 'Local snapshots could not be read.')

      if (options.delete === undefined) {
        if (ui.json) {
          ui.result(scan)
          return
        }
        for (const snapshot of scan.snapshots)
          ui.log.info(`  ${snapshot.date || snapshot.name} (${snapshot.timeMachineManaged ? 'Time Machine' : 'kept by macOS'})`)
        ui.outro(scan.snapshots.length > 0 ? 'macOS does not say how much space each one holds' : 'No local snapshots')
        return
      }

      const requested = listOption(options.delete)
      const dates = deletableDates(scan.snapshots, requested)
      const chosen = requested.length > 0 || options.yes || options.dryRun || !ui.interactive || dates.length === 0
        ? dates
        : await ui.choose('Select snapshots to delete:', dates.map(date => ({ item: date, value: date, label: date })))

      if (options.dryRun) {
        if (ui.json)
          ui.result({ dryRun: true, dates })
        ui.log.info(`[DRY RUN] Would delete: ${dates.join(', ') || 'nothing'}`)
        ui.outro('Nothing was deleted')
        return
      }
      if (!chosen || (chosen.length > 0 && !await confirmChange(ui, `Permanently delete ${chosen.length} snapshot(s)? Time Machine can no longer restore files from them.`, options.yes))) {
        ui.outro('Cancelled')
        return
      }

      const startedAt = Date.now()
      const outcome = await deleteLocalSnapshots(chosen)
      const historyError = recordHistory({ action: 'delete-snapshots', startedAt, done: outcome.succeeded.length, failed: outcome.failed.length })
      if (outcome.failed.length > 0)
        process.exitCode = 1
      if (ui.json) {
        ui.result({ dryRun: false, ...outcome, historyError })
        return
      }
      for (const { date, error } of outcome.failed)
        ui.log.warn(`Could not delete ${date}: ${error}`)
      if (outcome.succeeded.length > 0)
        ui.log.success(`Deleted ${outcome.succeeded.length} snapshot(s)`)
      if (historyError)
        ui.log.warn(historyError)
      ui.outro('Done')
    })
}
