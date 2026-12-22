import type { CLI } from '@stacksjs/clapp'
import { findProjectArtifacts } from '@system-cleaner/disk'
import { formatBytes, HOME } from '@system-cleaner/core'
import * as path from 'node:path'
import { loadProtection } from '../support/app-data'
import { requireFolder } from '../support/folder'
import { removePaths } from '../support/remove'
import { reportRemoval } from '../support/report'
import { createUi } from '../support/ui'

export function registerPurgeCommand(app: CLI): void {
  app.command('purge', 'Find and remove project build artifacts (node_modules, target, dist, etc.)')
    .option('--path <paths>', 'Comma-separated directories to scan (default: ~/Code, ~/Projects, ~/Developer)')
    .option('--dry-run', 'Preview what would be removed')
    .option('--json', 'List what was found as JSON, removing nothing')
    .option('-a, --all', 'Remove all found artifacts without prompting')
    .action(async (options: any) => {
      const ui = await createUi(options)
      const { spinner, log, intro, outro } = ui

      intro('System Cleaner — Project Artifact Purge')

      const searchPaths = options.path
        ? options.path.split(',').map((p: string) => requireFolder(p.trim()))
        : [
            path.join(HOME, 'Code'),
            path.join(HOME, 'Projects'),
            path.join(HOME, 'Developer'),
            path.join(HOME, 'Work'),
          ]

      const s = spinner()
      s.start('Scanning for project build artifacts...')
      const found = await findProjectArtifacts(searchPaths)

      // Drop anything git refuses before it can be selected, rather than
      // after. This command is the reason the gate exists: `--all` takes every
      // artifact and removes it with no prompt whatsoever, so a `blocked` row
      // reaching this list is a committed directory deleted without a question
      // being asked.
      const unblocked = found.filter(a => a.risk !== 'blocked')
      const blocked = found.length - unblocked.length
      const isProtected = loadProtection()
      const artifacts = unblocked.filter(a => !isProtected(a.path))
      const shielded = unblocked.length - artifacts.length

      s.stop(`Found ${artifacts.length} artifact(s)`)

      if (blocked > 0)
        log.info(`Skipped ${blocked} that git tracks, or could not be checked.`)
      if (shielded > 0)
        log.info(`Skipped ${shielded} protected in SystemCleaner.`)

      const totalSize = artifacts.reduce((sum, a) => sum + a.sizeBytes, 0)

      if (options.json) {
        ui.result({ artifacts, totalSize, totalSizeFormatted: formatBytes(totalSize), skippedByGit: blocked, skippedProtected: shielded })
        return
      }

      if (artifacts.length === 0) {
        log.info('No project artifacts found in scan paths.')
        outro('Done')
        return
      }

      log.info(`Total reclaimable: ${formatBytes(totalSize)}`)
      log.info('')

      let selected: typeof artifacts

      if (options.all) {
        const safeArtifacts = artifacts.filter(a => a.risk === 'safe')
        const skippedCaution = artifacts.length - safeArtifacts.length
        if (skippedCaution > 0)
          log.info(`Skipped ${skippedCaution} caution artifact(s) under --all (select interactively to remove build outputs or lockfile-less trees).`)
        selected = safeArtifacts
        if (selected.length === 0) {
          log.info('No safe project artifacts to remove under --all.')
          outro('Done')
          return
        }
      }
      else {
        const chosen = await ui.choose('Select artifacts to remove:', artifacts.map(a => ({
          item: a,
          value: a.path,
          label: `${a.projectName}/${path.basename(a.path)}`,
          hint: `${a.sizeFormatted.padStart(10)} — ${a.type}`,
        })))

        if (!chosen) {
          outro('Cancelled')
          return
        }
        selected = chosen
      }

      if (!options.all) {
        const selectedSize = selected.reduce((sum, a) => sum + a.sizeBytes, 0)
        const ok = await ui.confirm(`Permanently delete ${selected.length} artifact(s) (${formatBytes(selectedSize)})?`)
        if (!ok) {
          outro('Cancelled')
          return
        }
      }

      s.start('Removing artifacts...')
      const outcome = await removePaths(selected, {
        mode: 'permanent',
        source: 'developer',
        action: 'bulk-delete',
        dryRun: options.dryRun,
      })
      s.stop('Done')
      reportRemoval(ui, outcome, { mode: 'permanent', dryRun: options.dryRun })
      outro(options.dryRun ? 'Nothing was removed' : `${outcome.succeeded.length} artifacts removed`)
    })
}
