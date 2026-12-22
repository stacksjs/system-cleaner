import { describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as vm from 'node:vm'
import { screenState } from './support/screen'

const UP_TO_DATE = { success: true, sources: { system: 'ok', brew: 'ok', pantry: 'ok', apps: 'ok' }, desktopApps: [{ name: 'Zed' }] }

function updates(answer: (body: { tier: string }) => Response | Promise<Response>, packageJobs: unknown = undefined) {
  const saved = new Map<string, string>()
  const said: string[] = []
  const host: Record<string, any> = { packageJobs, nativeNotify: (message: string) => said.push(message), nativeConfirm: async () => true }
  vm.runInNewContext(fs.readFileSync('public/updates-xdata.js', 'utf8'), {
    window: host,
    document: { querySelectorAll: () => [], addEventListener() {} },
    localStorage: { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value) },
    fetch: async (_url: string, init: { body: string }) => answer(JSON.parse(init.body)),
  })
  return { state: host.updatesXData(), saved, said }
}

describe('the Updates screen', () => {
  it('claims everything is up to date only after both passes answered', async () => {
    let finish!: () => void
    const full = new Promise<void>((resolve) => { finish = resolve })
    const { state } = updates(async ({ tier }) => {
      if (tier === 'full') await full
      return Response.json({ ...UP_TO_DATE, sources: { ...UP_TO_DATE.sources, apps: tier === 'full' ? 'ok' : 'unchecked' } })
    })
    const loading = state.loadUpdates(false, true)
    await Bun.sleep(10)
    expect(state.loading).toBe(false)
    expect(state.allClear()).toBe(false)
    finish()
    await loading
    expect(state.allClear()).toBe(true)
  })

  it('shows a failed check, and does not remember it', async () => {
    const { state, saved } = updates(() => Response.json({ success: false, error: 'database is locked' }, { status: 500 }))
    await state.loadUpdates(false, true)
    expect(state.problem()).toContain('database is locked')
    expect(state.allClear()).toBe(false)
    expect(state.loading).toBe(false)
    expect(saved.size).toBe(0)
  })

  it('names a source that failed and shows a dash for one that was not counted', async () => {
    const { state, saved } = updates(() => Response.json({ ...UP_TO_DATE, sources: { system: 'ok', brew: 'failed', pantry: 'missing', apps: 'ok' } }))
    await state.loadUpdates(false, true)
    expect(state.problem()).toBe('Could not check Homebrew.')
    expect(state.sourceCount('brew', 0)).toBe('–')
    expect(state.sourceLine('pantry', 0)).toBe('Not installed')
    expect(state.sourceLine('system', 0)).toBe('Up to date')
    expect(state.allClear()).toBe(false)
    expect(saved.size).toBe(0)
  })

  it('keeps the apps on screen while the quick pass answers', async () => {
    const { state } = updates(({ tier }) => tier === 'full' ? new Promise<Response>(() => {}) : Response.json({ ...UP_TO_DATE, sources: { ...UP_TO_DATE.sources, apps: 'unchecked' }, desktopApps: [] }))
    state.applyData(UP_TO_DATE)
    void state.loadUpdates(false, true)
    await Bun.sleep(10)
    expect(state.desktopApps).toHaveLength(1)
  })

  it('shows the last answer at once, and does not call it current until checked', async () => {
    const { state, saved } = updates(() => new Promise<Response>(() => {}))
    saved.set('sc-updates-v3-quick', JSON.stringify({ at: Date.now() - 50 * 60_000, data: { ...UP_TO_DATE, brewFormulae: [{ name: 'jq' }] } }))
    void state.loadUpdates(false, false)
    expect(state.loading).toBe(false)
    expect(state.checkingRemote).toBe(true)
    expect(state.totalOutdated()).toBe(1)
    expect(state.allClear()).toBe(false)
  })

  it('keeps the slower full answer when the quick one arrives after it', async () => {
    const { state } = updates(async ({ tier }) => {
      if (tier === 'full') return Response.json(UP_TO_DATE)
      await Bun.sleep(20)
      return Response.json({ ...UP_TO_DATE, sources: { ...UP_TO_DATE.sources, apps: 'unchecked', pantry: 'unchecked' }, desktopApps: [] })
    })
    await state.loadUpdates(false, true)
    expect(state.sources).toEqual(UP_TO_DATE.sources)
    expect(state.desktopApps).toHaveLength(1)
  })

  it('does not bring an updated row back while it checks again', async () => {
    const { state } = updates(() => new Promise<Response>(() => {}))
    state.applyData({ ...UP_TO_DATE, brewFormulae: [{ name: 'jq' }, { name: 'fd' }] })
    state.updated = { jq: true }
    state.refresh(false)
    expect(state.remainingBrewFormulae().map((f: { name: string }) => f.name)).toEqual(['fd'])
  })

  it('counts an app listed by Homebrew too once, and drops both rows when it updates', async () => {
    const { state, said } = updates(() => Response.json(UP_TO_DATE), { run: async () => ({ state: 'completed', version: '2.0' }) })
    state.brewCasks = [{ name: 'firefox' }]
    state.desktopOutdated = [{ name: 'Firefox', caskToken: 'firefox' }, { name: 'Pages', caskToken: null }]
    expect(state.totalOutdated()).toBe(2)
    await state.doAppUpdate('Firefox', 'firefox')
    expect(state.totalOutdated()).toBe(1)
    expect(state.remainingBrewCasks()).toHaveLength(0)
    expect(said).toEqual(['Firefox updated to 2.0'])
  })

  it('shows an update that was already running when the screen opens', async () => {
    let finish!: (job: unknown) => void
    const { state } = updates(() => Response.json(UP_TO_DATE), {
      active: async () => [{ id: '1', key: 'cask:firefox', state: 'running', line: '' }],
      follow: (job: unknown, progress: (job: unknown) => void) => {
        progress({ ...job as object, line: '#### 40%' })
        return new Promise((resolve) => { finish = resolve })
      },
    })
    await state.resumeJobs()
    expect(state.isUpdating('cask:firefox')).toBe(true)
    expect(state.jobLine('cask:firefox')).toBe('#### 40%')
    finish({ state: 'cancelled' })
    await Bun.sleep(5)
    expect(state.isUpdating('cask:firefox')).toBe(false)
    expect(state.isUpdated('cask:firefox')).toBe(false)
  })
})

describe('Applications', () => {
  const page = (response: () => Response) => screenState('applications', { window: { nativeNotify() {} }, fetch: async () => response() })

  it('says why an update check failed', async () => {
    const state = await page(() => Response.json({ success: false, error: 'busy' }, { status: 409 }))
    await state.loadUpdates()
    expect(state.updatesError).toContain('busy')
    expect(state.updatesLoading).toBe(false)
    const without = await page(() => Response.json({ ...UP_TO_DATE, sources: { apps: 'missing' } }))
    await without.loadUpdates()
    expect(without.updatesError).toContain('Homebrew')
    expect(without.updatesChecked).toBe(false)
  })

  it('says why a scan for leftovers failed instead of doing nothing', async () => {
    const state = await page(() => Response.json({ success: false, error: 'Grant access to your home folder' }, { status: 403 }))
    await state.loadOrphans(true)
    expect(state.orphansError).toContain('Grant access')
    expect(state.orphansScanned).toBe(false)
  })
})
