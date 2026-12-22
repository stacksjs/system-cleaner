import { describe, expect, it } from 'bun:test'
import { runInNewContext } from 'node:vm'
import { closedReadingMaxAge, mayRunNow } from '../resources/lib/background-work'
import { template } from './support/screen'

describe('the closed menu bar popover', () => {
  it('reads often for a live figure, rarely for free space, and never for nothing', () => {
    const shown = closedReadingMaxAge({ stat: 'cpu', notifyOnLowDisk: false })!
    const disk = closedReadingMaxAge({ stat: 'disk', notifyOnLowDisk: true })!
    const alertOnly = closedReadingMaxAge({ stat: 'none', notifyOnLowDisk: true })!
    expect(shown).toBeLessThanOrEqual(60_000)
    expect(disk).toBeGreaterThan(shown)
    expect(alertOnly).toBeGreaterThanOrEqual(disk)
    expect(closedReadingMaxAge({ stat: 'none', notifyOnLowDisk: false })).toBeNull()
  })

  it('goes on reading when one is due, and only then', async () => {
    const source = await template('tray')
    const script = source.slice(source.indexOf('<script client>') + '<script client>'.length, source.indexOf('</script>'))
    const timers: Array<{ run: () => void, ms: number, on: boolean }> = []
    const listeners: Record<string, () => void> = {}
    const updates: boolean[] = []
    let due = false
    const state = <T>(value: T) => Object.assign(() => value, { set: (next: T) => { value = next } })
    const scope: Record<string, unknown> = {
      state,
      derived: (compute: () => unknown) => compute,
      onMount: (run: () => void) => run(),
      useEventListener: (name: string, run: () => void) => { listeners[name] = run },
      useIntervalFn: (run: () => void, ms: number) => {
        const timer = { run, ms, on: true }
        timers.push(timer)
        return { pause: () => { timer.on = false }, resume: () => { timer.on = true } }
      },
      fetch: async () => Response.json({ success: true, memory: {}, cpu: {}, disk: null }),
      trayReadingDue: () => due,
      trayUpdateTooltip() {},
      trayUpdateReading: (_reading: unknown, popoverOpen: boolean) => updates.push(popoverOpen),
    }
    // eslint-disable-next-line no-new-func
    new Function(...Object.keys(scope), new Bun.Transpiler({ loader: 'ts' }).transformSync(script))(...Object.values(scope))
    const turn = async () => {
      for (const timer of timers) if (timer.on) timer.run()
      await Bun.sleep(5)
    }
    await Bun.sleep(5)
    updates.length = 0

    await turn()
    expect(updates).toEqual([])
    due = true
    await turn()
    expect(updates).toEqual([false])

    listeners.focus()
    await Bun.sleep(5)
    expect(timers.filter(timer => timer.on).map(timer => timer.ms)).toEqual([3000])
    listeners.blur()
    expect(timers.filter(timer => timer.on).map(timer => timer.ms)).toEqual([30_000])
    expect(updates).toEqual([false, true])
  })
})

describe('background jobs', () => {
  it('stop in a hidden window but not on the menu bar page', () => {
    expect(mayRunNow({ hidden: false, pathname: '/app' })).toBe(true)
    expect(mayRunNow({ hidden: true, pathname: '/app' })).toBe(false)
    expect(mayRunNow({ hidden: true, pathname: '/app/tray' })).toBe(true)
  })

  /**
   * The window and the menu bar page, each in its own process: a write to
   * localStorage reaches the other one a moment later, not at once.
   */
  async function openPages(script: string, answers: Record<string, unknown>, pages: Array<{ pathname: string, hidden: boolean }>) {
    const built = await Bun.build({ entrypoints: [`resources/scripts/${script}.ts`], target: 'browser', format: 'iife' })
    const code = await built.outputs[0].text()
    const notices: string[] = []
    const stores = pages.map(() => new Map<string, string>([['systemcleaner-schedule-seen', 'earlier'], ['systemcleaner-update-checked-at', new Date().toISOString()]]))
    let held = false
    const locks = {
      request: async (_name: string, _options: unknown, run: (lock: unknown) => Promise<void>) => {
        if (held) return await run(null)
        held = true
        try { await run({}) }
        finally { held = false }
      },
    }
    const starts: Array<() => void> = []
    pages.forEach((page, index) => {
      let loading = true
      const document = { hidden: page.hidden, addEventListener() {}, querySelector: () => null }
      const window: Record<string, unknown> = { document, addEventListener() {} }
      runInNewContext(code, {
        window,
        document,
        location: { pathname: page.pathname },
        navigator: { locks },
        console,
        crypto,
        AbortController,
        clearTimeout,
        setInterval() {},
        setTimeout: (run: () => void, ms: number) => {
          if (loading) starts.push(run)
          else return setTimeout(run, ms)
        },
        localStorage: {
          getItem: (key: string) => stores[index].get(key) ?? null,
          setItem: (key: string, value: string) => {
            stores[index].set(key, value)
            setTimeout(() => stores.forEach(store => store.set(key, value)), 5)
          },
        },
        fetch: async (url: string, init?: { body?: string }) => {
          if (url === '/api/notify') {
            await Bun.sleep(20)
            notices.push(JSON.parse(init!.body!).title)
            return Response.json({ delivered: true })
          }
          return Response.json(answers[url] ?? {})
        },
      })
      loading = false
    })
    const tick = async () => {
      starts.forEach(run => run())
      await Bun.sleep(60)
    }
    return { notices, tick }
  }

  const window = { pathname: '/app', hidden: false }
  const closedWindow = { pathname: '/app', hidden: true }
  const tray = { pathname: '/app/tray', hidden: true }

  it.each([
    ['schedule-notice', { '/api/schedule': { success: true, lastRunAt: 'today', lastStatus: 'Freed 2 GB' } }, 'Scheduled clean finished'],
    ['auto-update', { '/api/self-update/status': { success: true, stage: 'available', latestVersion: '9.9.9' } }, 'SystemCleaner 9.9.9 is available'],
  ])('%s speaks once, with the window open or closed', async (script, answers, title) => {
    const closed = await openPages(script, answers, [closedWindow, tray])
    await closed.tick()
    expect(closed.notices).toEqual([title])

    const both = await openPages(script, answers, [window, tray])
    await both.tick()
    await both.tick()
    expect(both.notices).toEqual([title])
  })
})
