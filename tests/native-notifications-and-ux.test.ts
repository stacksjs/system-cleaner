import { describe, expect, it } from 'bun:test'
import { runInNewContext } from 'node:vm'
import f7 from '@iconify-json/f7/icons.json'
import { hasFullDiskAccess } from '../app/Support/Runtime/full-disk-access'
import { rememberNotificationRoute, resolveNotificationRoute } from '../resources/lib/cleanup-notifications'
import { shouldAlertLowDisk } from '../resources/lib/interruptions'
import { createSwipeNavigator, describeDropTarget, formatCsv, formatNotificationPermissionStatus, formatPowerNotice } from '../resources/lib/native-bridge'
import { filterPaletteItems, PALETTE_ITEMS, SHORTCUT_GROUPS } from '../resources/lib/native-palette'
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
      clearTimeout,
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

  it('asks for the password when Touch ID is out of reach, rather than skipping the check', async () => {
    const source = await Bun.file('resources/scripts/native-dialog.ts').text()
    const gate = source.slice(source.indexOf('async function verifyBiometricIfRequired'), source.indexOf('async function nativeConfirm'))
    expect(gate).toContain('allowPasscodeFallback: true')
    expect(gate).not.toContain('isAvailable')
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

  it('ranks Spotlight Command Palette screens and native actions by fuzzy query', () => {
    expect(PALETTE_ITEMS.length).toBeGreaterThan(20)
    expect(SHORTCUT_GROUPS.length).toBeGreaterThanOrEqual(4)

    expect(filterPaletteItems('quick clean')[0]?.href).toBe('/app/cleanup')
    expect(filterPaletteItems('claude')[0]?.href).toBe('/app/ai-sessions')
    expect(filterPaletteItems('cursor')[0]?.href).toBe('/app/ai-sessions')
    expect(filterPaletteItems('pdf')[0]?.action).toBe('export-pdf')
    expect(filterPaletteItems('clipboard')[0]?.action).toBe('clear-clipboard')
    expect(filterPaletteItems('relaunch')[0]?.action).toBe('relaunch')
    expect(filterPaletteItems('zzzz-no-match')).toEqual([])
  })

  it('accumulates horizontal trackpad swipes into single back/forward navigations', () => {
    const fired: string[] = []
    let clock = 1000
    const nav = createSwipeNavigator(dir => fired.push(dir), { threshold: 100, cooldownMs: 400, now: () => clock })

    // Vertical and momentum events are ignored.
    expect(nav({ axis: 'vertical', phase: 'changed', deltaX: 200 })).toBeNull()
    expect(nav({ axis: 'horizontal', phase: 'changed', deltaX: 200, momentum: true })).toBeNull()

    // Rightward two-finger swipe triggers back once per gesture.
    nav({ axis: 'horizontal', phase: 'began', deltaX: 0 })
    expect(nav({ axis: 'horizontal', phase: 'changed', deltaX: 60 })).toBeNull()
    expect(nav({ axis: 'horizontal', phase: 'changed', deltaX: 55 })).toBe('back')
    expect(nav({ axis: 'horizontal', phase: 'changed', deltaX: 120 })).toBeNull()
    nav({ axis: 'horizontal', phase: 'ended', deltaX: 0 })

    // Cooldown suppresses immediate rebound; after cooldown, leftward swipe triggers forward.
    clock += 100
    nav({ axis: 'horizontal', phase: 'began', deltaX: 0 })
    expect(nav({ axis: 'horizontal', phase: 'changed', deltaX: -140 })).toBeNull()
    clock += 500
    nav({ axis: 'horizontal', phase: 'began', deltaX: 0 })
    expect(nav({ axis: 'horizontal', phase: 'changed', deltaX: -120 })).toBe('forward')

    expect(fired).toEqual(['back', 'forward'])
  })

  it('formats RFC-4180 CSV and macOS Notification Center permission statuses cleanly', () => {
    const csv = formatCsv(
      ['Name', 'Path'],
      [['Movie, "Cut".mov', '/Users/chris/Movies/Movie.mov'], ['Plain.zip', '/tmp/a\nb']],
    )
    expect(csv).toBe('Name,Path\n"Movie, ""Cut"".mov",/Users/chris/Movies/Movie.mov\nPlain.zip,"/tmp/a\nb"')

    expect(formatNotificationPermissionStatus('authorized')).toBe('Allowed')
    expect(formatNotificationPermissionStatus('granted')).toBe('Allowed')
    expect(formatNotificationPermissionStatus('denied')).toBe('Blocked in System Settings')
    expect(formatNotificationPermissionStatus('provisional')).toBe('Deliver Quietly')
    expect(formatNotificationPermissionStatus('notDetermined')).toBe('Not requested yet')
    expect(formatNotificationPermissionStatus('unknown')).toBe('Managed by macOS')
  })

  it('wires Wave 3 palette, shortcuts sheet, clipboard clear, CSV export, relaunch, and context menus', async () => {
    const layout = await Bun.file('resources/layouts/app.stx').text()
    expect(layout).toContain('data-native-palette-input')
    expect(layout).toContain('data-native-shortcuts-grid')

    const privacy = await Bun.file('resources/components/PrivacyPanel.stx').text()
    expect(privacy).toContain('clearClipboard()')
    expect(privacy).toContain('data-native-domain')

    const permissions = await Bun.file('resources/components/PermissionsPanel.stx').text()
    expect(permissions).toContain('relaunchNativeApp')

    const vpn = await Bun.file('resources/components/VpnPanel.stx').text()
    expect(vpn).toContain('openMacNetworkSettings')

    const updates = await Bun.file('resources/views/app/updates.stx').text()
    expect(updates).toContain('data-native-update')

    const maintenance = await Bun.file('resources/components/MaintenancePanel.stx').text()
    expect(maintenance).toContain(':data-native-path=\'target\'')

    const largeFiles = await Bun.file('resources/components/LargeFilesPanel.stx').text()
    expect(largeFiles).toContain('exportCsv()')

    const apps = await Bun.file('resources/components/UninstallPanel.stx').text()
    expect(apps).toContain('exportCsv()')
  })

  it('indexes every Settings pane, theme switcher, and Full Disk Access action in the Command Palette with valid icons', async () => {
    const topNav = await Bun.file('resources/components/AppTopNav.stx').text()
    expect(topNav).toContain('data-open-palette')
    expect(topNav).toContain('⌘K')

    const settingsView = await Bun.file('resources/views/app/settings.stx').text()
    const viewPanes = [...settingsView.matchAll(/data-pane='([a-z-]+)'/g)].map(m => m[1])
    const palettePanes = PALETTE_ITEMS.map(item => item.settingsPane).filter(Boolean)
    for (const pane of viewPanes)
      expect(palettePanes).toContain(pane)

    expect(filterPaletteItems('dark mode')[0]?.action).toBe('theme-dark')
    expect(filterPaletteItems('light mode')[0]?.action).toBe('theme-light')
    expect(filterPaletteItems('auto appearance')[0]?.action).toBe('theme-system')
    expect(filterPaletteItems('full disk access')[0]?.action).toBe('privacy-settings')
    expect(filterPaletteItems('settings notifications')[0]?.settingsPane).toBe('notifications')

    const missingIcons = PALETTE_ITEMS
      .map(item => item.icon)
      .filter(icon => icon.startsWith('i-f7-'))
      .filter(icon => !(f7.icons as Record<string, unknown>)[icon.replace(/^i-f7-/, '')])
    expect(missingIcons).toEqual([])
  })

  it('probes macOS Full Disk Access without prompting and exposes the onboarding banner hook', async () => {
    expect(hasFullDiskAccess({ platform: 'linux', probe: () => 'denied' })).toBe(true)
    expect(hasFullDiskAccess({ platform: 'darwin', sandboxed: true, probe: () => 'denied' })).toBe(true)
    expect(hasFullDiskAccess({ platform: 'darwin', probe: () => 'denied' })).toBe(false)
    expect(hasFullDiskAccess({ platform: 'darwin', probe: () => 'missing' })).toBe(true)
    expect(hasFullDiskAccess({
      platform: 'darwin',
      probe: (target) => target.endsWith('Safari') ? 'readable' : 'denied',
    })).toBe(true)

    const gate = await Bun.file('resources/scripts/platform-gate.ts').text()
    expect(gate).toContain('data-fda-banner')
    expect(gate).toContain('data-fda-open')
    expect(gate).toContain('data-fda-relaunch')
    expect(gate).toContain('data-fda-dismiss')
    expect(gate).toContain('Privacy_AllFiles')

    const settingsView = await Bun.file('resources/views/app/settings.stx').text()
    expect(settingsView).toContain('data-fda-status')
    const settingsScript = await Bun.file('resources/scripts/settings-window.ts').text()
    expect(settingsScript).toContain('syncFullDiskAccessStatus')
  })

  it('shows every error in the in-app card as well as Notification Center, and nothing else', async () => {
    const displayed: Array<Record<string, unknown>> = []
    const inAppReported: Array<Record<string, unknown>> = []
    const browser: Record<string, unknown> = {
      reportErrorNotice: (input: Record<string, unknown>) => { inAppReported.push(input) },
      craft: {
        window: {},
        notifications: {
          getPermissionStatus: async () => 'authorized',
          requestPermission: async () => true,
          show: async (notice: Record<string, unknown>) => { displayed.push(notice) },
        },
      },
    }

    runInNewContext(await Bun.file('public/native-dialog.js').text(), {
      window: browser,
      globalThis: browser,
      crypto,
      document: { hasFocus: () => true },
      location: { pathname: '/app/cleanup' },
      fetch: async () => Response.json({ nativeTray: false }),
      BroadcastChannel: class {
        postMessage() {}
        close() {}
      },
    })

    const nativeNotify = browser.nativeNotify as (msg: string, opts?: Record<string, unknown>) => Promise<boolean>

    // Ordinary operational error -> banner AND card: the banner alone is lost
    // when notifications are off, and the action then looks like it worked.
    expect(await nativeNotify('Could not open Chrome', { type: 'error', subtitle: 'Browser Extensions' })).toBe(true)
    expect(displayed).toHaveLength(1)
    expect(inAppReported).toEqual([{
      title: 'SystemCleaner Error',
      message: 'Could not open Chrome',
      technical: 'Could not open Chrome',
      category: 'Browser Extensions',
    }])

    // Genuine internal JS crash -> both as well.
    expect(await nativeNotify("TypeError: Cannot read properties of undefined (reading 'foo')", { type: 'error', subtitle: 'Disk Usage' })).toBe(true)
    expect(displayed).toHaveLength(2)
    expect(inAppReported).toHaveLength(2)

    // Successes and notes stay out of the window: one announcement each.
    await nativeNotify('Trash emptied', { type: 'success' })
    await nativeNotify('Path copied to clipboard', { type: 'info' })
    expect(displayed).toHaveLength(4)
    expect(inAppReported).toHaveLength(2)

    // A caller with its own card on screen does not get a second one.
    await nativeNotify('Permission denied', { type: 'error', card: false })
    expect(displayed).toHaveLength(5)
    expect(inAppReported).toHaveLength(2)
  })

  it('still shows the card when notifications are blocked', async () => {
    const inAppReported: Array<Record<string, unknown>> = []
    const browser: Record<string, unknown> = {
      reportErrorNotice: (input: Record<string, unknown>) => { inAppReported.push(input) },
      craft: { window: {}, notifications: { getPermissionStatus: async () => 'denied', requestPermission: async () => false, show: async () => {} } },
    }
    runInNewContext(await Bun.file('public/native-dialog.js').text(), {
      window: browser,
      globalThis: browser,
      crypto,
      document: { hasFocus: () => true },
      location: { pathname: '/app/cleanup' },
      fetch: async () => Response.json({ success: false }),
      BroadcastChannel: class {
        postMessage() {}
        close() {}
      },
    })
    const nativeNotify = browser.nativeNotify as (msg: string, opts?: Record<string, unknown>) => Promise<boolean>
    await nativeNotify('Could not save that domain', { type: 'error', subtitle: 'Privacy' })
    expect(inAppReported).toHaveLength(1)
  })

  it('falls back to /api/notify when Craft notification permission is denied', async () => {
    const agentPayloads: Array<Record<string, unknown>> = []
    const craftShown: unknown[] = []
    const browser: Record<string, unknown> = {
      craft: {
        window: {},
        notifications: {
          getPermissionStatus: async () => 'denied',
          requestPermission: async () => false,
          show: async (notice: unknown) => { craftShown.push(notice) },
        },
      },
    }

    runInNewContext(await Bun.file('public/native-dialog.js').text(), {
      window: browser,
      globalThis: browser,
      crypto,
      document: { hasFocus: () => true },
      location: { pathname: '/app/cleanup' },
      fetch: async (url: string, init?: { body?: string }) => {
        if (url === '/api/notify') {
          agentPayloads.push(JSON.parse(String(init?.body || '{}')))
          return Response.json({ success: true, delivered: true })
        }
        return Response.json({ nativeTray: false })
      },
      BroadcastChannel: class {
        postMessage() {}
        close() {}
      },
    })

    const nativeNotify = browser.nativeNotify as (msg: string, opts?: Record<string, unknown>) => Promise<boolean>
    expect(await nativeNotify('Trash emptied', { type: 'success', subtitle: 'Quick Clean' })).toBe(true)
    expect(craftShown).toHaveLength(0)
    expect(agentPayloads).toHaveLength(1)
    expect(agentPayloads[0]).toMatchObject({ title: 'SystemCleaner', body: 'Trash emptied', subtitle: 'Quick Clean' })
  })
})
