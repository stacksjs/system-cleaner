import type { CLI } from '@stacksjs/clapp'
import { formatBytes, HOME, exec, shellEscape } from '@system-cleaner/core'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { removePaths } from '../support/remove'
import { reportRemoval } from '../support/report'
import { createUi } from '../support/ui'

// eslint-disable-next-line pickier/no-unused-vars
const INSTALLER_EXTENSIONS = new Set(['.dmg', '.pkg', '.mpkg', '.iso', '.xip'])

const SCAN_LOCATIONS = [
  { path: path.join(HOME, 'Downloads'), label: 'Downloads' },
  { path: path.join(HOME, 'Desktop'), label: 'Desktop' },
  { path: path.join(HOME, 'Documents'), label: 'Documents' },
  { path: path.join(HOME, 'Library/Downloads'), label: 'Library Downloads' },
  { path: path.join(HOME, 'Library/Caches/Homebrew'), label: 'Homebrew' },
  { path: path.join(HOME, 'Library/Mobile Documents/com~apple~CloudDocs/Downloads'), label: 'iCloud Downloads' },
  { path: path.join(HOME, 'Library/Containers/com.apple.mail/Data/Library/Mail Downloads'), label: 'Mail' },
  { path: '/Users/Shared', label: 'Shared' },
]

interface InstallerFile {
  path: string
  name: string
  sizeBytes: number
  source: string
}

export function registerInstallerCommand(app: CLI): void {
  app.command('installer', 'Find and remove installer files (.dmg, .pkg, .iso, .xip)')
    .option('--dry-run', 'Preview what would be removed')
    .option('--json', 'List what was found as JSON, removing nothing')
    .option('-a, --all', 'Remove all found installers without prompting')
    .action(async (options: any) => {
      const ui = await createUi(options)
      const { spinner, log, intro, outro } = ui

      intro('System Cleaner — Installer File Finder')

      const s = spinner()
      s.start('Scanning for installer files...')

      const installers: InstallerFile[] = []

      for (const location of SCAN_LOCATIONS) {
        if (!fs.existsSync(location.path))
          continue

        try {
          const result = await exec(
            `find ${shellEscape(location.path)} -maxdepth 2 -type f \\( -name "*.dmg" -o -name "*.pkg" -o -name "*.mpkg" -o -name "*.iso" -o -name "*.xip" \\) 2>/dev/null`,
            { timeout: 10_000 },
          )

          if (result.ok && result.stdout) {
            for (const filePath of result.stdout.split('\n').filter(Boolean)) {
              try {
                const stat = fs.lstatSync(filePath)
                if (stat.isSymbolicLink() || !stat.isFile())
                  continue
                installers.push({
                  path: filePath,
                  name: path.basename(filePath),
                  sizeBytes: stat.size,
                  source: location.label,
                })
              }
              catch { /* skip */ }
            }
          }
        }
        catch { /* skip */ }
      }

      s.stop(`Found ${installers.length} installer file(s)`)

      // Sort by size descending
      installers.sort((a, b) => b.sizeBytes - a.sizeBytes)
      const totalSize = installers.reduce((sum, f) => sum + f.sizeBytes, 0)

      if (options.json) {
        ui.result({ files: installers, totalSize, totalSizeFormatted: formatBytes(totalSize) })
        return
      }

      if (installers.length === 0) {
        log.info('No installer files found.')
        outro('Done')
        return
      }

      log.info(`Total: ${formatBytes(totalSize)}`)
      log.info('')

      let selected: InstallerFile[]

      if (options.all) {
        selected = installers
      }
      else {
        const chosen = await ui.choose('Select installer files to remove:', installers.map(f => ({
          item: f,
          value: f.path,
          label: f.name,
          hint: `${formatBytes(f.sizeBytes).padStart(10)} — ${f.source}`,
        })))

        if (!chosen) {
          outro('Cancelled')
          return
        }
        selected = chosen
      }

      if (!options.all) {
        const selectedSize = selected.reduce((sum, f) => sum + f.sizeBytes, 0)
        const ok = await ui.confirm(`Move ${selected.length} file(s) (${formatBytes(selectedSize)}) to the Trash?`)
        if (!ok) {
          outro('Cancelled')
          return
        }
      }

      // Move to trash (safer than rm)
      s.start('Moving to Trash...')
      const outcome = await removePaths(selected, {
        mode: 'trash',
        source: 'installer',
        action: 'bulk-delete',
        dryRun: options.dryRun,
      })
      s.stop('Done')
      reportRemoval(ui, outcome, { mode: 'trash', dryRun: options.dryRun })
      outro('Done')
    })
}
