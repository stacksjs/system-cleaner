import type { MaintenanceTask } from '@system-cleaner/clean'
import { describe, expect, it } from 'bun:test'
import { withSpotlightConsent } from '../src/commands/optimize'
import { makeHome, runCli } from './_cli'

const task = (id: string): MaintenanceTask => ({ id, name: id, description: '', effect: '', command: 'true', requiresSudo: false, elevationLabel: 'Terminal', category: 'caches', icon: '' })
const tasks = [task('finder'), task('spotlight')]
const ids = (list: MaintenanceTask[]): string[] => list.map(entry => entry.id)

describe('optimize: the Spotlight index', () => {
  it('is left alone when there is nobody to ask', async () => {
    expect(ids(await withSpotlightConsent(tasks, {}))).toEqual(['finder'])
  })

  it('is erased only after a yes of its own', async () => {
    expect(ids(await withSpotlightConsent(tasks, { ask: async () => false }))).toEqual(['finder'])
    expect(ids(await withSpotlightConsent(tasks, { ask: async () => true }))).toEqual(['finder', 'spotlight'])
  })

  it('takes the flag as that yes, without asking', async () => {
    const ask = async (): Promise<boolean> => { throw new Error('asked') }
    expect(ids(await withSpotlightConsent(tasks, { flagged: true, ask }))).toEqual(['finder', 'spotlight'])
  })

  it('does not ask when the task is not selected', async () => {
    const ask = async (): Promise<boolean> => { throw new Error('asked') }
    expect(ids(await withSpotlightConsent([task('finder')], { ask }))).toEqual(['finder'])
  })

  it.if(process.platform === 'darwin')('says so in a dry run of --all', async () => {
    const { home, cleanup } = makeHome()
    try {
      const { stdout, code } = await runCli(home, ['optimize', '--all', '--dry-run'])
      expect(code).toBe(0)
      expect(stdout).toContain('mdutil -E -a (asks first)')
    }
    finally { cleanup() }
  })
})
