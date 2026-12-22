import type { CLI } from '@stacksjs/clapp'
import type { PrivacyCleanOutcome, PrivacyItem } from '@system-cleaner/clean'
import type { ProtectionCheck } from '../support/app-data'
import process from 'node:process'
import { cleanPrivacyItems, scanPrivacyItemsAsync } from '@system-cleaner/clean'
import { formatBytes } from '@system-cleaner/core'
import { databasePath, loadProtection, readKeptDomains, recordHistory } from '../support/app-data'
import { CliError, confirmChange, createUi, listOption } from '../support/ui'

function itemName(item: PrivacyItem): string {
  return `${item.browser}${item.profile ? ` (${item.profile})` : ''} ${item.label}`
}

/**
 * Which items a clear covers.
 *
 * Named ids are taken as asked, sign-ins included. With none named it is only
 * what nobody misses, because clearing cookies or open tabs signs people out.
 */
export function selectPrivacyItems(items: PrivacyItem[], ids: string[], isProtected: ProtectionCheck): PrivacyItem[] {
  const unknown = ids.filter(id => !items.some(item => item.id === id))
  if (unknown.length > 0)
    throw new CliError(`Nothing to clear with the id ${unknown.join(', ')}. Run \`system-cleaner privacy\` to see the ids.`)
  return items.filter(item =>
    (ids.length > 0 ? ids.includes(item.id) : !item.sensitive) && !item.paths.some(isProtected))
}

/** Clear items the way the Privacy screen does: keep-list, protection, history. */
export async function clearPrivacyItems(
  items: PrivacyItem[],
  options: { databaseFile?: string, clean?: typeof cleanPrivacyItems } = {},
): Promise<PrivacyCleanOutcome & { historyError?: string }> {
  const startedAt = Date.now()
  const databaseFile = options.databaseFile ?? databasePath()
  const isProtected = loadProtection(databaseFile)
  const keepDomains = readKeptDomains(databaseFile)
  const allowed = items.filter(item => !item.paths.some(isProtected))
  const outcome = await (options.clean ?? cleanPrivacyItems)(allowed.map(item => item.id), { keepDomains })
  for (const item of items) {
    if (!allowed.includes(item))
      outcome.skipped.push({ id: item.id, reason: 'Protected in SystemCleaner' })
  }

  const historyError = recordHistory({
    action: 'privacy-clean',
    startedAt,
    done: outcome.cleaned.length,
    failed: outcome.errors.length,
    cleanup: { source: 'privacy', mode: 'permanent', freedBytes: outcome.freedBytes },
  }, databaseFile)
  return { ...outcome, historyError }
}

export function registerPrivacyCommand(app: CLI): void {
  app.command('privacy', 'List browser and system traces: history, cookies, caches, recent items')
    .option('--clear [ids]', 'Permanently clear these comma-separated ids, or pick from a list')
    .option('-y, --yes', 'With --clear, do not ask. Without ids this leaves out cookies, tabs and other sign-in data')
    .option('--dry-run', 'With --clear, preview what would be cleared')
    .option('--json', 'Output as JSON')
    .action(async (options: any) => {
      const ui = await createUi(options)
      ui.intro('System Cleaner — Privacy')

      const s = ui.spinner()
      s.start('Looking for browser and system traces...')
      const items = await scanPrivacyItemsAsync()
      const isProtected = loadProtection()
      const totalBytes = items.reduce((sum, item) => sum + item.sizeBytes, 0)
      s.stop(`Found ${items.length} item(s) holding ${formatBytes(totalBytes)}`)

      if (options.clear === undefined) {
        if (ui.json) {
          ui.result({ items: items.map(item => ({ ...item, protected: item.paths.some(isProtected) })), keptDomains: readKeptDomains(), totalBytes, totalFormatted: formatBytes(totalBytes) })
          return
        }
        for (const item of items)
          ui.log.info(`  ${item.sizeFormatted.padStart(10)}  ${itemName(item)}${item.sensitive ? ' (you may miss this)' : ''}\n${' '.repeat(14)}${item.id}`)
        ui.outro(items.length > 0 ? 'Add --clear to clear items' : 'Nothing to clear')
        return
      }

      const ids = listOption(options.clear)
      const offered = items.filter(item => !item.paths.some(isProtected))
      const chosen = ids.length > 0 || options.yes || !ui.interactive || offered.length === 0
        ? selectPrivacyItems(items, ids, isProtected)
        : await ui.choose('Select items to clear:', offered.map(item => ({
            item,
            value: item.id,
            label: `${itemName(item)}${item.sensitive ? ' (you may miss this)' : ''}`,
            hint: `${item.sizeFormatted} — ${item.description}`,
          })))

      if (chosen && options.dryRun) {
        const bytes = chosen.reduce((sum, item) => sum + item.sizeBytes, 0)
        if (ui.json)
          ui.result({ dryRun: true, items: chosen, totalBytes: bytes, totalFormatted: formatBytes(bytes) })
        for (const item of chosen)
          ui.log.info(`[DRY RUN] Would clear ${itemName(item)} (${item.sizeFormatted})`)
        ui.outro('Nothing was cleared')
        return
      }
      if (!chosen || (chosen.length > 0 && !await confirmChange(ui, `Permanently clear ${chosen.map(itemName).join(', ')}? This cannot be undone.`, options.yes))) {
        ui.outro('Cancelled')
        return
      }

      const outcome = await clearPrivacyItems(chosen)
      if (outcome.errors.length > 0)
        process.exitCode = 1
      if (ui.json) {
        ui.result({ dryRun: false, ...outcome })
        return
      }
      for (const { id, reason } of outcome.skipped)
        ui.log.info(`Skipped ${id}: ${reason}`)
      for (const { id, error } of outcome.errors)
        ui.log.warn(`Could not clear ${id}: ${error}`)
      if (outcome.cleaned.length > 0)
        ui.log.success(`Cleared ${outcome.cleaned.length} item(s), freeing ${outcome.freedFormatted}`)
      if (outcome.keptCookies > 0)
        ui.log.info(`Kept ${outcome.keptCookies} cookie(s) from sites on your keep list`)
      if (outcome.historyError)
        ui.log.warn(outcome.historyError)
      ui.outro('Done')
    })
}
