import { afterAll, beforeEach, describe, expect, it } from 'bun:test'
import { screenState } from './support/screen'

/**
 * Large Files, Duplicates and Similar Images against the shipped scan client,
 * with the agent's answers played by the test.
 */
const realFetch = globalThis.fetch
const realWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
const page: any = { addEventListener() {}, notifyIfAway() {} }
let answer: (url: string, body: any) => unknown = () => ({ success: true, scans: [] })

Object.defineProperty(globalThis, 'window', { value: page, configurable: true, writable: true })
globalThis.fetch = (async (url: string, init: { body: string }) => {
  const body = answer(url, JSON.parse(init.body))
  return body instanceof Response ? body : Response.json(body)
}) as unknown as typeof fetch
await import('../resources/scripts/scan-updates')

afterAll(() => {
  page.scanSessions.dispose()
  globalThis.fetch = realFetch
  if (realWindow) Object.defineProperty(globalThis, 'window', realWindow)
  else delete (globalThis as any).window
})

let serial = 0
const session = (kind: string, status: string, result?: unknown, more = {}) => ({
  id: `scan-${++serial}`, kind, status, parameters: { path: '', minSizeMB: 100 }, createdAt: 1, startedAt: 1, finishedAt: 2, progress: { scanned: 1, path: '', measuredBytes: 0 }, result, ...more,
})

async function open(name: string) {
  const { attachScanPage, startScanPage, cancelScanPage, scanSessions } = page
  const state = await screenState(name, { window: { scanSessions }, attachScanPage, startScanPage, cancelScanPage })
  state.$el = { isConnected: true }
  state.init()
  // Opening a screen asks for the current scans; a refresh made now would join that one.
  await scanSessions.refresh()
  const show = async (scan: ReturnType<typeof session>) => {
    // Like the agent, leave out a result the client says it already holds.
    answer = (_url, body) => ({ success: true, scans: [body.knownResults?.[scan.kind] === scan.id ? { ...scan, result: undefined, resultOmitted: true } : scan] })
    await scanSessions.refresh()
  }
  return { state, show }
}

beforeEach(() => { answer = () => ({ success: true, scans: [] }) })

const rows = {
  'large-files': { list: 'files', result: { success: true, files: [{ path: '/a', name: 'a', sizeBytes: 5 }] } },
  duplicates: { list: 'groups', result: { success: true, groups: [{ sizeBytes: 5, files: [{ path: '/a', keep: true }, { path: '/b' }] }] } },
  similar: { list: 'groups', result: { success: true, groups: [{ keeperPath: '/a', files: [{ path: '/a' }, { path: '/b' }] }] } },
}

describe.each(Object.entries(rows).map(([name, rest]) => ({ name, ...rest })))('$name', ({ name, list, result }) => {
  it('keeps the last results over a failed or cancelled scan, and says what happened', async () => {
    const { state, show } = await open(name)
    await show(session(name, 'failed', { success: false, error: 'The scan took too long' }))
    expect(state.scanned).toBe(false)
    expect(state.scanError).toContain('The scan took too long')

    await show(session(name, 'completed', result))
    expect(state).toMatchObject({ scanned: true, scanError: '', scanNotice: '' })

    await show(session(name, 'failed', { success: false, error: 'The scan took too long' }))
    expect(state[list]).toHaveLength(1)
    expect(state.scanError).toContain('these are the last results')

    await show(session(name, 'cancelled', { success: true, [list]: [] }))
    expect(state[list]).toHaveLength(1)
    expect(state).toMatchObject({ scanError: '', scanNotice: 'Scan cancelled, so these are the results from before.' })

    await show(session(name, 'completed', { success: true, [list]: [] }))
    expect(state[list]).toEqual([])
    expect(state).toMatchObject({ scanned: true, scanNotice: '' })
  })
})

it('reports a scan the agent lost in a restart instead of waiting for ever', async () => {
  const { state, show } = await open('large-files')
  await show(session('large-files', 'running'))
  expect(state.scanning).toBe(true)
  answer = () => ({ success: true, scans: [] })
  await page.scanSessions.refresh()
  expect(state.scanning).toBe(false)
  expect(state.scanError).toContain('restarted')
})

it('gives the reason a scan was refused', async () => {
  const { state } = await open('large-files')
  answer = url => url === '/api/large-files' ? Response.json({ error: 'That folder is off limits' }, { status: 403 }) : { success: true, scans: [] }
  state.scan()
  await Bun.sleep(10)
  expect(state.scanning).toBe(false)
  expect(state.scanError).toContain('That folder is off limits')
})

it('remembers a protected file when Large Files is opened again', async () => {
  const first = await open('large-files')
  await first.show(session('large-files', 'completed', { success: true, files: [{ path: '/keep', name: 'keep', sizeBytes: 5 }] }))
  first.state.toggleProtect(first.state.files[0])
  await Bun.sleep(5)
  expect(first.state.files[0].protected).toBe(true)
  const again = await open('large-files')
  expect(again.state.files[0].protected).toBe(true)
})

describe('what deleting duplicates gives back', () => {
  const copy = (path: string, freeableBytes: number, keep = false) => ({ path, keep, sizeBytes: 100e6, freeableBytes, modifiedAt: keep ? '2020-01-01' : '2024-01-01' })
  const result = {
    success: true, wastedBytes: 30e6, wastedFormatted: '30.0 MB', wastedIsUpperBound: true,
    groups: [{ sizeBytes: 100e6, wastedBytes: 30e6, wastedFormatted: '30.0 MB', wastedIsUpperBound: true, files: [copy('/a', 90e6, true), copy('/b', 10e6), copy('/c', 20e6)] }],
  }

  it('counts freeable bytes, and says "up to" where clones make it a ceiling', async () => {
    const { state, show } = await open('duplicates')
    await show(session('duplicates', 'completed', result))
    expect(state.totalWaste()).toBe('up to 30.0 MB')
    state.selected = ['/b']
    expect(state.selectedBytes()).toBe(10e6)
    page.scanSessions.pruneDeleted(['/b'])
    expect(state.totalWaste()).toBe('up to 20.0 MB')
    expect(state.wasteLabel(state.groups[0])).toBe('up to 20.0 MB')
  })

  it('recounts the extras when another copy becomes the keeper', async () => {
    const { state, show } = await open('duplicates')
    await show(session('duplicates', 'completed', result))
    state.keeperRule = 'newest'
    state.applyKeeperRule()
    expect(state.groups[0].files.find((f: any) => f.keep).path).toBe('/b')
    expect(state.totalWaste()).toBe('up to 110.0 MB')
  })
})
