import type { CLI } from '@stacksjs/clapp'
import type { StartupItem } from '@system-cleaner/uninstall'
import process from 'node:process'
import { discoverStartupItems, removeStartupItems, toggleStartupItem } from '@system-cleaner/uninstall'
import { databasePath, loadProtection, recordHistory } from '../support/app-data'
import { shortPath } from '../support/folder'
import { CliError, confirmChange, createUi, listOption } from '../support/ui'

export type StartupAction = 'enable' | 'disable' | 'remove'

/** Find the items named on the command line, by label or by file. */
export function matchStartupItems(items: StartupItem[], names: string[]): StartupItem[] {
  return names.map((name) => {
    const matches = items.filter(item => item.filepath === name || item.label === name)
    if (matches.length === 0)
      throw new CliError(`No startup item called ${name}. Run \`system-cleaner startup\` to see them.`)
    if (matches.length > 1)
      throw new CliError(`More than one startup item is called ${name}. Name its file instead:\n${matches.map(item => `  ${item.filepath}`).join('\n')}`)
    return matches[0]
  })
}

export interface StartupOutcome {
  succeeded: string[]
  skipped: Array<{ filepath: string, reason: string }>
  failed: Array<{ filepath: string, error: string }>
  historyError?: string
}

export async function changeStartupItems(
  items: StartupItem[],
  action: StartupAction,
  options: { databaseFile?: string, toggle?: typeof toggleStartupItem, remove?: typeof removeStartupItems } = {},
): Promise<StartupOutcome> {
  const startedAt = Date.now()
  const databaseFile = options.databaseFile ?? databasePath()
  const outcome: StartupOutcome = { succeeded: [], skipped: [], failed: [] }

  if (action === 'remove') {
    const isProtected = loadProtection(databaseFile)
    const allowed = items.map(item => item.filepath).filter(file => !isProtected(file))
    for (const { filepath } of items) {
      if (!allowed.includes(filepath))
        outcome.skipped.push({ filepath, reason: 'Protected in SystemCleaner' })
    }
    if (allowed.length > 0)
      Object.assign(outcome, await (options.remove ?? removeStartupItems)(allowed))
  }
  else {
    for (const { filepath } of items) {
      const result = await (options.toggle ?? toggleStartupItem)(filepath, action)
      if (result.success)
        outcome.succeeded.push(filepath)
      else
        outcome.failed.push({ filepath, error: result.error || 'Operation failed' })
    }
  }

  outcome.historyError = recordHistory({
    action: action === 'remove' ? 'remove-startup' : 'toggle-startup',
    startedAt,
    done: outcome.succeeded.length,
    failed: outcome.failed.length,
  }, databaseFile)
  return outcome
}

export function registerStartupCommand(app: CLI): void {
  app.command('startup', 'List what starts at login, and turn items on or off')
    .option('--disable <names>', 'Turn off these comma-separated items')
    .option('--enable <names>', 'Turn these comma-separated items back on')
    .option('--remove <names>', 'Permanently delete the files of these comma-separated items')
    .option('-y, --yes', 'Make the change without asking')
    .option('--json', 'Output as JSON')
    .action(async (options: any) => {
      const ui = await createUi(options)
      const asked = (['enable', 'disable', 'remove'] as const).filter(action => options[action] !== undefined)
      if (asked.length > 1)
        throw new CliError('Use one of --enable, --disable and --remove at a time.')
      ui.intro('System Cleaner — Startup Items')
      const items = await discoverStartupItems()

      if (asked.length === 0) {
        if (ui.json) {
          ui.result({ items: items.map(({ icon: _icon, ...item }) => item) })
          return
        }
        for (const item of items) {
          const state = item.targetMissing ? 'broken' : item.disabled ? 'off' : 'on'
          ui.log.info(`  ${state.padEnd(6)}  ${item.label} (${item.vendor}, ${item.scope})\n${' '.repeat(10)}${shortPath(item.filepath)}`)
        }
        ui.outro(`${items.length} startup item(s). "broken" means the program is gone.`)
        return
      }

      const action = asked[0]
      const names = listOption(options[action])
      if (names.length === 0)
        throw new CliError(`--${action} needs the name of a startup item.`)
      const chosen = matchStartupItems(items, names)
      const list = chosen.map(item => item.label).join(', ')
      const question = action === 'remove'
        ? `Permanently delete the startup files of ${list}? This cannot be undone.`
        : `${action === 'enable' ? 'Turn on' : 'Turn off'} ${list}?`
      if (!await confirmChange(ui, question, options.yes)) {
        ui.outro('Cancelled')
        return
      }

      const outcome = await changeStartupItems(chosen, action)
      if (outcome.failed.length > 0)
        process.exitCode = 1
      if (ui.json) {
        ui.result({ action, ...outcome })
        return
      }
      for (const { filepath, reason } of outcome.skipped)
        ui.log.info(`Skipped ${shortPath(filepath)}: ${reason}`)
      for (const { filepath, error } of outcome.failed)
        ui.log.warn(`Could not ${action} ${shortPath(filepath)}: ${error}`)
      if (outcome.succeeded.length > 0)
        ui.log.success(`${{ enable: 'Turned on', disable: 'Turned off', remove: 'Removed' }[action]} ${outcome.succeeded.length} item(s)`)
      if (outcome.historyError)
        ui.log.warn(outcome.historyError)
      ui.outro('Done')
    })
}
