import { describe, expect, it } from 'bun:test'
import { runInNewContext } from 'node:vm'
import { rememberNotificationRoute, resolveNotificationRoute } from '../resources/lib/cleanup-notifications'

describe('native macOS notifications across the app', () => {
  it('removes all in-app toast-area overlays from app views', async () => {
    const offenders: string[] = []
    for await (const file of new Bun.Glob('resources/views/app/*.stx').scan('.')) {
      const source = await Bun.file(file).text()
      if (source.includes('toast-area'))
        offenders.push(file)
    }
    expect(offenders).toEqual([])
  })

  it('routes window.nativeNotify through native Notification Center and suppresses noisy progress messages', async () => {
    const displayed: Array<Record<string, unknown>> = []
    const haptics: string[] = []
    const browser: Record<string, unknown> = {
      craft: {
        window: {},
        notifications: {
          requestPermission: async () => true,
          show: async (notice: Record<string, unknown>) => { displayed.push(notice) },
        },
        haptics: {
          notification: async (kind: string) => { haptics.push(kind) },
          selection: async () => { haptics.push('selection') },
        },
      },
    }

    runInNewContext(await Bun.file('public/native-dialog.js').text(), {
      window: browser,
      globalThis: browser,
      crypto,
      document: { hasFocus: () => true },
      location: { pathname: '/app/processes' },
      fetch: async () => Response.json({ nativeTray: false }),
      BroadcastChannel: class {
        postMessage() {}
        close() {}
      },
    })

    const nativeNotify = browser.nativeNotify as (msg: string, opts?: Record<string, unknown>) => Promise<boolean>

    expect(await nativeNotify('Refreshing...', { type: 'info', subtitle: 'Updates' })).toBe(false)
    expect(displayed).toHaveLength(0)

    expect(await nativeNotify('Safari killed (PID 420)', { type: 'success', subtitle: 'Processes' })).toBe(true)
    expect(displayed).toHaveLength(1)
    expect(displayed[0]).toEqual(expect.objectContaining({
      title: 'SystemCleaner',
      body: 'Safari killed (PID 420)',
      subtitle: 'Processes',
      sound: 'default',
    }))
    expect(haptics).toContain('success')
  })

  it('clears completed in-app removal cards once the native notification fires', async () => {
    const notices: Array<{ title: string, body: string, subtitle?: string }> = []
    const win: Record<string, unknown> = {
      notifyCleanup: async (title: string, body: string, subtitle?: string) => {
        notices.push({ title, body, subtitle })
      },
    }
    runInNewContext(await Bun.file('public/removal-activity.js').text(), {
      window: win,
      globalThis: win,
      EventTarget,
      Event,
      Intl,
      Date,
      setInterval,
      clearInterval,
      setTimeout,
      fetch: async () => new Response(JSON.stringify({ success: true, configured: true })),
    })

    const panel = (win.removalActivityPanel as () => { entries: unknown[], init: () => void, stop: () => void })()
    const trackRemoval = win.trackRemoval as (
      options: { title: string, finished: string, target: string },
      run: () => Promise<Record<string, unknown>>,
    ) => Promise<Record<string, unknown>>

    panel.init()
    await trackRemoval({ title: 'Emptying Trash…', finished: 'Trash emptied', target: 'Trash' }, async () => ({
      success: true,
      freedBytes: 500_000_000,
    }))
    panel.stop()

    expect(notices).toHaveLength(1)
    expect(panel.entries).toEqual([])
  })

  it('stores and resolves notification click routes with bounded history', () => {
    const store = new Map<string, string>()
    const original = globalThis.localStorage
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => store.set(key, value),
      },
    })
    try {
      for (let i = 0; i < 35; i++)
        rememberNotificationRoute(`notice-${i}`, `/app/screen-${i}`)
      expect(resolveNotificationRoute('notice-0')).toBeNull()
      expect(resolveNotificationRoute('notice-34')).toBe('/app/screen-34')
    }
    finally {
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: original })
    }
  })

  it('wires native context menus, Quick Look, drag-out and double-click zoom across panels', async () => {
    const layout = await Bun.file('resources/layouts/app.stx').text()
    expect(layout).toContain('<script src="/native-interactions.js"></script>')
    expect(layout).toContain('zoomWindowFrom')

    const similar = await Bun.file('resources/components/SimilarImagesPanel.stx').text()
    expect(similar).toContain('data-native-quicklook-group')
    expect(similar).toContain('data-native-draggable')

    const largeFiles = await Bun.file('resources/components/LargeFilesPanel.stx').text()
    expect(largeFiles).toContain('data-native-quicklook')
    expect(largeFiles).toContain('data-native-protect-trigger')

    const processes = await Bun.file('resources/components/ProcessesPanel.stx').text()
    expect(processes).toContain('data-native-process')
    expect(processes).toContain('data-native-kill-trigger')
  })
})
