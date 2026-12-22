import type { CLI } from '@stacksjs/clapp'
import type { AppInfo, AppRemnant, UninstallResult } from '@system-cleaner/uninstall'
import type { ProtectionCheck } from '../support/app-data'
import process from 'node:process'
import * as fs from 'node:fs'
import { discoverApps, findRemnants, uninstallApp } from '@system-cleaner/uninstall'
import { formatBytes, getDirSize } from '@system-cleaner/core'
import { moveToTrash } from '@system-cleaner/disk'
import { databasePath, loadProtection, recordHistory } from '../support/app-data'
import { CliError } from '../support/ui'

const KEPT = 'Kept, because it is protected in SystemCleaner'

export interface UninstallPlan {
  remove: AppRemnant[]
  kept: Array<{ remnant: AppRemnant, reason: string }>
  /** The app and what goes with it. Kept items are not in here. */
  totalBytes: number
}

/** Decide what goes with the app and what stays behind. */
export function planUninstall(
  app: AppInfo,
  remnants: AppRemnant[],
  options: { includeUserData?: boolean, isProtected: ProtectionCheck },
): UninstallPlan {
  if (options.isProtected(app.path))
    throw new CliError(`${app.name} is protected in SystemCleaner. Remove it from Protected Paths first.`)

  const remove: AppRemnant[] = []
  const kept: UninstallPlan['kept'] = []
  for (const remnant of remnants) {
    if (options.isProtected(remnant.path))
      kept.push({ remnant, reason: 'protected in SystemCleaner' })
    else if (remnant.holdsUserData === true && !options.includeUserData)
      kept.push({ remnant, reason: 'holds your own data, add --include-user-data to remove it' })
    else
      remove.push(remnant)
  }
  return { remove, kept, totalBytes: remove.reduce((sum, remnant) => sum + remnant.sizeBytes, app.sizeBytes) }
}

/**
 * Uninstall behind the Protected Paths list, and record it.
 *
 * `uninstallApp` looks the remnants up again, so the list is checked for each
 * path at the moment it would go rather than trusted from the plan.
 */
export async function uninstallUnprotected(
  app: AppInfo,
  options: {
    mode: 'trash' | 'permanent'
    deep: boolean
    includeUserData?: boolean
    installedBundleIds: string[]
    onProgress?: (step: string) => void
    databaseFile?: string
    uninstall?: typeof uninstallApp
  },
): Promise<{ result: UninstallResult, historyError?: string }> {
  const { databaseFile = databasePath(), uninstall = uninstallApp, ...rest } = options
  const startedAt = Date.now()
  const isProtected = loadProtection(databaseFile)
  const result = await uninstall(app, {
    ...rest,
    removePath: async (target, mode) => {
      if (isProtected(target))
        return { success: false, error: KEPT }
      if (mode === 'trash')
        return moveToTrash(target)
      try {
        await fs.promises.rm(target, { recursive: true, force: true })
        return { success: true }
      }
      catch (err) {
        return { success: false, error: err instanceof Error ? err.message : String(err) }
      }
    },
  })
  // Leaving a protected remnant behind is what was asked for, not a failure.
  if (result.removedPaths.includes(app.path)) {
    result.errors = result.errors.filter(error => !error.endsWith(KEPT))
    result.success = result.errors.length === 0
  }
  const historyError = recordHistory({
    action: 'app-uninstall',
    startedAt,
    done: result.removedPaths.length,
    failed: result.errors.length,
    cleanup: { source: 'uninstall', mode: options.mode, freedBytes: result.totalFreed },
  }, databaseFile)
  return { result, historyError }
}

