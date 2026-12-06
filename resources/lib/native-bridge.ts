/**
 * Native macOS AppKit / Craft helpers shared across the app's client scripts.
 *
 * Everything `@stacksjs/desktop/browser` exports is used directly from that
 * package (`app`, `audio`, `system`, etc.). Two macOS-native capabilities the
 * pinned Craft runtime ships in its bridge — Force Touch trackpad haptics
 * (`NSHapticFeedbackManager`) and Quick Look (`QLPreviewPanel`) — are not yet
 * wrapped in `@stacksjs/desktop/browser`, so their tiny typed accessors live
 * here in one place and degrade silently to no-ops outside a Craft window.
 */
import { app, audio, clipboard, nativeWindow } from '@stacksjs/desktop/browser'
import { readPref } from './preferences'

export interface QuickLookFile {
  id: string
  path: string
  title?: string
}

interface CraftExtendedHost {
  craft?: {
    haptics?: {
      impact?: (style?: 'light' | 'medium' | 'heavy') => Promise<unknown>
      notification?: (type?: 'success' | 'warning' | 'error') => Promise<unknown>
      selection?: () => Promise<unknown>
    }
    nativeUI?: {
      showQuickLook?: (options: { files: QuickLookFile[], currentIndex?: number }) => void
      toggleQuickLook?: (options: { files: QuickLookFile[], currentIndex?: number }) => void
      closeQuickLook?: () => void
      previewFile?: (path: string, title?: string) => void
    }
    system?: {
      accentColor?: () => Promise<string>
      reduceTransparency?: () => Promise<boolean>
      increaseContrast?: () => Promise<boolean>
      openPreferences?: () => Promise<unknown>
    }
    network?: {
      openPreferences?: () => Promise<unknown>
    }
    app?: {
      relaunch?: () => Promise<unknown>
    }
    window?: {
      setAlwaysOnTop?: (enabled: boolean) => Promise<unknown>
      isAlwaysOnTop?: () => Promise<boolean>
      center?: () => Promise<unknown>
      setWebSidebarCollapsed?: (collapsed: boolean) => Promise<unknown>
    }
    power?: {
      thermalState?: () => Promise<string>
      isLowPowerMode?: () => Promise<boolean>
    }
    gestures?: {
      onSwipe?: (callback: (swipe: TrackpadSwipeEvent) => void) => (() => void) | void
    }
    clipboard?: {
      clear?: () => Promise<unknown>
    }
    notifications?: {
      getPermissionStatus?: () => Promise<string>
    }
  }
}

export interface TrackpadSwipeEvent {
  axis?: 'horizontal' | 'vertical'
  phase?: 'began' | 'changed' | 'ended' | 'cancelled' | 'mayBegin' | ''
  deltaX?: number
  velocityX?: number
  momentum?: boolean
}

function craftHost(): CraftExtendedHost['craft'] {
  return (globalThis as unknown as CraftExtendedHost).craft
}

export function hapticSelection(): void {
  if (!readPref('hapticFeedback')) return
  const fn = craftHost()?.haptics?.selection
  if (typeof fn === 'function')
    void Promise.resolve(fn()).catch(() => {})
}

export function hapticImpact(style: 'light' | 'medium' | 'heavy' = 'medium'): void {
  if (!readPref('hapticFeedback')) return
  const fn = craftHost()?.haptics?.impact
  if (typeof fn === 'function')
    void Promise.resolve(fn(style)).catch(() => {})
}

export function hapticNotification(type: 'success' | 'warning' | 'error' = 'success'): void {
  if (!readPref('hapticFeedback')) return
  const fn = craftHost()?.haptics?.notification
  if (typeof fn === 'function')
    void Promise.resolve(fn(type)).catch(() => {})
}

export function playNativeSound(name: string): void {
  if (!readPref('soundEffects') || !nativeWindow.available) return
  void audio.playSystemSound(name).catch(() => {})
}

export async function clearNativeClipboard(): Promise<boolean> {
  const clearFn = craftHost()?.clipboard?.clear
  if (typeof clearFn === 'function') {
    try {
      await clearFn()
      return true
    }
    catch {}
  }
  try {
    await clipboard.writeText('')
    return true
  }
  catch {
    return false
  }
}

export function syncDockBadge(count: number): void {
  if (!nativeWindow.available) return
  const value = readPref('dockBadge') ? Math.max(0, Math.floor(count)) : 0
  void app.setBadge(value).catch(() => {})
}

export function bounceDock(type: 'informational' | 'critical' = 'informational'): void {
  if (!nativeWindow.available) return
  void app.bounce(type).catch(() => {})
}

export function isQuickLookAvailable(): boolean {
  const ui = craftHost()?.nativeUI
  return Boolean(ui && (typeof ui.toggleQuickLook === 'function' || typeof ui.showQuickLook === 'function'))
}

