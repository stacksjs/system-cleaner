import { describe, expect, it } from 'bun:test'
import { screenScript, screenState } from './support/screen'

const refused = () => Response.json({ error: 'macOS refused access' }, { status: 500 })

/** A screen whose endpoints answer from `answers`, changed between calls by the test. */
async function screen(name: string, answers: Record<string, (body: any) => any>, globals: Record<string, unknown> = {}) {
  const confirms: string[] = []
  const toasts: string[] = []
  const saved: any[] = []
  const page: any = {
    nativeConfirm: async ({ message }: { message: string }) => Boolean(confirms.push(message)),
    nativeNotify: (message: string) => { toasts.push(message) },
    saveNativeCSV: async (csv: unknown) => { saved.push(csv) },
    trackRemoval: async (_entry: unknown, run: (advance: () => void) => Promise<unknown>) => await run(() => {}),
    fetch: async (url: string, init: { body: string }) => {
      const answer = answers[url]?.(JSON.parse(init.body)) ?? { success: true }
      return answer instanceof Response ? answer : Response.json(answer)
    },
    ...globals,
  }
  const state = await screenState(name, { window: page, fetch: page.fetch, trackRemoval: page.trackRemoval, streamMeasurements: async () => ({ success: true, running: ['Arc'] }), ...globals })
  return { state, page, confirms, toasts, saved }
}

const settle = () => Bun.sleep(10)

describe.each([
  { name: 'privacy', endpoint: '/api/privacy-scan', load: 'refresh', list: 'items', answer: { items: [{ id: 'a', sizeBytes: 5 }] } },
  { name: 'extensions', endpoint: '/api/extensions-list', load: 'refresh', list: 'browserExtensions', answer: { extensions: [{ id: 'a', browser: 'Chrome' }] } },
  { name: 'startup', endpoint: '/api/startup-items', load: 'loadItems', list: 'startupItems', answer: { items: [{ id: 'a', name: 'Agent' }] } },
])('$name', ({ name, endpoint, load, list, answer }) => {
  it('gives the reason a load failed, first with nothing and then over the last list', async () => {
    let up = false
    const { state } = await screen(name, { [endpoint]: () => up ? { success: true, ...answer } : refused() })
    state[load](false)
    await settle()
    expect(state).toMatchObject({ loading: false, [list]: [] })
    expect(state.scanError).toContain('macOS refused access')

    up = true
    state[load](true)
    await settle()
    expect(state.scanError).toBe('')
    expect(state[list]).toHaveLength(1)

    up = false
    state[load](true)
    await settle()
    expect(state.scanError).toMatch(/this is the last (list|result)/)
    expect(state[list]).toHaveLength(1)
  })
})

it('treats a refusal inside a 200 as a failure too', async () => {
  const { state } = await screen('privacy', { '/api/privacy-scan': () => ({ success: false, needsHome: true, error: 'Choose your home folder first' }) })
  state.refresh(false)
  await settle()
  expect(state.scanError).toContain('Choose your home folder first')
})

it('keeps browser data that could not be cleared selected', async () => {
  const items = [{ id: 'a', sizeBytes: 5e6 }, { id: 'b', sizeBytes: 1e6 }]
  const { state, confirms } = await screen('privacy', {
    '/api/privacy-scan': () => ({ success: true, items }),
    '/api/privacy-clean': () => ({ success: false, cleaned: ['a'], errors: [{ id: 'b', error: 'In use' }] }),
  })
  state.items = items
  state.selected = ['a', 'b']
  await state.clean()
  await settle()
  expect(confirms[0]).toContain('Frees about 6.0 MB.')
  expect(state.selected).toEqual(['b'])
})

describe('Extensions', () => {
  const rows = [{ id: 'a', name: 'Ads', browser: 'Chrome', sizeBytes: 2e6 }, { id: 'b', name: 'Bar', browser: 'Edge', sizeBytes: 1e6 }]

  it('takes removed rows out in place and keeps a failed one selected', async () => {
    const { state, confirms } = await screen('extensions', { '/api/remove-extensions': () => ({ success: false, removed: [{ id: 'a' }], failed: [{ id: 'b', error: 'Denied' }] }) })
    Object.assign(state, { browserExtensions: rows, selected: ['a', 'b'], browserFilter: 'Chrome' })
    await state.remove(['a', 'b'])
    await settle()
    expect(confirms[0]).toContain('Frees about 3.0 MB.')
    expect(confirms[0]).toContain('1 of these is hidden by the current filter.')
    expect(state.browserExtensions.map((e: any) => e.id)).toEqual(['b'])
    expect(state).toMatchObject({ selected: ['b'], browserFilter: 'Chrome' })
  })

  it('still knows which browsers are open when measuring fails', async () => {
    const { state } = await screen('extensions', { '/api/extensions-list': () => ({ success: true, extensions: rows }) }, { streamMeasurements: async () => { throw new Error('Timed out') } })
    state.running = ['Chrome']
    state.refresh()
    await settle()
    expect(state.running).toEqual(['Chrome'])
    expect(state.scanError).toContain('Could not measure every extension')
  })
})

