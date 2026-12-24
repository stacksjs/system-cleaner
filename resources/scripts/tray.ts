/** The dedicated native tray page owns the status item and its popover. */
import { app, focus, globalShortcuts, nativeWindow } from '@stacksjs/desktop/browser'
import { openDashboard, openSettings } from '../lib/app-windows'
import { watchAppearance } from '../lib/appearance'
import { closedReadingMaxAge } from '../lib/background-work'
import { postCleanupNotice, resolveNotificationRoute, sendNativeNotice, TRAY_CHANNEL } from '../lib/cleanup-notifications'
import { shouldAlertLowDisk } from '../lib/interruptions'
import { clearNativeClipboard, formatPowerNotice, getMacPowerState, hapticSelection, onNotificationClick, syncDockBadge } from '../lib/native-bridge'
import { formatMenuBarStat, PREFS_KEY, readMenuBarStat, readPref } from '../lib/preferences'
import type { MenuBarReading } from '../lib/preferences'

// The published SystemTray wrapper does not expose setTitle, and sends object
// payloads where this Craft API takes strings/arrays. Use its documented tray API.
interface TrayBridge {
  setTitle: (title: string) => Promise<unknown>
  setIcon: (symbol: string) => Promise<unknown>
  setTooltip: (text: string) => Promise<unknown>
  setMenu: (items: TrayMenuItem[]) => Promise<unknown>
  onMenuAction: (callback: (detail: { action?: string }) => void) => unknown
}
type TrayMenuItem = { title: string, label: string, action: string } | { type: 'separator', separator: true }
interface TrayHost { tray?: TrayBridge, window?: { hide?: () => void, show?: () => void } }
const host = (window as unknown as { craft?: TrayHost }).craft
const dashboardChannel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('systemcleaner-dashboard') : null

function report(error: unknown): void {
  const message = error instanceof Error ? error.message : 'Could not open the window. Please try again.'
  window.dispatchEvent(new CustomEvent('systemcleaner:tray-error', { detail: message }))
  void sendNativeNotice('SystemCleaner', message, 'Menu Bar', { sound: 'Basso' })
}

function hide(): void { host?.window?.hide?.() }
async function openApp(href = '/app'): Promise<void> {
  hapticSelection()
  try {
    await app.showDockIcon()
    await openDashboard(href)
    if (href !== '/app') dashboardChannel?.postMessage({ action: 'navigate', href })
    hide()
  }
  catch (error) { report(error) }
}
async function settings(pane?: 'software-update'): Promise<void> {
  hapticSelection()
  try {
    await openSettings(pane)
    hide()
  }
  catch (error) { report(error) }
}

let lastReading: MenuBarReading | null = null

const HOTKEY_ID = 'open-systemcleaner'
const HOTKEY_ACCEL = 'CommandOrControl+Shift+Option+S'

async function syncGlobalHotkey(): Promise<void> {
  try {
    if (readPref('globalShortcut'))
      await globalShortcuts.register(HOTKEY_ID, HOTKEY_ACCEL)
    else
      await globalShortcuts.unregister(HOTKEY_ID)
  }
  catch {
    // Hotkey registration is optional; another app may own the accelerator.
  }
}

function syncTrayTitle(): void {
  if (!host?.tray) return
  void host.tray.setTitle(formatMenuBarStat(readMenuBarStat(), lastReading)).catch(() => {})
}

let lastPendingUpdates = 0
let lastSelfUpdateAvailable = false
let lastReclaimableBytes = 0
let lastSummaryAt = 0

function publishTrayUpdates(): void {
  window.dispatchEvent(new CustomEvent('systemcleaner:tray-updates', {
    detail: { count: lastPendingUpdates, selfUpdate: lastSelfUpdateAvailable },
  }))
}

