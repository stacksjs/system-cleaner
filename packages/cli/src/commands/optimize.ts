import type { CLI } from '@stacksjs/clapp'
import type { MaintenanceTask } from '@system-cleaner/clean'
import { MAINTENANCE_TASKS } from '@system-cleaner/clean'
import { exec } from '@system-cleaner/core'
import { createUi } from '../support/ui'

const SPOTLIGHT = 'spotlight'

/**
 * Drop the Spotlight rebuild unless somebody agreed to it on its own.
 *
 * Every other task restarts a process or drops a cache. This one erases the
 * search index, and search then misses files for hours while it is rebuilt.
 * `ask` is absent when there is nobody to answer.
 */
export async function withSpotlightConsent(
  tasks: MaintenanceTask[],
  consent: { flagged?: boolean, ask?: () => Promise<boolean> },
): Promise<MaintenanceTask[]> {
  if (consent.flagged || !tasks.some(task => task.id === SPOTLIGHT))
    return tasks
  if (consent.ask && await consent.ask())
    return tasks
  return tasks.filter(task => task.id !== SPOTLIGHT)
}

export function registerOptimizeCommand(app: CLI): void {
  app.command('optimize', 'System optimization — rebuild caches, fix services, tune performance')
    .option('-a, --all', 'Run all optimization tasks (asks before erasing the Spotlight index)')
    .option('--dns', 'Flush DNS cache only')
    .option('--spotlight', 'Rebuild Spotlight index only')
    .option('--rebuild-spotlight', 'Agree to erase the Spotlight index, without being asked')
    .option('--finder', 'Restart Finder only')
    .option('--dock', 'Restart Dock only')
    .option('--dry-run', 'Show commands without executing')
    .action(async (options: any) => {
      const ui = await createUi({})
      const { spinner, log, intro, outro } = ui

      intro('System Cleaner — System Optimizer')

      // Handle specific task shortcuts
      let selectedTasks: MaintenanceTask[] = []

      if (options.dns) selectedTasks = MAINTENANCE_TASKS.filter(t => t.id === 'dns-cache')
      else if (options.spotlight) selectedTasks = MAINTENANCE_TASKS.filter(t => t.id === 'spotlight')
      else if (options.finder) selectedTasks = MAINTENANCE_TASKS.filter(t => t.id === 'finder')
      else if (options.dock) selectedTasks = MAINTENANCE_TASKS.filter(t => t.id === 'dock')
      else if (options.all) {
        selectedTasks = MAINTENANCE_TASKS
      }
      else {
        const selected = await ui.choose('Select optimizations to run:', MAINTENANCE_TASKS.map(task => ({
          item: task,
          value: task.id,
          label: task.name,
          hint: `${task.description}${task.requiresSudo ? ' (requires sudo)' : ''}`,
        })))

        if (!selected) {
          outro('Cancelled')
          return
        }

        selectedTasks = selected
      }

      if (!options.dryRun) {
        const agreed = await withSpotlightConsent(selectedTasks, {
          flagged: options.rebuildSpotlight,
          ask: ui.interactive
            ? () => ui.confirm('Erase the Spotlight index on every volume? Search will miss files for hours while it is rebuilt.', false)
            : undefined,
        })
        if (agreed.length < selectedTasks.length)
          log.info('Left out: Rebuild Spotlight Index. Pass --rebuild-spotlight to include it.')
        selectedTasks = agreed
      }

      if (selectedTasks.length === 0) {
        log.info('No tasks selected.')
        outro('Done')
        return
      }

      // Check if any tasks require sudo
      const needsSudo = selectedTasks.some(t => t.requiresSudo)
      if (needsSudo && !options.dryRun) {
        log.warn('Some tasks require elevated privileges (sudo)')
      }

      if (!options.all && !options.dryRun) {
        const ok = await ui.confirm(`Run ${selectedTasks.length} optimization task(s)?`)
        if (!ok) {
          outro('Cancelled')
          return
        }
      }

      // Execute tasks. Unlike the app, a terminal *can* answer a sudo prompt,
      // so the CLI runs the whole table rather than refusing half of it.
      const s = spinner()
      let succeeded = 0
      let failed = 0

      for (const task of selectedTasks) {
        if (options.dryRun) {
          log.info(`[DRY RUN] ${task.name}: ${task.command}${task.id === SPOTLIGHT && !options.rebuildSpotlight ? ' (asks first)' : ''}`)
          succeeded++
          continue
        }

        s.start(`Running: ${task.name}...`)
        const result = await exec(task.command, { timeout: 60_000 })

        if (result.ok || result.exitCode === 0) {
          s.stop(`${task.name} — done`)
          succeeded++
        }
        else {
          s.stop(`${task.name} — failed`)
          log.warn(`  ${result.stderr || 'Unknown error'}`)
          failed++
        }
      }

      log.info('')
      if (failed === 0) {
        log.success(`All ${succeeded} task(s) completed successfully`)
      }
      else {
        log.warn(`${succeeded} succeeded, ${failed} failed`)
      }

      outro('Optimization complete')
    })
}
