import type { CLI } from '@stacksjs/clapp'
import { formatBytes } from '@system-cleaner/core'
import { scanLargeFiles } from '@system-cleaner/disk'
import { loadProtection } from '../support/app-data'
import { requireFolder, shortPath } from '../support/folder'
import { removePaths } from '../support/remove'
import { reportRemoval } from '../support/report'
import { CliError, createUi, positiveNumber } from '../support/ui'

export function registerLargeFilesCommand(app: CLI): void {
  app.command('large-files [path]', 'List the largest individual files (default: your home folder)')
    .option('--min-size <mb>', 'Ignore files smaller than this many megabytes', { default: 100 })
    .option('--limit <count>', 'Number of files to list', { default: 50 })
    .option('--delete', 'Pick files to move to the Trash (needs a terminal)')
    .option('--dry-run', 'With --delete, preview what would be moved')
    .option('--json', 'Output the list as JSON')
    .action(async (targetPath: string | undefined, options: any) => {
      const ui = await createUi(options)
      const root = requireFolder(targetPath)
      const minSizeBytes = positiveNumber('--min-size', options.minSize) * 1024 * 1024
      const limit = positiveNumber('--limit', options.limit)
      // There is no --yes here. Being large is not a reason to delete a file,
      // so somebody has to pick each one.
      if (options.delete && !ui.interactive)
        throw new CliError('Large files are picked by hand, so --delete needs a terminal and cannot be combined with --json.')
      ui.intro('System Cleaner — Large Files')

      const s = ui.spinner()
      s.start(`Looking for large files in ${shortPath(root)}...`)
      const scan = scanLargeFiles({ roots: [root], minSizeBytes, limit })
      s.stop(`Found ${scan.matched} file(s) holding ${formatBytes(scan.totalBytes)}`)

      if (scan.truncated)
        ui.log.warn('The scan stopped early. Name a smaller folder to cover it completely.')
      if (scan.unreadableFolders > 0)
        ui.log.warn(`${scan.unreadableFolders} folder(s) could not be read.`)

      const isProtected = loadProtection()
      if (ui.json) {
        ui.result({ path: root, ...scan, files: scan.files.map(file => ({ ...file, protected: isProtected(file.path) })) })
        return
      }

      if (!options.delete) {
        for (const file of scan.files)
          ui.log.info(`  ${file.sizeFormatted.padStart(10)}  ${shortPath(file.path)}${isProtected(file.path) ? ' (protected)' : ''}`)
        ui.outro(scan.files.length > 0 ? 'Add --delete to pick files to move to the Trash' : 'No large files found')
        return
      }

      const offered = scan.files.filter(file => !isProtected(file.path))
      if (offered.length === 0) {
        ui.outro('Nothing to pick from')
        return
      }
      const chosen = await ui.choose('Select files to move to the Trash:', offered.map(file => ({
        item: file,
        value: file.path,
        label: shortPath(file.path),
        hint: file.sizeFormatted,
      })))
      const total = formatBytes((chosen ?? []).reduce((sum, file) => sum + file.sizeBytes, 0))
      if (!chosen || (!options.dryRun && !await ui.confirm(`Move ${chosen.length} file(s) (${total}) to the Trash?`, false))) {
        ui.outro('Cancelled')
        return
      }

      const outcome = await removePaths(chosen, { mode: 'trash', source: 'large-files', action: 'bulk-delete', dryRun: options.dryRun })
      reportRemoval(ui, outcome, { mode: 'trash', dryRun: options.dryRun })
      ui.outro('Done')
    })
}