async function refreshTrayDockBadge(): Promise<void> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15_000)
  try {
    const [updatesRes, selfRes] = await Promise.allSettled([
      fetch('/api/updates-summary', { method: 'POST', cache: 'no-store', signal: controller.signal }),
      fetch('/api/self-update/status', { method: 'POST', cache: 'no-store', signal: controller.signal }),
    ])
    if (updatesRes.status === 'fulfilled' && updatesRes.value.ok) {
      const data = await updatesRes.value.json() as { success?: boolean, total?: number }
      if (data?.success && typeof data.total === 'number')
        lastPendingUpdates = data.total
    }
    if (selfRes.status === 'fulfilled' && selfRes.value.ok) {
      const data = await selfRes.value.json() as { success?: boolean, available?: boolean, state?: string }
      lastSelfUpdateAvailable = Boolean(data?.success && (data.available || data.state === 'available' || data.state === 'downloaded'))
    }
    syncDockBadge(readPref('dockBadge') ? lastPendingUpdates : 0)
    publishTrayUpdates()
  }
  catch {}
  finally { clearTimeout(timer) }
}

async function refreshTrayReclaimable(): Promise<void> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 12_000)
  try {
    const res = await fetch('/api/safe-to-clean', { method: 'POST', cache: 'no-store', signal: controller.signal })
    if (!res.ok) return
    const data = await res.json() as { success?: boolean, bytes?: number }
    if (data?.success && typeof data.bytes === 'number') {
      lastReclaimableBytes = data.bytes
      window.dispatchEvent(new CustomEvent('systemcleaner:tray-reclaimable', { detail: { bytes: lastReclaimableBytes } }))
    }
  }
  catch {}
  finally { clearTimeout(timer) }
}

async function refreshTraySummary(force = false): Promise<void> {
  const now = Date.now()
  if (!force && lastSummaryAt > 0 && now - lastSummaryAt < 180_000) return
  lastSummaryAt = now
  await Promise.allSettled([refreshTrayDockBadge(), refreshTrayReclaimable()])
}

const LOW_DISK_KEY = 'systemcleaner-low-disk-alert-at'

async function maybeAlertLowDisk(reading: MenuBarReading & { disk?: { freeBytes?: number, usedPercent?: number } | null }): Promise<void> {
  const freeBytes = reading?.disk?.freeBytes
  const usedPercent = reading?.disk?.usedPercent
  let lastAlertAt: number | null = null
  try {
    const raw = localStorage.getItem(LOW_DISK_KEY)
    if (raw) lastAlertAt = Number(raw)
  }
  catch {}
  if (!shouldAlertLowDisk({ enabled: readPref('notifyOnLowDisk'), freeBytes, usedPercent, lastAlertAt }))
    return
  // Respect macOS Focus / Do Not Disturb for background storage reminders so
  // the alert waits until the user's Focus session ends.
  const focusStatus = await focus.getStatus().catch(() => null)
  if (focusStatus?.isFocused === true)
    return
  try { localStorage.setItem(LOW_DISK_KEY, String(Date.now())) }
  catch {}
  const freeLabel = typeof freeBytes === 'number'
    ? (freeBytes >= 1e9 ? `${(freeBytes / 1e9).toFixed(1)} GB` : `${Math.round(freeBytes / 1e6)} MB`)
    : 'Very little'
  void sendNativeNotice(
    'Startup disk is running low',
    `${freeLabel} available. Click to review Quick Clean.`,
    'Storage Alert',
    { route: '/app/cleanup' },
  )
}

let lastReadingAt = 0
let lastPowerCheckAt = 0

