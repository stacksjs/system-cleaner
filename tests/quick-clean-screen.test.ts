import { describe, expect, it } from 'bun:test'
import { Window } from 'very-happy-dom'
import { screenScript, screenState } from './support/screen'

const target = (id: string, extra = {}) => ({ id, name: id, path: `/home/${id}`, category: 'cache', risk: 'safe', ...extra })

/** Quick Clean over `targets`, with `answers` deciding what each endpoint says. */
async function screen(targets: any[], answers: Record<string, (body: any) => unknown> = {}, measure: () => Promise<any> = async () => ({ success: true, sizes: {} })) {
  const win = new Window({ url: 'http://localhost/app/cleanup' }) as any
  win.document.body.innerHTML = `<div data-cleanup-page><b id="total-cleanable" class="is-scanning">Scanning</b><i id="cleanup-sort-label"></i><table><tbody id="cleanup-tbody">${
    targets.map(t => `<tr data-clean-path="${t.path}" data-clean-category="${t.category}" data-clean-search="${t.name}"><td class="clean-size is-pending">-</td></tr>`).join('')}</tbody></table></div>`

  const requests: Array<{ url: string, body: any }> = []
  const confirms: string[] = []
  const results: any[] = []
  const saved: any[] = []
  const page: any = {
    document: win.document,
    element: win.document.querySelector('[data-cleanup-page]'),
    streamMeasurements: () => measure(),
    nativeConfirm: async ({ message }: { message: string }) => Boolean(confirms.push(message)),
    saveNativeCSV: async (csv: unknown) => { saved.push(csv) },
    trackRemoval: async (_entry: unknown, run: (advance: () => void) => Promise<unknown>) => {
      const result = await run(() => {})
      results.push(result)
      return result
    },
    fetch: async (url: string, init: { body: string }) => {
      const body = JSON.parse(init.body)
      requests.push({ url, body })
      const answer = answers[url]?.(body) ?? (url === '/api/cleanup-targets' ? { success: true, targets } : { success: true })
      return answer instanceof Response ? answer : Response.json(answer)
    },
  }
  const call = (name: string) => (...args: unknown[]) => page[name](...args)
  const state = await screenState('cleanup', { window: page, fetch: page.fetch, scanCleanupSizes: call('scanCleanupSizes'), showCleanupTotal: call('showCleanupTotal'), applyCleanupFilter() {} })
  await screenScript('cleanup', state, page)
  const text = (selector: string) => win.document.querySelector(selector).textContent
  const order = () => [...win.document.querySelectorAll('[data-clean-path]')].map((row: any) => row.getAttribute('data-clean-path'))
  const size = (id: string) => text(`[data-clean-path="/home/${id}"] .clean-size`)
  const scan = async () => { page.scanCleanupSizes(true); await Bun.sleep(5) }
  const clean = async () => { await page.doCleanSelected(); await Bun.sleep(5) }
  return { state, page, requests, confirms, results, saved, text, order, size, scan, clean }
}

describe('loading', () => {
  it('says the list could not be loaded, and why, and keeps the one it had', async () => {
    let up = true
    const { state } = await screen([target('a')], { '/api/cleanup-targets': () => up ? undefined : Response.json({ error: 'The disk is not ready' }, { status: 500 }) })
    await state.refreshTargets(false, true)
    expect(state.scanError).toBe('')
    up = false
    await state.refreshTargets(true, true)
    expect(state.scanError).toContain('The disk is not ready')
    expect(state.targetsLoading).toBe(false)
    expect(state.cleanCategories).toHaveLength(1)
  })

  it('keeps the sizes it knew when measuring fails, and stops saying it is scanning', async () => {
    let fail = false
    const { state, scan, size, text } = await screen([target('a'), target('b')], {}, async () => {
      if (fail) throw new Error('The agent went away')
      return { success: true, stale: true, sizes: { '/home/a': 5e6, '/home/b': 0 } }
    })
    await scan()
    fail = true
    await scan()
    expect(state.scanError).toContain('The agent went away')
    expect(size('a')).toBe('5.0 MB')
    expect(size('b')).toBe('-')
    expect(text('#total-cleanable')).not.toBe('Scanning')
  })
})