describe('Startup', () => {
  const items = [
    { id: 'a', name: 'Alpha', vendor: 'Acme', scope: 'user', category: 'vendor', runAtLoad: true, program: '/bin/a', filepath: '/a.plist' },
    { id: 'b', name: 'Beta', scope: 'system', category: 'vendor', targetMissing: true, filepath: '/b.plist' },
  ]

  it('exports the rows on screen with their status', async () => {
    const { state, saved } = await screen('startup', {})
    state.startupItems = items
    await state.exportCsv()
    expect(saved[0].rows).toEqual([
      ['Alpha', 'Acme', 'User', 'Active', 'Yes', '/bin/a', '/a.plist'],
      ['Beta', '', 'System', 'Dead', 'No', '', '/b.plist'],
    ])
    state.searchQuery = 'alpha'
    await state.exportCsv()
    expect(saved[1].rows).toHaveLength(1)
  })

  it('keeps the items it could not change selected and says why', async () => {
    const { state, page, toasts, confirms } = await screen('startup', { '/api/toggle-startup': ({ label }) => label === 'Beta' ? refused() : { success: true } })
    await screenScript('startup', state, page)
    Object.assign(state, { startupItems: items, selected: ['a', 'b'], searchQuery: 'alpha' })
    await page.doToggleSelected('disable')
    expect(state).toMatchObject({ selected: ['b'], disabledItems: ['a'], batchBusy: false })
    expect(toasts[0]).toContain('macOS refused access')
    expect(confirms[0]).toContain('1 of these is hidden by the current filter.')
  })
})

describe('removing rows in place', () => {
  it('Leftover Data drops what went and keeps the filter, sort and the rest', async () => {
    let scans = 0
    const { state, page } = await screen('orphans', { '/api/clean-orphans': () => ({ success: false, succeeded: ['/a'], failed: [{ path: '/b' }] }) }, { streamScanRecords: async () => { scans++ } })
    await screenScript('orphans', state, page)
    page.__orphansLatest = [{ path: '/a', sizeBytes: 9e6 }, { path: '/b', sizeBytes: 1e6 }, { path: '/c', sizeBytes: 0, unmeasured: true }]
    Object.assign(state, { items: page.__orphansLatest, loading: false, selected: ['/a', '/b'], sortBy: 'size-asc' })
    await page.doCleanSelected()
    await settle()
    expect(state.items.map((i: any) => i.path)).toEqual(['/c', '/b'])
    expect(state).toMatchObject({ selected: ['/b'], sortBy: 'size-asc', itemCount: 2, totalFormatted: 'Over 1.0 MB' })
    expect(state.items.map((i: any) => state.sizeLabel(i))).toEqual(['Not measured', '1.0 MB'])
    expect(scans).toBe(0)
  })

  it('Developer Junk shrinks a folder that was only partly cleaned', async () => {
    let scans = 0
    const sent: any[] = []
    const { state, page } = await screen('developer', {
      '/api/clean-dir': (body) => {
        sent.push(body)
        return body.path === '/a' ? { success: true, freedBytes: 9e6 } : { success: false, freedBytes: 1e6, errors: ['In use'] }
      },
    }, { streamScanRecords: async () => { scans++ } })
    await screenScript('developer', state, page)
    page.__devArtifactsLatest = [{ path: '/a', risk: 'safe', sizeBytes: 9e6 }, { path: '/b', risk: 'safe', sizeBytes: 4e6 }]
    Object.assign(state, { artifacts: page.__devArtifactsLatest, loading: false, selected: ['/a', '/b'] })
    await page.doCleanSelected()
    await settle()
    expect(state.artifacts).toHaveLength(1)
    expect(state.sizeLabel(state.artifacts[0])).toBe('3.0 MB')
    expect(state).toMatchObject({ artifactCount: 1, totalFormatted: '3.0 MB', selected: ['/b'], cleaningBatch: false })
    expect(sent.map(body => body.source)).toEqual(['developer', 'developer'])
    expect(sent[0].run).toBe(sent[1].run)
    expect(scans).toBe(0)
  })
})
