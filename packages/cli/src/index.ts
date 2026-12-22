import process from 'node:process'
import { cli } from '@stacksjs/clapp'
import { capabilities, supports, unsupportedReason } from '@system-cleaner/core'
// The root manifest is the version `buddy release` bumps. Hardcoding it here
// meant every compiled binary reported 0.1.0 no matter which tag built it.
import { version } from '../../../package.json'
import { registerCleanCommand } from './commands/clean'
import { registerUninstallCommand } from './commands/uninstall'
import { registerDiskCommand } from './commands/disk'
import { registerMonitorCommand } from './commands/monitor'
import { registerScanCommand } from './commands/scan'
import { registerOptimizeCommand } from './commands/optimize'
import { registerPurgeCommand } from './commands/purge'
import { registerInstallerCommand } from './commands/installer'
import { registerCheckCommand } from './commands/check'
import { registerTouchIdCommand } from './commands/touchid'
import { registerDuplicatesCommand } from './commands/duplicates'
import { registerLargeFilesCommand } from './commands/large-files'
import { registerLeftoversCommand } from './commands/leftovers'
import { registerPrivacyCommand } from './commands/privacy'
import { registerStartupCommand } from './commands/startup'
import { registerSnapshotsCommand } from './commands/snapshots'
import { CliError } from './support/ui'

/**
 * Which capability each command needs to do anything useful.
 *
 * A command missing from this map runs anywhere - `check`, `snapshots` and `touchid`
 * either carry their own platform handling or have nothing to scan.
 */
const COMMAND_CAPABILITY: Record<string, keyof typeof capabilities> = {
  clean: 'cleanTargets',
  uninstall: 'appUninstall',
  disk: 'diskScan',
  monitor: 'processes',
  // `scan` is a whole-machine summary, not a disk scan, so it is gated on the
  // collector its headline numbers come from. It was mapped to `diskScan`,
  // which became true on Windows while `processes` stayed false — and every
  // figure it leads with (health score, CPU, memory, startup items) comes from
  // the side that is missing. It would have printed "System is in good shape!"
  // about a machine it never measured, which is the one failure this map
  // exists to prevent. A command that spans features belongs to the strictest
  // one it needs.
  scan: 'processes',
  optimize: 'maintenance',
  purge: 'developerJunk',
  duplicates: 'diskScan',
  'large-files': 'diskScan',
  leftovers: 'appUninstall',
  privacy: 'privacy',
  startup: 'startupItems',
}

/** Exposed for the test that pins each command to the feature it needs. */
export { COMMAND_CAPABILITY }

/**
 * Why this platform cannot carry out a command, or null when it can.
 *
 * Without this, a Windows build compiles and then every command quietly finds
 * nothing: `launchctl`, `mdfind` and `df -k` are not there, exec swallows the
 * failure, and `system-cleaner clean` reports 0 B reclaimable. In a tool whose
 * only claim is what it can reclaim, "nothing" is indistinguishable from
 * "already clean", and in a binary there is no UI to explain the difference.
 *
 * The desktop app has carried this since 0fce3ad; the CLI shipped without it,
 * which is the thing that has to be true before a .exe is worth producing.
 */
function unsupportedCommand(argv: string[]): string | null {
  const command = argv.find(a => !a.startsWith('-'))
  if (!command) return null

  const needs = COMMAND_CAPABILITY[command]
  if (!needs || supports(needs)) return null

  return `${unsupportedReason(needs)}\nSee https://github.com/stacksjs/system-cleaner/issues/23 for what is implemented where.`
}

export function createCLI() {
  const app = cli('system-cleaner')
    .version(version)
    .help()

  // Register all commands
  registerCleanCommand(app)
  registerUninstallCommand(app)
  registerDiskCommand(app)
  registerMonitorCommand(app)
  registerScanCommand(app)
  registerOptimizeCommand(app)
  registerPurgeCommand(app)
  registerInstallerCommand(app)
  registerCheckCommand(app)
  registerTouchIdCommand(app)
  registerDuplicatesCommand(app)
  registerLargeFilesCommand(app)
  registerLeftoversCommand(app)
  registerPrivacyCommand(app)
  registerStartupCommand(app)
  registerSnapshotsCommand(app)

  return app
}

/**
 * Run one command line and return its exit code.
 *
 * Every failure comes through here, so that it reaches stderr as a sentence
 * and, under `--json`, stdout still holds exactly one document.
 */
export async function runCLI(argv: string[] = process.argv): Promise<number> {
  const args = argv.slice(2)
  const end = args.indexOf('--')
  const json = (end < 0 ? args : args.slice(0, end)).includes('--json')

  try {
    // Before dispatch, not inside each command. A platform with no
    // implementation makes every command find nothing, and in a binary there
    // is no UI to explain that "nothing" meant "I cannot see".
    const unsupported = unsupportedCommand(args)
    if (unsupported)
      throw new CliError(unsupported)

    const app = createCLI()
    if (json) {
      app.on('command:*', () => {
        throw new CliError(`Command "${app.args[0]}" not found. Run \`system-cleaner --help\` to see all commands.`)
      })
    }
    await app.parse(argv)
    if (json && !app.matchedCommand && !app.options.help && !app.options.version)
      throw new CliError('No command given. Put the command before --json.')
    return Number(process.exitCode ?? 0)
  }
  catch (err) {
    const usage = err instanceof Error && 'isUsageError' in err && err.isUsageError === true
    const expected = usage || err instanceof CliError
    const message = err instanceof Error ? err.message : String(err)
    process.stderr.write(`${expected || !(err instanceof Error) ? message : err.stack ?? message}\n`)
    if (json)
      process.stdout.write(`${JSON.stringify({ error: message }, null, 2)}\n`)
    return usage ? 2 : 1
  }
}

export {
  registerCleanCommand,
  registerUninstallCommand,
  registerDiskCommand,
  registerMonitorCommand,
  registerScanCommand,
  registerOptimizeCommand,
  registerPurgeCommand,
  registerInstallerCommand,
  registerCheckCommand,
  registerTouchIdCommand,
  registerDuplicatesCommand,
  registerLargeFilesCommand,
  registerLeftoversCommand,
  registerPrivacyCommand,
  registerStartupCommand,
  registerSnapshotsCommand,
}
