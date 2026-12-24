import type { CLI } from '@stacksjs/clapp'
import type { CleanResult, CleanTarget } from '@system-cleaner/clean'
import process from 'node:process'
import { cleanTargets, dedupeNestedPaths, getCategories, getCleanTargets, scanExistingTargets } from '@system-cleaner/clean'
import { formatBytes } from '@system-cleaner/core'
import { databasePath, loadProtection, recordHistory } from '../support/app-data'
import { CliError, createUi } from '../support/ui'

export interface CleanRun {
  results: CleanResult[]
  totalFreed: number
  /** Targets left alone because they overlap a protected path. */
  shielded: CleanTarget[]
  historyError?: string
}

/**
 * Clean the targets that do not touch a protected path, and record the run.
 *
 * The filter runs before `cleanTargets` drops nested targets. A protected
 * folder inside `~/Library/Caches` rules that whole target out, and the other
 * caches listed beneath it still have to be cleaned in their own right.
 */
export async function cleanUnprotected(
  targets: CleanTarget[],
  options: { dryRun?: boolean, onProgress?: (id: string) => void, databaseFile?: string, clean?: typeof cleanTargets } = {},
): Promise<CleanRun> {
  const startedAt = Date.now()
  const databaseFile = options.databaseFile ?? databasePath()
  const isProtected = loadProtection(databaseFile)
  const shielded = targets.filter(target => isProtected(target.path))
  const { results, totalFreed } = await (options.clean ?? cleanTargets)(targets.filter(target => !shielded.includes(target)), {
    dryRun: options.dryRun,
    onProgress: options.onProgress,
  })

  const run: CleanRun = { results, totalFreed, shielded }
  if (!options.dryRun && totalFreed > 0) {
    const done = results.filter(result => result.success).length
    run.historyError = recordHistory({
      action: 'clean-dir',
      startedAt,
      done: Math.max(1, done),
      failed: results.length - done,
      cleanup: { source: 'quick-clean', mode: 'permanent', freedBytes: totalFreed },
    }, databaseFile)
  }
  return run
}

/** The category asked for. A misspelt one used to report that there was nothing to clean. */
export function knownCategory(category: string): string {
  const known = getCategories()
  if (!known.includes(category))
    throw new CliError(`Unknown category: ${category}. Use one of ${known.join(', ')}.`)
  return category
}

/** Targets that were tried and not cleaned. One that only sudo can clean was never tried. */
export function failedCleans(results: CleanResult[], targets: CleanTarget[]): CleanResult[] {
  const needsSudo = new Set(targets.filter(target => target.requiresSudo).map(target => target.id))
  return results.filter(result => !result.success && !needsSudo.has(result.targetId))
}

export function registerCleanCommand(app: CLI): void {
  app.command('clean', 'Deep clean caches, logs, browser data, and temporary files')
    .option('-c, --category <category>', 'Filter by category (cache, log, browser, developer, system, application, trash, homebrew)')
    .option('-a, --all', 'Clean all categories without prompting')
    .option('--dry-run', 'Preview what would be cleaned without deleting')
    .option('--browser', 'Clean browser caches only')
    .option('--developer', 'Clean developer tool caches only')
    .option('--system', 'Clean system logs and caches only')
    .action(async (options: any) => {
      const ui = await createUi({})
      const { spinner, log, intro, outro } = ui

      intro('System Cleaner — Deep Clean')

      // Determine categories
      let categories: string[] | undefined

      if (options.browser) categories = ['browser']
      else if (options.developer) categories = ['developer']
      else if (options.system) categories = ['system', 'log']
      else if (options.category) categories = [knownCategory(options.category)]

      const targets = getCleanTargets(categories)

      // Scan for existing targets with sizes
      const s = spinner()
      s.start('Scanning for cleanable items...')
      const isProtected = loadProtection()
      const found = await scanExistingTargets(targets)
      const scanResults = found.filter(r => !isProtected(r.target.path))
      s.stop(`Found ${scanResults.length} cleanable items`)

      if (scanResults.length < found.length)
        log.info(`Left out (protected in SystemCleaner): ${found.filter(r => !scanResults.includes(r)).map(r => r.target.name).join(', ')}`)

      if (scanResults.length === 0) {
        log.info('Nothing to clean!')
        outro('Done')
        return
      }

      // Show total reclaimable
      const totalBytes = sizeOnce(scanResults)
      log.info(`Total reclaimable: ${formatBytes(totalBytes)}`)
      log.info('')

      // --all takes every safe target and none of the caution ones (session
      // history, downloaded models, VM boxes). Those have to be picked by name
      // in the interactive list, the same as the app's Select All Safe.
      let selectedTargets = scanResults.map(r => r.target).filter(t => t.risk !== 'caution')
      const leftOut = scanResults.filter(r => r.target.risk === 'caution')
      if (options.all && leftOut.length > 0)
        log.info(`Left out (not rebuilt, pick them without --all): ${leftOut.map(r => r.target.name).join(', ')}`)

      if (!options.all) {
        const selected = await ui.choose('Select items to clean:', scanResults.map(r => ({
          item: r.target,
          value: r.target.id,
          label: `${r.target.name}${r.target.risk === 'caution' ? ' (not rebuilt)' : ''}`,
          hint: `${r.sizeFormatted} — ${r.target.description}`,
        })))

        if (!selected) {
          outro('Cancelled')
          return
        }

        selectedTargets = selected
      }

      // Confirm
      const selectedBytes = sizeOnce(scanResults.filter(r => selectedTargets.some(t => t.id === r.target.id)))

      if (!options.all) {
        const caution = selectedTargets.filter(t => t.risk === 'caution').map(t => t.name)
        const ok = await ui.confirm(`Clean ${selectedTargets.length} items (${formatBytes(selectedBytes)})?${caution.length > 0 ? ` ${caution.join(', ')} ${caution.length === 1 ? 'holds' : 'hold'} content nothing rebuilds.` : ''}`)
        if (!ok) {
          outro('Cancelled')
          return
        }
      }

      // Execute cleaning
      s.start('Cleaning...')
      const result = await cleanUnprotected(selectedTargets, {
        dryRun: options.dryRun,
        onProgress: id => s.message(`Cleaning ${id}...`),
      })
      s.stop(`${options.dryRun ? 'Checked' : 'Cleaned'} ${result.results.filter(r => r.success).length} of ${result.results.length} items`)
      if (failedCleans(result.results, selectedTargets).length > 0)
        process.exitCode = 1

      // Report results
      for (const r of result.results) {
        if (r.success && r.freedBytes > 0) {
          log.success(`${r.targetName}: ${options.dryRun ? 'would free' : 'freed'} ${r.freedFormatted}`)
        }
        else if (r.errors.length > 0) {
          log.warn(`${r.targetName}: ${r.errors[0]}`)
        }
      }

      log.info('')
      if (options.dryRun) {
        log.info(`[DRY RUN] Would free: ${formatBytes(result.totalFreed)}`)
      }
      else {
        log.success(`Total freed: ${formatBytes(result.totalFreed)}`)
        if (result.historyError)
          log.warn(result.historyError)
      }

      outro('Clean complete')
    })
}

/** Add up sizes, counting a folder inside another target once. */
function sizeOnce(results: Awaited<ReturnType<typeof scanExistingTargets>>): number {
  return dedupeNestedPaths(results, r => r.target.path).roots.reduce((sum, r) => sum + r.sizeBytes, 0)
}