Object.assign(window, {
  trayOpenApp: () => openApp('/app'),
  trayOpenRoute: (href: string) => openApp(href || '/app'),
  trayOpenUpdates: () => (lastPendingUpdates === 0 && lastSelfUpdateAvailable ? settings('software-update') : openApp('/app/updates')),
  trayOpenSettings: () => settings(),
  trayRefreshSummary: (force?: boolean) => refreshTraySummary(Boolean(force)),
  trayHide: hide,
  trayQuit: () => app.quit(),
  trayUpdateTooltip: (summary: string) => host?.tray?.setTooltip(`SystemCleaner: ${summary}`),
  /** Whether the closed popover needs a new reading, for the menu bar figure or the low-disk alert. */
  trayReadingDue: () => {
    const maxAge = closedReadingMaxAge({ stat: readMenuBarStat(), notifyOnLowDisk: readPref('notifyOnLowDisk') })
    // Half a second early, so a timer that fires a touch soon does not skip a turn.
    return maxAge !== null && Date.now() - lastReadingAt >= maxAge - 500
  },
  trayUpdateReading: (reading: MenuBarReading & { disk?: { freeBytes?: number, usedPercent?: number } | null }, popoverOpen = true) => {
    lastReading = reading
    lastReadingAt = Date.now()
    syncTrayTitle()
    void maybeAlertLowDisk(reading)
    // The power notice is only ever seen in the popover.
    if (!popoverOpen) return
    const now = Date.now()
    if (now - lastPowerCheckAt >= 30_000) {
      lastPowerCheckAt = now
      void getMacPowerState().then((power) => {
        const label = formatPowerNotice(power)
        window.dispatchEvent(new CustomEvent('systemcleaner:tray-power', { detail: label }))
      }).catch(() => {})
    }
  },
})

function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK = 8192
  let binary = ''
  for (let i = 0; i < bytes.length; i += CHUNK)
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  return btoa(binary)
}

async function fetchPlatformWithRetry(attempts = 3): Promise<{ platform?: string }> {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 10_000)
    try {
      const response = await fetch('/api/platform', { method: 'POST', cache: 'no-store', signal: controller.signal })
      if (response.ok)
        return await response.json() as { platform?: string }
    }
    catch {}
    finally { clearTimeout(timer) }
    if (attempt < attempts - 1)
      await new Promise(resolve => setTimeout(resolve, 400 * (attempt + 1)))
  }
  return {}
}

