import type { CLI } from '@stacksjs/clapp'
import { findProjectArtifacts } from '@system-cleaner/disk'
import { formatBytes, HOME, isPathSafe } from '@system-cleaner/core'
import * as fs from 'node:fs'
import * as path from 'node:path'

export function registerPurgeCommand(app: CLI): void {
  app.command('purge', 'Find and remove project build artifacts (node_modules, target, dist, etc.)')
    .option('--path <paths>', 'Comma-separated directories to scan (default: ~/Code, ~/Projects, ~/Developer)')
    .option('--dry-run', 'Preview what would be removed')
    .option('--json', 'Output as JSON')
    .option('-a, --all', 'Remove all found artifacts without prompting')
    .action(async (options: any) => {
      const { multiselect, confirm, spinner, log, intro, outro } = await import('@stacksjs/clapp')

      intro('System Cleaner — Project Artifact Purge')

      const searchPaths = options.path
        ? options.path.split(',').map((p: string) => p.trim().replace(/^~/, HOME))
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
      const artifacts = found.filter(a => a.risk !== 'blocked')
      const blocked = found.length - artifacts.length

      s.stop(`Found ${artifacts.length} artifact(s)`)

      if (blocked > 0)
        log.info(`Skipped ${blocked} that git tracks, or could not be checked.`)

      if (artifacts.length === 0) {
        log.info('No project artifacts found in scan paths.')
        outro('Done')
        return
      }

      const totalSize = artifacts.reduce((sum, a) => sum + a.sizeBytes, 0)

      if (options.json) {
        // eslint-disable-next-line no-console
        console.log(JSON.stringify({ artifacts, totalSize, totalSizeFormatted: formatBytes(totalSize) }, null, 2))
        return
      }

      log.info(`Total reclaimable: ${formatBytes(totalSize)}`)
      log.info('')

      let selected: string[]

      if (options.all) {
        const safeArtifacts = artifacts.filter(a => a.risk === 'safe')
        const skippedCaution = artifacts.length - safeArtifacts.length
        if (skippedCaution > 0)
          log.info(`Skipped ${skippedCaution} caution artifact(s) under --all (select interactively to remove build outputs or lockfile-less trees).`)
        selected = safeArtifacts.map(a => a.path)
        if (selected.length === 0) {
          log.info('No safe project artifacts to remove under --all.')
          outro('Done')
          return
        }
      }
      else {
        const result = await multiselect({
          message: 'Select artifacts to remove:',
          options: artifacts.map(a => ({
            value: a.path,
            label: `${a.projectName}/${path.basename(a.path)}`,
            hint: `${formatBytes(a.sizeBytes).padStart(10)} — ${a.type}`,
          })),
          required: true,
        })

        if (!Array.isArray(result) || result.length === 0) {
          outro('Cancelled')
          return
        }
        selected = result as string[]
      }

      const selectedArtifacts = artifacts.filter(a => selected.includes(a.path))
      const selectedSize = selectedArtifacts.reduce((sum, a) => sum + a.sizeBytes, 0)

      if (!options.all) {
        const ok = (await confirm({
          message: `Remove ${selectedArtifacts.length} artifact(s) (${formatBytes(selectedSize)})?`,
        })) as unknown as boolean
        if (!ok) {
          outro('Cancelled')
          return
        }
      }

      // Execute removal
      s.start('Removing artifacts...')
      let freed = 0
      let errors = 0

      for (const artifact of selectedArtifacts) {
        try {
          const check = isPathSafe(artifact.path)
          if (!check.safe) {
            log.warn(`Refused ${artifact.path}: ${check.reason || 'Unsafe path'}`)
            errors++
            continue
          }
          if (!options.dryRun) {
            fs.rmSync(artifact.path, { recursive: true, force: true })
          }
          freed += artifact.sizeBytes
        }
        catch {
          errors++
        }
      }
      s.stop('Done')

      if (options.dryRun) {
        log.info(`[DRY RUN] Would free: ${formatBytes(freed)}`)
      }
      else {
        log.success(`Freed ${formatBytes(freed)}`)
        if (errors > 0)
          log.warn(`${errors} error(s) during removal`)
      }

      outro(`${selectedArtifacts.length} artifacts removed`)
    })
}