export function registerUninstallCommand(app: CLI): void {
  app.command('uninstall [app-name]', 'Smart uninstall apps with deep remnant removal')
    .option('--list', 'List all installed apps')
    .option('--deep', 'Include deep scan for hidden remnants (default)')
    .option('--shallow', 'Only remove the app bundle, skip remnant scan')
    .option('--permanent', 'Delete permanently instead of moving to the Trash')
    .option('--include-user-data', 'Also remove folders holding your own data, such as settings and models')
    .option('--dry-run', 'Preview what would be removed without deleting')
    .option('--include-system', 'Include system apps in listing')
    .action(async (appName: string | undefined, options: any) => {
      const { select, confirm, spinner, log, intro, outro } = await import('@stacksjs/clapp')

      intro('System Cleaner — Smart Uninstaller')

      if (options.list) {
        const s = spinner()
        s.start('Discovering installed apps...')
        const apps = await discoverApps(options.includeSystem)
        s.stop(`Found ${apps.length} apps`)

        for (const app of apps) {
          log.info(`  ${app.name} (${app.version || '—'}) — ${app.bundleId || app.path}`)
        }

        outro(`${apps.length} applications`)
        return
      }

      // Every app, system ones included, so that files belonging to one of them
      // are not claimed for the app being removed.
      const installed = await discoverApps(true)
      const installedBundleIds = installed.map(a => a.bundleId).filter(Boolean)
      const offered = options.includeSystem ? installed : installed.filter(a => !a.isSystemApp)

      // Find the app to uninstall
      let targetApp

      if (appName) {
        const query = appName.toLowerCase()
        const matches = offered.filter(a => a.name.toLowerCase().includes(query) || a.bundleId.toLowerCase().includes(query))

        if (matches.length === 0) {
          throw new CliError(`No app found matching "${appName}"`)
        }

        if (matches.length === 1) {
          targetApp = matches[0]
        }
        else {
          const selected = (await select({
            message: 'Multiple apps found. Select one:',
            options: matches.map(app => ({
              value: app.path,
              label: `${app.name} (${app.version || '—'})`,
              hint: app.path,
            })),
          })) as unknown as string

          targetApp = matches.find(a => a.path === selected)
          if (!targetApp) {
            outro('Cancelled')
            return
          }
        }
      }
      else {
        const selected = (await select({
          message: 'Select an app to uninstall:',
          options: offered.map(app => ({
            value: app.path,
            label: `${app.name} (${app.version || '—'})`,
            hint: app.bundleId,
          })),
          maxItems: 15,
        })) as unknown as string

        targetApp = offered.find(a => a.path === selected)
        if (!targetApp) {
          outro('Cancelled')
          return
        }
      }

      // Scan for remnants
      const s = spinner()
      const deep = options.shallow !== true
      s.start(deep ? 'Scanning for app remnants...' : 'Preparing uninstall...')

      const mode = options.permanent ? 'permanent' : 'trash'
      // Discovery leaves the size at 0, which made the total miss the app itself.
      const [sizeBytes, remnants] = await Promise.all([
        getDirSize(targetApp.path),
        deep ? findRemnants(targetApp, { installedBundleIds }) : [],
      ])
      const app = { ...targetApp, sizeBytes }
      s.stop(`Found ${remnants.length} remnant location(s)`)
      const plan = planUninstall(app, remnants, { includeUserData: options.includeUserData, isProtected: loadProtection() })

      // Show summary
      log.info('')
      log.info(`App: ${app.name} (${app.bundleId})`)
      log.info(`Bundle size: ${formatBytes(app.sizeBytes)}`)

      if (plan.remove.length > 0) {
        log.info(`Remnants: ${formatBytes(plan.totalBytes - app.sizeBytes)} across ${plan.remove.length} locations`)
        log.info('')
        for (const remnant of plan.remove.slice(0, 10)) {
          log.info(`  ${formatBytes(remnant.sizeBytes).padStart(10)} ${remnant.type.padEnd(20)} ${remnant.path}`)
        }
        if (plan.remove.length > 10)
          log.info(`  ... and ${plan.remove.length - 10} more`)
      }

      if (plan.kept.length > 0) {
        log.info('')
        log.info('Kept, and not counted below:')
        for (const { remnant, reason } of plan.kept)
          log.info(`  ${formatBytes(remnant.sizeBytes).padStart(10)} ${remnant.path} (${reason})`)
      }

      log.info('')
      const total = formatBytes(plan.totalBytes)
      log.info(mode === 'trash' ? `Total to move to the Trash: ${total}` : `Total to delete permanently: ${total}`)

      if (options.dryRun) {
        log.info('[DRY RUN] No files were removed')
        outro('Done')
        return
      }

      // Confirm. Ctrl+C answers with a symbol, which is truthy.
      const what = plan.remove.length > 0 ? `${app.name} and ${plan.remove.length} remnant(s)` : app.name
      const ok = await confirm({
        message: mode === 'trash' ? `Move ${what} to the Trash?` : `Permanently delete ${what}? This cannot be undone.`,
        initialValue: mode === 'trash',
      }) === true

      if (!ok) {
        outro('Cancelled')
        return
      }

      // Execute
      s.start(`Uninstalling ${app.name}...`)
      const { result, historyError } = await uninstallUnprotected(app, {
        mode,
        deep,
        includeUserData: options.includeUserData,
        installedBundleIds,
        onProgress: step => s.message(step),
      })
      s.stop(result.success ? 'Uninstall complete' : 'Uninstall finished with problems')

      if (result.removedPaths.length > 0) {
        log.success(mode === 'trash'
          ? `Moved ${result.removedPaths.length} item(s) to the Trash (${result.totalFreedFormatted}). Empty the Trash to get the space back.`
          : `Permanently deleted ${result.removedPaths.length} item(s), freeing ${result.totalFreedFormatted}`)
      }

      if (result.errors.length > 0) {
        process.exitCode = 1
        log.warn(`${result.errors.length} item(s) were not removed:`)
        for (const err of result.errors.slice(0, 5))
          log.warn(`  ${err}`)
      }
      if (historyError)
        log.warn(historyError)

      outro('Done')
    })
}