async function install(): Promise<void> {
  watchAppearance()
  if (!nativeWindow.available || !host?.tray) return
  const info = await fetchPlatformWithRetry()
  if (info.platform !== 'macos') return
  const tray = host.tray
  // AppKit tints the brand artwork as a template for the menu bar and selection.
  const iconCtrl = new AbortController()
  const iconTimer = setTimeout(() => iconCtrl.abort(), 10_000)
  let icon: Response
  try {
    icon = await fetch('/images/tray-template.png', { signal: iconCtrl.signal })
  }
  finally { clearTimeout(iconTimer) }
  if (!icon.ok) throw new Error('Could not load the SystemCleaner menu-bar icon.')
  const bytes = new Uint8Array(await icon.arrayBuffer())
  await tray.setIcon(`data:image/png;base64,${bytesToBase64(bytes)}`)
  await tray.setTitle('')
  await tray.setTooltip('SystemCleaner: live system stats')
  globalShortcuts.on(({ id }) => {
    if (id === HOTKEY_ID) void openApp('/app')
  })
  void syncGlobalHotkey()
  void refreshTraySummary(true)
  window.setInterval(() => { void refreshTraySummary(true) }, 10 * 60_000)
  if (typeof EventSource === 'function') {
    const focusEvents = new EventSource('/__focus')
    focusEvents.addEventListener('focus', () => {
      void openApp('/app')
    })
  }
  window.addEventListener('storage', (event) => {
    if (event.key === PREFS_KEY || event.key === null) {
      syncTrayTitle()
      syncDockBadge(readPref('dockBadge') ? lastPendingUpdates : 0)
      void syncGlobalHotkey()
    }
  })
  const item = (title: string, action: string): TrayMenuItem => ({ title, label: title, action })
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(TRAY_CHANNEL) : null
  channel?.addEventListener('message', event => {
    const data = event.data as { action?: string, replyId?: string, title?: unknown, body?: unknown, subtitle?: unknown, sound?: unknown, route?: unknown } | undefined
    if (!data) return
    if (data.action === 'show') host.window?.show?.()
    if ((data.action === 'cleanup-notice' || data.action === 'system-notice') && typeof data.title === 'string' && typeof data.body === 'string') {
      const subtitle = typeof data.subtitle === 'string' ? data.subtitle : undefined
      const sound = typeof data.sound === 'string' ? data.sound : undefined
      const route = typeof data.route === 'string' ? data.route : undefined
      const opts = sound || route ? { ...(sound ? { sound } : {}), ...(route ? { route } : {}) } : undefined
      const send = data.action === 'cleanup-notice'
        ? postCleanupNotice(data.title, data.body, subtitle, opts)
        : sendNativeNotice(data.title, data.body, subtitle, opts)
      void send.then((delivered) => {
        if (data.replyId) channel.postMessage({ action: 'notice-ack', replyId: data.replyId, delivered })
      })
    }
  })

  // Clicking a macOS Notification Center banner wakes the relevant screen.
  onNotificationClick((notificationId) => {
    const route = resolveNotificationRoute(notificationId)
    if (route === 'settings:software-update') {
      void settings('software-update')
      return
    }
    void openApp(route && route.startsWith('/app') ? route : '/app')
  })

  await tray.setMenu([
    item('Open SystemCleaner', 'open-app'),
    { type: 'separator', separator: true },
    item('Quick Clean…', 'open-cleanup'),
    item('Disk Usage…', 'open-disk'),
    item('Large Files…', 'open-large-files'),
    item('AI Sessions…', 'open-ai-sessions'),
    item('System Monitor…', 'open-monitor'),
    item('Updates…', 'open-updates'),
    { type: 'separator', separator: true },
    item('Clear Clipboard', 'clear-clipboard'),
    item('Refresh Stats', 'refresh-stats'),
    item('Settings…', 'settings'),
    { type: 'separator', separator: true },
    item('Quit SystemCleaner', 'quit'),
  ])
  tray.onMenuAction(({ action }) => {
    if (action === 'open-app') void openApp('/app')
    if (action === 'open-cleanup') void openApp('/app/cleanup')
    if (action === 'open-disk') void openApp('/app/disk')
    if (action === 'open-large-files') void openApp('/app/large-files')
    if (action === 'open-ai-sessions') void openApp('/app/ai-sessions')
    if (action === 'open-monitor') void openApp('/app/monitor')
    if (action === 'open-updates') void openApp('/app/updates')
    if (action === 'clear-clipboard') {
      void clearNativeClipboard().then((ok) => {
        if (ok) void sendNativeNotice('SystemCleaner', 'Clipboard cleared.', 'Privacy', { sound: 'silent' })
      })
    }
    if (action === 'settings') void settings()
    if (action === 'refresh-stats') window.dispatchEvent(new Event('systemcleaner:tray-refresh'))
    if (action === 'quit') void app.quit()
  })
  // Keep the full app's ordinary launch experience. Closing it leaves this
  // native tray page alive; reopening reuses the named window and its state.
  const launchParams = new URLSearchParams(location.search)
  if (launchParams.has('updated')) {
    await app.showDockIcon()
    await openSettings('software-update')
    hide()
  }
  else {
    // When the frameless launch splash is floating solo on screen, let initial
    // prefetching and early file indexing finish before popping the main window
    // behind it — so the dashboard opens warm instead of colliding with the splash.
    if (launchParams.get('waitWarmup') === '1')
      await waitForStartupWarmup()
    await openApp(launchParams.get('splash') === '1' ? '/app?splash=1' : '/app')
  }
}

async function waitForStartupWarmup(): Promise<void> {
  const startedAt = Date.now()
  const minSoloMs = 1_550
  const maxWaitMs = 2_600
  let essentialDone = false
  let indexedFiles = 0

  while (Date.now() - startedAt < maxWaitMs) {
    try {
      const res = await fetch('/__warmup', { cache: 'no-store' })
      if (res.ok) {
        const body = await res.json() as { essentialDone?: boolean, indexedFiles?: number }
        essentialDone = Boolean(body.essentialDone)
        indexedFiles = typeof body.indexedFiles === 'number' ? body.indexedFiles : 0
      }
      else {
        essentialDone = true
      }
    }
    catch {
      essentialDone = true
    }

    const elapsed = Date.now() - startedAt
    if (essentialDone && elapsed >= minSoloMs && (indexedFiles > 0 || elapsed >= minSoloMs + 400))
      break
    await new Promise(resolve => setTimeout(resolve, 100))
  }
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { void install().catch(report) }, { once: true })
else void install().catch(report)
