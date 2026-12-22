import type { CLI } from '@stacksjs/clapp'
import type { DuplicateGroup } from '@system-cleaner/disk'
import type { ProtectionCheck } from '../support/app-data'
import * as fs from 'node:fs'
import { formatBytes } from '@system-cleaner/core'
import { findDuplicates } from '@system-cleaner/disk'
import { loadProtection } from '../support/app-data'
import { requireFolder, shortPath } from '../support/folder'
import { removePaths } from '../support/remove'
import { reportRemoval } from '../support/report'
import { confirmChange, createUi, positiveNumber } from '../support/ui'

export interface RedundantCopy {
  path: string
  /** What deleting it can give back, at most. */
  sizeBytes: number
  /** The copy that stays. */
  keeper: string
}

/** Every copy but the one the scan keeps, leaving out what is protected. */
export function redundantCopies(groups: DuplicateGroup[], isProtected: ProtectionCheck): RedundantCopy[] {
  return groups.flatMap((group) => {
    const keeper = group.files.find(file => file.keep)
    // A group with nothing marked to keep would otherwise lose every copy.
    if (!keeper)
      return []
    return group.files
      .filter(file => file !== keeper && !isProtected(file.path))
      .map(file => ({ path: file.path, sizeBytes: file.freeableBytes, keeper: keeper.path }))
  })
}

/**
 * Whether deleting a copy would still leave the kept one, asked again at the
 * moment of deletion.
 *
 * The scan can be minutes old by then: the kept file may have been moved or
 * edited, which would make the "duplicate" the only copy. The two paths can
 * also be one file. macOS shows the data volume at `/Users` and again under
 * `/System/Volumes/Data`, and a scan of `/` reads that as a pair.
 */
export function copyStillRedundant(groups: DuplicateGroup[]): (target: string) => string | undefined {
  const known = new Map(groups.flatMap(group => group.files.map(file => [file.path, { file, group }] as const)))

  const unchanged = (file: DuplicateGroup['files'][number]): fs.Stats | undefined => {
    const stat = fs.lstatSync(file.path, { throwIfNoEntry: false })
    return stat?.isFile() && stat.size === file.sizeBytes && stat.mtime.toISOString() === file.modifiedAt ? stat : undefined
  }

  return (target) => {
    const entry = known.get(target)
    const keeper = entry?.group.files.find(file => file.keep)
    if (!entry || !keeper || keeper.path === target)
      return 'This is the copy being kept'
    const copyStat = unchanged(entry.file)
    if (!copyStat)
      return 'Changed since the scan'
    const keeperStat = unchanged(keeper)
    if (!keeperStat)
      return `The copy to keep changed since the scan: ${keeper.path}`
    if (copyStat.dev === keeperStat.dev && copyStat.ino === keeperStat.ino)
      return 'This is the same file as the copy being kept'
  }
}

export function registerDuplicatesCommand(app: CLI): void {
  app.command('duplicates [path]', 'Find files that are identical byte for byte (default: your home folder)')
    .option('--min-size <mb>', 'Ignore files smaller than this many megabytes', { default: 1 })
    .option('--limit <count>', 'Number of groups to list', { default: 50 })
    .option('--delete', 'Move redundant copies to the Trash, always keeping one')
    .option('-y, --yes', 'With --delete, take every redundant copy listed without asking')
    .option('--dry-run', 'With --delete, preview what would be moved')
    .option('--json', 'Output as JSON')
    .action(async (targetPath: string | undefined, options: any) => {
      const ui = await createUi(options)
      const root = requireFolder(targetPath)
      const minSizeBytes = positiveNumber('--min-size', options.minSize) * 1024 * 1024
      const limit = positiveNumber('--limit', options.limit)
      ui.intro('System Cleaner — Duplicates')

      const s = ui.spinner()
      s.start(`Comparing files in ${shortPath(root)}...`)
      const scan = findDuplicates({ roots: [root], minSizeBytes, limit })
      s.stop(`Found ${scan.duplicateCount} redundant copies holding ${scan.wastedIsUpperBound ? 'up to ' : ''}${scan.wastedFormatted}`)

      if (scan.truncated)
        ui.log.warn('The scan stopped early or found more than it lists. Name a smaller folder to cover it completely.')
      if (scan.unreadableFolders > 0)
        ui.log.warn(`${scan.unreadableFolders} folder(s) could not be read.`)

      const isProtected = loadProtection()
      if (!options.delete) {
        if (ui.json) {
          ui.result({ path: root, ...scan, groups: scan.groups.map(group => ({ ...group, files: group.files.map(file => ({ ...file, protected: isProtected(file.path) })) })) })
          return
        }
        for (const group of scan.groups) {
          ui.log.info(`${group.sizeFormatted} each, ${group.count} copies`)
          for (const file of group.files)
            ui.log.info(`  ${file.keep ? 'keep' : '    '}  ${shortPath(file.path)}${isProtected(file.path) ? ' (protected)' : ''}`)
        }
        ui.outro(scan.groups.length > 0 ? 'Add --delete to move redundant copies to the Trash' : 'No duplicates found')
        return
      }

      const copies = redundantCopies(scan.groups, isProtected)
      const chosen = options.yes || options.dryRun || !ui.interactive || copies.length === 0
        ? copies
        : await ui.choose('Select copies to move to the Trash:', copies.map(copy => ({
            item: copy,
            value: copy.path,
            label: shortPath(copy.path),
            hint: `${formatBytes(copy.sizeBytes)} — keeps ${shortPath(copy.keeper)}`,
          })))
      const total = formatBytes((chosen ?? []).reduce((sum, copy) => sum + copy.sizeBytes, 0))
      if (!chosen || (chosen.length > 0 && !options.dryRun && !await confirmChange(ui, `Move ${chosen.length} copies (${total}) to the Trash?`, options.yes))) {
        ui.outro('Cancelled')
        return
      }

      const outcome = await removePaths(chosen, {
        mode: 'trash',
        source: 'duplicates',
        action: 'bulk-delete',
        dryRun: options.dryRun,
        recheck: copyStillRedundant(scan.groups),
      })
      reportRemoval(ui, outcome, { mode: 'trash', dryRun: options.dryRun })
      ui.outro('Done')
    })
}
