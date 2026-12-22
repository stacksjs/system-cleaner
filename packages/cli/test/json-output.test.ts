import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import * as path from 'node:path'
import { createCLI } from '../src/index'
import { makeHome, runCli, write } from './_cli'

/** `--json` means stdout is one document, whether the command worked or not. */

let home: string
let cleanup: () => void

beforeAll(() => {
  ({ home, cleanup } = makeHome())
  write(path.join(home, 'Movies/a.bin'), Buffer.alloc(300_000, 1))
})
afterAll(() => cleanup())

/** How each command is run here. A command missing from this list fails below. */
const RUNS: Record<string, { args: string[], key: string }> = {
  'scan': { args: ['scan'], key: 'health' },
  'check': { args: ['check'], key: 'checks' },
  'monitor': { args: ['monitor'], key: 'cpu' },
  'disk': { args: ['disk', 'Movies'], key: 'totalSize' },
  'purge': { args: ['purge'], key: 'artifacts' },
  'installer': { args: ['installer'], key: 'files' },
  'duplicates': { args: ['duplicates', 'Movies'], key: 'groups' },
  'large-files': { args: ['large-files', 'Movies'], key: 'files' },
  'leftovers': { args: ['leftovers'], key: 'items' },
  'privacy': { args: ['privacy'], key: 'items' },
  'startup': { args: ['startup'], key: 'items' },
  'snapshots': { args: ['snapshots'], key: 'snapshots' },
}

describe('--json', () => {
  it('covers every command that offers it', () => {
    const offering = createCLI().commands.filter(command => command.hasOption('json')).map(command => command.name)
    expect(offering.sort()).toEqual(Object.keys(RUNS).sort())
  })

  for (const [name, { args, key }] of Object.entries(RUNS)) {
    it(`${name} prints one document and nothing else`, async () => {
      const { stdout, code } = await runCli(home, [...args, '--json'])
      const document = JSON.parse(stdout)
      // A platform without the feature still answers in JSON, with an error.
      expect(Object.keys(document)).toContain(code === 0 ? key : 'error')
      if (process.platform === 'darwin')
        expect(code).toBe(0)
    }, 120_000)
  }

  it('lists artifacts as JSON when there are none', async () => {
    const { stdout } = await runCli(home, ['disk', 'Movies', '--artifacts', '--json'])
    expect(JSON.parse(stdout)).toEqual({ artifacts: [], totalSize: 0 })
  })

  for (const [what, args] of [
    ['a missing folder', ['disk', 'nowhere', '--json']],
    ['an unknown option', ['disk', '--nope', '--json']],
    ['an unknown command', ['nope', '--json']],
    ['no command', ['--json']],
    ['a bad number', ['large-files', 'Movies', '--min-size', 'big', '--json']],
  ] as const) {
    it(`reports ${what} as JSON with a non-zero exit code`, async () => {
      const { stdout, stderr, code } = await runCli(home, [...args])
      expect(JSON.parse(stdout).error).toBeString()
      expect(stderr.trim()).not.toBe('')
      expect(code).not.toBe(0)
    })
  }
})
