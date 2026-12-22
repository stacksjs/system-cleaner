import process from 'node:process'

/** A problem to report as one line, not a stack trace. Exits non-zero. */
export class CliError extends Error {}

export interface Choice<T> {
  item: T
  value: string
  label: string
  hint?: string
}

type Print = (message?: string) => void

export interface Ui {
  /** True when stdout carries one JSON document and nothing else. */
  json: boolean
  /** True when there is somebody to answer a question. */
  interactive: boolean
  intro: (title: string) => void
  outro: (message: string) => void
  log: Record<'info' | 'success' | 'warn' | 'error', Print>
  spinner: () => Record<'start' | 'stop' | 'message', Print>
  confirm: (message: string, initialValue?: boolean) => Promise<boolean>
  /** Null when the person backed out. */
  choose: <T>(message: string, choices: Choice<T>[]) => Promise<T[] | null>
  /** Write the JSON document. Call it once, and only when `json` is true. */
  result: (data: unknown) => void
}

const NEEDS_TERMINAL = 'This needs a terminal to ask in, so nothing was changed.'

/**
 * Everything a command prints or asks.
 *
 * Commands used to write their banners straight to stdout and then print JSON
 * after them, so `--json` output never parsed. Under `--json` the banners and
 * spinners are dropped here, and warnings go to stderr.
 */
export async function createUi(options: { json?: boolean }): Promise<Ui> {
  const clapp = await import('@stacksjs/clapp')
  const json = options.json === true
  const interactive = !json && process.stdin.isTTY === true
  const toStderr = { output: process.stderr }
  const quiet: Print = () => {}

  return {
    json,
    interactive,
    intro: json ? quiet : title => clapp.intro(title),
    outro: json ? quiet : message => clapp.outro(message),
    log: json
      ? {
          info: quiet,
          success: quiet,
          warn: (message = '') => clapp.log.warn(message, toStderr),
          error: (message = '') => clapp.log.error(message, toStderr),
        }
      : {
          info: (message = '') => clapp.log.info(message),
          success: (message = '') => clapp.log.success(message),
          warn: (message = '') => clapp.log.warn(message),
          error: (message = '') => clapp.log.error(message),
        },
    spinner: json ? () => ({ start: quiet, stop: quiet, message: quiet }) : () => clapp.spinner(),
    async confirm(message, initialValue = true) {
      if (!interactive)
        throw new CliError(NEEDS_TERMINAL)
      // Compared with `true` because Ctrl+C answers with a symbol, and a
      // symbol is truthy: `if (!ok)` read a cancelled prompt as a yes.
      return await clapp.confirm({ message, initialValue }) === true
    },
    async choose(message, choices) {
      if (!interactive)
        throw new CliError(NEEDS_TERMINAL)
      const selected = await clapp.multiselect({
        message,
        options: choices.map(({ value, label, hint }) => ({ value, label, hint })),
        maxItems: 15,
        required: true,
      })
      if (!Array.isArray(selected) || selected.length === 0)
        return null
      return choices.filter(choice => selected.includes(choice.value)).map(choice => choice.item)
    },
    result: (data) => {
      process.stdout.write(`${JSON.stringify(data, null, 2)}\n`)
    },
  }
}

/** Ask before a change, unless `--yes` already answered. */
export async function confirmChange(ui: Ui, message: string, yes: boolean | undefined): Promise<boolean> {
  if (yes)
    return true
  if (!ui.interactive)
    throw new CliError('Nothing was changed. Add --yes to confirm when there is no terminal to ask in.')
  return ui.confirm(message, false)
}

/** Read an option that has to be a positive number. */
export function positiveNumber(flag: string, value: unknown): number {
  const parsed = Number(value)
  if (value === true || value === '' || !Number.isFinite(parsed) || parsed <= 0)
    throw new CliError(`${flag} needs a number above zero.`)
  return parsed
}

/** Split a comma-separated option. A bare flag (`true`) names nothing. */
export function listOption(value: unknown): string[] {
  return typeof value === 'string' ? value.split(',').map(part => part.trim()).filter(Boolean) : []
}
