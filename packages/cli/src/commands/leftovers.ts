import type { CLI } from '@stacksjs/clapp'
import type { OrphanedItem } from '@system-cleaner/clean'
import type { ProtectionCheck } from '../support/app-data'
import { findOrphanedAppData } from '@system-cleaner/clean'
import { formatBytes } from '@system-cleaner/core'
import { loadProtection } from '../support/app-data'
import { shortPath } from '../support/folder'
import { removePaths } from '../support/remove'
import { reportRemoval } from '../support/report'
import { confirmChange, createUi } from '../support/ui'

/**
 * What `--yes` may take: nothing protected, and nothing that may hold the only
 * copy of someone's work. Those can still be picked by hand.
 */
export function removableUnasked(items: OrphanedItem[], isProtected: ProtectionCheck): OrphanedItem[] {
  return items.filter(item => !item.holdsUserData && !isProtected(item.path))
}

export function registerLeftoversCommand(app: CLI): void {
  app.command('leftovers', 'List caches, logs and data left behind by apps that are no longer installed')
    .option('--delete', 'Move leftovers to the Trash')
    .option('-y, --yes', 'With --delete, take everything except app data that may hold your work, without asking')
    .option('--dry-run', 'With --delete, preview what would be moved')
    .option('--json', 'Output as JSON')
    .action(async (options: any) => {
      const ui = await createUi(options)
      ui.intro('System Cleaner — Leftovers')

      const s = ui.spinner()
      s.start('Looking for data from apps that are gone...')
      const items = await findOrphanedAppData()
      const isProtected = loadProtection()
      const totalBytes = items.reduce((sum, item) => sum + item.sizeBytes, 0)
      s.stop(`Found ${items.length} leftover(s) holding ${formatBytes(totalBytes)}`)

      const describe = (item: OrphanedItem): string =>
        `${item.type}${item.holdsUserData ? ', may hold your work' : ''}${isProtected(item.path) ? ', protected' : ''}`

      if (!options.delete) {
        if (ui.json) {
          ui.result({ items: items.map(item => ({ ...item, protected: isProtected(item.path) })), totalBytes, totalFormatted: formatBytes(totalBytes) })
          return
        }
        for (const item of items)
          ui.log.info(`  ${formatBytes(item.sizeBytes).padStart(10)}  ${shortPath(item.path)} (${describe(item)})`)
        ui.outro(items.length > 0 ? 'Add --delete to move leftovers to the Trash' : 'No leftovers found')
        return
      }

      const offered = items.filter(item => !isProtected(item.path))
      const chosen = options.yes || !ui.interactive || offered.length === 0
        ? removableUnasked(items, isProtected)
        : await ui.choose('Select leftovers to move to the Trash:', offered.map(item => ({
            item,
            value: item.path,
            label: shortPath(item.path),
            hint: `${formatBytes(item.sizeBytes)} — ${describe(item)}`,
          })))
      const total = formatBytes((chosen ?? []).reduce((sum, item) => sum + item.sizeBytes, 0))
      if (!chosen || (chosen.length > 0 && !options.dryRun && !await confirmChange(ui, `Move ${chosen.length} leftover(s) (${total}) to the Trash?`, options.yes))) {
        ui.outro('Cancelled')
        return
      }

      const outcome = await removePaths(chosen, { mode: 'trash', source: 'orphans', action: 'clean-orphans', dryRun: options.dryRun })
      reportRemoval(ui, outcome, { mode: 'trash', dryRun: options.dryRun })
      ui.outro('Done')
    })
}