export function previewWithQuickLook(paths: string | string[], currentIndex = 0, toggle = false): boolean {
  const ui = craftHost()?.nativeUI
  if (!ui) return false
  const list = (Array.isArray(paths) ? paths : [paths]).filter(Boolean)
  if (list.length === 0) return false
  const files: QuickLookFile[] = list.map((p) => {
    const parts = p.split('/')
    return { id: p, path: p, title: parts[parts.length - 1] || p }
  })
  const index = Math.max(0, Math.min(currentIndex, files.length - 1))
  try {
    if (toggle && typeof ui.toggleQuickLook === 'function') {
      ui.toggleQuickLook({ files, currentIndex: index })
      return true
    }
    if (typeof ui.showQuickLook === 'function') {
      ui.showQuickLook({ files, currentIndex: index })
      return true
    }
    if (typeof ui.previewFile === 'function') {
      ui.previewFile(files[index].path, files[index].title)
      return true
    }
  }
  catch {
    // Fall through cleanly outside macOS Quick Look support.
  }
  return false
}

export function closeQuickLook(): void {
  try {
    craftHost()?.nativeUI?.closeQuickLook?.()
  }
  catch {}
}

export function onNotificationClick(callback: (notificationId: string) => void): () => void {
  const handler = (event: Event) => {
    const detail = (event as CustomEvent<{ notificationId?: string, id?: string }>).detail
    const id = detail?.notificationId || detail?.id
    if (typeof id === 'string' && id)
      callback(id)
  }
  window.addEventListener('craft:notification:click', handler)
  return () => window.removeEventListener('craft:notification:click', handler)
}

export async function getSystemAppearanceTraits(): Promise<{ accentColor: string, reduceTransparency: boolean, increaseContrast: boolean }> {
  const sys = craftHost()?.system
  if (!sys)
    return { accentColor: '', reduceTransparency: false, increaseContrast: false }
  const [accentColor, reduceTransparency, increaseContrast] = await Promise.all([
    typeof sys.accentColor === 'function' ? sys.accentColor().catch(() => '') : Promise.resolve(''),
    typeof sys.reduceTransparency === 'function' ? sys.reduceTransparency().catch(() => false) : Promise.resolve(false),
    typeof sys.increaseContrast === 'function' ? sys.increaseContrast().catch(() => false) : Promise.resolve(false),
  ])
  return {
    accentColor: typeof accentColor === 'string' ? accentColor : '',
    reduceTransparency: Boolean(reduceTransparency),
    increaseContrast: Boolean(increaseContrast),
  }
}

export interface MacPowerState {
  thermalState: 'nominal' | 'fair' | 'serious' | 'critical' | ''
  lowPowerMode: boolean
}

export async function getMacPowerState(): Promise<MacPowerState> {
  const power = craftHost()?.power
  if (!power) return { thermalState: '', lowPowerMode: false }
  const [rawThermal, rawLowPower] = await Promise.all([
    typeof power.thermalState === 'function' ? power.thermalState().catch(() => '') : Promise.resolve(''),
    typeof power.isLowPowerMode === 'function' ? power.isLowPowerMode().catch(() => false) : Promise.resolve(false),
  ])
  const normalized = typeof rawThermal === 'string' ? rawThermal.toLowerCase() : ''
  const thermalState = (normalized === 'nominal' || normalized === 'fair' || normalized === 'serious' || normalized === 'critical')
    ? normalized
    : ''
  return { thermalState, lowPowerMode: Boolean(rawLowPower) }
}

export function formatPowerNotice(state: MacPowerState): string {
  const notes: string[] = []
  if (state.lowPowerMode) notes.push('Low Power Mode')
  if (state.thermalState === 'critical') notes.push('Thermal Pressure: Critical')
  else if (state.thermalState === 'serious') notes.push('Thermal Pressure: High')
  return notes.join(' · ')
}

export function setWindowAlwaysOnTop(enabled: boolean): void {
  const fn = craftHost()?.window?.setAlwaysOnTop
  if (typeof fn === 'function')
    void Promise.resolve(fn(enabled)).catch(() => {})
}

export function centerWindow(): void {
  const fn = craftHost()?.window?.center
  if (typeof fn === 'function')
    void Promise.resolve(fn()).catch(() => {})
}

export function syncNativeSidebarCollapsed(collapsed: boolean): void {
  const fn = craftHost()?.window?.setWebSidebarCollapsed
  if (typeof fn === 'function')
    void Promise.resolve(fn(collapsed)).catch(() => {})
}

export function relaunchApp(): boolean {
  const fn = craftHost()?.app?.relaunch
  if (typeof fn !== 'function') return false
  void Promise.resolve(fn()).catch(() => {})
  return true
}

export function openMacSystemSettings(): boolean {
  const fn = craftHost()?.system?.openPreferences
  if (typeof fn !== 'function') return false
  void Promise.resolve(fn()).catch(() => {})
  return true
}

export function openMacNetworkSettings(): boolean {
  const fn = craftHost()?.network?.openPreferences
  if (typeof fn !== 'function') return false
  void Promise.resolve(fn()).catch(() => {})
  return true
}

