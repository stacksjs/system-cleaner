import { describe, expect, it } from 'bun:test'
import { runInNewContext } from 'node:vm'
import { rememberNotificationRoute, resolveNotificationRoute } from '../resources/lib/cleanup-notifications'
import { shouldAlertLowDisk } from '../resources/lib/interruptions'
import { describeDropTarget, formatPowerNotice } from '../resources/lib/native-bridge'
import { formatMenuBarStat, PREFS_KEY } from '../resources/lib/preferences'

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

  it('formats live menu bar stat readouts cleanly', () => {
    const sample = {
      disk: { freeBytes: 42_500_000_000 },
      cpu: { percent: 17.4 },
      memory: { usedPercent: 54 },
    }
    expect(formatMenuBarStat('none', sample)).toBe('')
    expect(formatMenuBarStat('disk', sample)).toBe(' 43 GB')
    expect(formatMenuBarStat('disk', { disk: { freeBytes: 1_250_000_000_000 } })).toBe(' 1.3 TB')
    expect(formatMenuBarStat('cpu', sample)).toBe(' 17%')
    expect(formatMenuBarStat('memory', sample)).toBe(' RAM 54%')
    expect(formatMenuBarStat('disk', null)).toBe('')
  })

  it('throttles low-disk alerts and triggers only below free-space or percent thresholds', () => {
    const now = 1_700_000_000_000
    expect(shouldAlertLowDisk({ enabled: false, freeBytes: 2e9, usedPercent: 98, lastAlertAt: null, now })).toBe(false)
    expect(shouldAlertLowDisk({ enabled: true, freeBytes: 80e9, usedPercent: 60, lastAlertAt: null, now })).toBe(false)
    expect(shouldAlertLowDisk({ enabled: true, freeBytes: 10e9, usedPercent: 80, lastAlertAt: null, now })).toBe(true)
    expect(shouldAlertLowDisk({ enabled: true, freeBytes: 40e9, usedPercent: 94, lastAlertAt: null, now })).toBe(true)
    expect(shouldAlertLowDisk({ enabled: true, freeBytes: 10e9, usedPercent: 95, lastAlertAt: now - 3_600_000, now })).toBe(false)
    expect(shouldAlertLowDisk({ enabled: true, freeBytes: 10e9, usedPercent: 95, lastAlertAt: now - 25 * 3_600_000, now })).toBe(true)
  })

  it('formats macOS thermal pressure and Low Power Mode notices', () => {
    expect(formatPowerNotice({ thermalState: 'nominal', lowPowerMode: false })).toBe('')
    expect(formatPowerNotice({ thermalState: 'fair', lowPowerMode: false })).toBe('')
    expect(formatPowerNotice({ thermalState: 'nominal', lowPowerMode: true })).toBe('Low Power Mode')
    expect(formatPowerNotice({ thermalState: 'serious', lowPowerMode: false })).toBe('Thermal Pressure: High')
    expect(formatPowerNotice({ thermalState: 'critical', lowPowerMode: true })).toBe('Low Power Mode · Thermal Pressure: Critical')
  })

  it('describes context-aware Finder drop targets for each screen', () => {
    expect(describeDropTarget('/app/disk').title).toContain('Disk Usage')
    expect(describeDropTarget('/app/large-files').title).toContain('Large Files')
    expect(describeDropTarget('/app/duplicates').title).toContain('Duplicates')
    expect(describeDropTarget('/app/similar').title).toContain('Similar Photos')
    expect(describeDropTarget('/app/maintenance').title).toContain('Secure Erase')
    expect(describeDropTarget('/app/applications').title).toContain('.app')
    expect(describeDropTarget('/app').title).toContain('Drop a folder or app')
  })

  it('gates irreversible nativeConfirm with Touch ID when enabled in preferences', async () => {
    const prompts: string[] = []
    let biometricApproved = false
    const store = new Map<string, string>([
      [PREFS_KEY, JSON.stringify({ requireTouchId: true })],
    ])
    const browser: Record<string, unknown> = {
      craft: {
        window: {},
        dialog: {
          showMessageBox: async () => ({ response: 0 }),
        },
        biometric: {
          isAvailable: async () => true,
          evaluate: async (reason: string) => {
            prompts.push(reason)
            return { success: biometricApproved }
          },
        },
      },
    }

    runInNewContext(await Bun.file('public/native-dialog.js').text(), {
      window: browser,
      globalThis: browser,
      crypto,
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => store.set(key, value),
      },
      document: { hasFocus: () => true },
      location: { pathname: '/app/cleanup' },
      fetch: async () => Response.json({ nativeTray: false }),
      BroadcastChannel: class {
        postMessage() {}
        close() {}
      },
    })

    const nativeConfirm = browser.nativeConfirm as (opts: Record<string, unknown>) => Promise<boolean>

    expect(await nativeConfirm({
      title: 'Empty Trash?',
      confirmLabel: 'Empty Trash',
      destructive: true,
      recoverable: false,
    })).toBe(false)
    expect(prompts).toHaveLength(1)

    biometricApproved = true
    expect(await nativeConfirm({
      title: 'Empty Trash?',
      confirmLabel: 'Empty Trash',
      destructive: true,
      recoverable: false,
    })).toBe(true)
    expect(prompts).toHaveLength(2)

    // Recoverable Trash moves do not prompt Touch ID even when enabled.
    expect(await nativeConfirm({
      title: 'Move to Trash?',
      confirmLabel: 'Move to Trash',
      destructive: true,
      recoverable: true,
    })).toBe(true)
    expect(prompts).toHaveLength(2)
  })

  it('wires Wave 2 native shortcuts, drag-over overlay, monitor specs, Quick Look, and PDF export', async () => {
    const layout = await Bun.file('resources/layouts/app.stx').text()
    expect(layout).toContain('data-native-drop-overlay')

    const cleanup = await Bun.file('resources/components/CleanupPanel.stx').text()
    expect(cleanup).toContain('data-native-select-all')
    expect(cleanup).toContain('data-native-delete-action')
    expect(cleanup).toContain('data-native-empty-trash')

    const disk = await Bun.file('resources/components/DiskPanel.stx').text()
    expect(disk).toContain('diskQuickLook(hovered.fullPath)')

    const monitor = await Bun.file('resources/views/app/monitor.stx').text()
    expect(monitor).toContain('powerNotice')
    expect(monitor).toContain('copySystemSpecs()')

    const activity = await Bun.file('resources/views/app/activity.stx').text()
    expect(activity).toContain('exportReport()')
    expect(activity).toContain('exportPdf()')
  })
})