it('puts folders too slow to size first and never calls them small', async () => {
  const { scan, size, order, text } = await screen([target('big'), target('slow'), target('slower'), target('tiny')], {}, async () => ({
    success: true,
    sizes: { '/home/big': 9e9, '/home/slow': 0, '/home/slower': 2e6, '/home/tiny': 0 },
    unmeasured: ['/home/slow', '/home/slower'],
  }))
  await scan()
  expect(order()).toEqual(['/home/slower', '/home/slow', '/home/big', '/home/tiny'])
  expect(['slow', 'slower', 'tiny'].map(size)).toEqual(['Not measured', 'Over 2.0 MB', '< 1 MB'])
  expect(text('#total-cleanable')).toBe('Over 9.0 GB')
})

describe('cleaning a selection', () => {
  it('cleans the outermost folders under one run and keeps the ones that failed selected', async () => {
    const targets = [target('a'), target('inside', { path: '/home/a/inside' }), target('b')]
    const { state, requests, results, clean } = await screen(targets, {
      '/api/clean-dir': ({ path }) => path === '/home/b' ? Response.json({ error: 'This path is protected' }, { status: 403 }) : { success: true, freedBytes: 7 },
    })
    state.cleanCategories = targets
    state.selected = ['a', 'inside', 'b']
    await clean()
    const cleaned = requests.filter(r => r.url === '/api/clean-dir').map(r => r.body)
    expect(cleaned.map(body => body.path)).toEqual(['/home/a', '/home/b'])
    expect(cleaned[0].run).toMatch(/^[\w-]{8,64}$/)
    expect(cleaned[1].run).toBe(cleaned[0].run)
    expect(state.selected).toEqual(['b'])
    expect(state.cleaning).toEqual({})
    expect(results[0]).toMatchObject({ succeeded: ['a', 'inside'], freedBytes: 7, failed: [{ path: '/home/b', error: 'This path is protected' }] })
  })

  it('does not pass off a total as exact when one folder was not measured', async () => {
    const { state, results, clean } = await screen([target('a'), target('b')], {
      '/api/clean-dir': ({ path }) => path === '/home/a' ? { success: true, freedBytes: 0, measured: false } : { success: true, freedBytes: 7, measured: true },
    })
    state.cleanCategories = [target('a'), target('b')]
    state.selected = ['a', 'b']
    await clean()
    expect(results[0]).toMatchObject({ measured: false, succeeded: ['a', 'b'], failed: [] })
  })

  it('confirms with the size, and with what the filter hides', async () => {
    const { state, confirms, scan, clean } = await screen([target('a'), target('b')], {}, async () => ({ success: true, sizes: { '/home/a': 2e9, '/home/b': 1e9 } }))
    state.cleanCategories = [target('a'), target('b')]
    await scan()
    state.selected = ['a', 'b']
    state.searchQuery = '/home/a'
    await clean()
    expect(confirms[0]).toContain('Frees about 3.0 GB.')
    expect(confirms[0]).toContain('1 of these is hidden by the current filter.')
  })
})

it('leaves the Trash out of Select All Safe', async () => {
  const { state } = await screen([])
  state.cleanCategories = [target('a'), target('trash', { risk: 'caution' })]
  state.toggleAllSafe()
  expect(state.selected).toEqual(['a'])
})

it('exports the rows on screen, with an unknown size left blank', async () => {
  const { state, saved, scan } = await screen([target('a'), target('b'), target('c')], {}, async () => ({ success: true, sizes: { '/home/a': 1e6, '/home/b': 2e6 } }))
  state.cleanCategories = [target('a'), target('b'), target('c'), target('log', { category: 'logs' })]
  await scan()
  state.filter = 'cache'
  await state.exportCsv()
  expect(saved[0].rows.map((row: any[]) => [row[0], row[3], row[4]])).toEqual([['b', '2.0 MB', 2e6], ['a', '1.0 MB', 1e6], ['c', '', '']])
})