export async function getNotificationPermissionStatus(): Promise<string> {
  const fn = craftHost()?.notifications?.getPermissionStatus
  if (typeof fn !== 'function') return 'unknown'
  try {
    const status = await fn()
    return typeof status === 'string' ? status : 'unknown'
  }
  catch {
    return 'unknown'
  }
}

export function formatNotificationPermissionStatus(status: string): string {
  const normalized = status.trim().toLowerCase()
  if (normalized === 'granted' || normalized === 'authorized') return 'Allowed'
  if (normalized === 'denied') return 'Blocked in System Settings'
  if (normalized === 'provisional') return 'Deliver Quietly'
  if (normalized === 'notdetermined' || normalized === 'prompt' || normalized === 'default') return 'Not requested yet'
  return 'Managed by macOS'
}

export function formatCsv(headers: readonly string[], rows: ReadonlyArray<ReadonlyArray<unknown>>): string {
  const escape = (value: unknown): string => {
    const str = value == null ? '' : String(value)
    return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str
  }
  return [headers.map(escape).join(','), ...rows.map(row => row.map(escape).join(','))].join('\n')
}

export interface DropTargetCopy {
  title: string
  detail: string
}

export function describeDropTarget(pathname: string): DropTargetCopy {
  const route = pathname.replace(/\/$/, '')
  if (route === '/app/disk')
    return { title: 'Drop folder to map Disk Usage', detail: 'Builds a sunburst breakdown of everything inside.' }
  if (route === '/app/large-files')
    return { title: 'Drop folder to find Large Files', detail: 'Scans the dropped folder for the biggest items.' }
  if (route === '/app/duplicates')
    return { title: 'Drop folder to find Duplicates', detail: 'Compares exact file hashes inside the dropped folder.' }
  if (route === '/app/similar')
    return { title: 'Drop folder to find Similar Photos', detail: 'Groups burst shots and near-duplicate images inside.' }
  if (route === '/app/maintenance')
    return { title: 'Drop items to add to Secure Erase', detail: 'Queues the dropped files or folders for shredding.' }
  if (route === '/app/applications')
    return { title: 'Drop an .app bundle to review leftovers', detail: 'Inspects the app and every support file it leaves behind.' }
  return { title: 'Drop a folder or app anywhere', detail: 'Folders open in Disk Usage; .app bundles open in Installed Apps.' }
}

export function onFileDrop(callback: (paths: string[]) => void): () => void {
  const handler = (event: Event) => {
    const detail = (event as CustomEvent<{ paths?: unknown[] }>).detail
    const paths = Array.isArray(detail?.paths)
      ? detail.paths.filter((p): p is string => typeof p === 'string' && p.length > 0)
      : []
    if (paths.length > 0)
      callback(paths)
  }
  window.addEventListener('craft:fileDrop', handler)
  return () => window.removeEventListener('craft:fileDrop', handler)
}

/**
 * Accumulates AppKit horizontal trackpad scroll gestures (`craft.gestures`)
 * into Safari/Finder-style Back and Forward navigation, firing at most once
 * per gesture and ignoring momentum tail events.
 */
export function createSwipeNavigator(
  onNavigate: (direction: 'back' | 'forward') => void,
  options?: { threshold?: number, cooldownMs?: number, now?: () => number },
): (event: TrackpadSwipeEvent) => 'back' | 'forward' | null {
  const threshold = options?.threshold ?? 110
  const cooldownMs = options?.cooldownMs ?? 450
  const now = options?.now ?? (() => Date.now())
  let accumX = 0
  let triggered = false
  let lastFiredAt = 0

  return (event: TrackpadSwipeEvent) => {
    if (event.axis && event.axis !== 'horizontal') return null
    if (event.momentum) return null
    const phase = event.phase || ''
    if (phase === 'began' || phase === 'mayBegin') {
      accumX = 0
      triggered = false
      return null
    }
    if (phase === 'cancelled' || phase === 'ended') {
      accumX = 0
      triggered = false
      return null
    }
    if (triggered) return null
    const dx = typeof event.deltaX === 'number' && Number.isFinite(event.deltaX) ? event.deltaX : 0
    accumX += dx
    if (Math.abs(accumX) < threshold) return null
    const ts = now()
    if (ts - lastFiredAt < cooldownMs) return null
    triggered = true
    lastFiredAt = ts
    const direction: 'back' | 'forward' = accumX > 0 ? 'back' : 'forward'
    onNavigate(direction)
    return direction
  }
}

export function onTrackpadSwipe(callback: (event: TrackpadSwipeEvent) => void): () => void {
  const subscribe = craftHost()?.gestures?.onSwipe
  if (typeof subscribe !== 'function') return () => {}
  try {
    const off = subscribe(callback)
    return typeof off === 'function' ? off : () => {}
  }
  catch {
    return () => {}
  }
}
