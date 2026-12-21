/**
 * Native confirm, alert, folder picker, save panel, clipboard, Quick Look,
 * NSWorkspace reveal/open, haptics and macOS notifications.
 *
 * `window.confirm` inside a Craft window draws WebKit's own dialog: a grey
 * sheet in the page's font, with OK/Cancel and no way to name the action. It is
 * the one thing in this app that unmistakably is not a Mac app, and it sits on
 * every consequential action — deleting a folder, killing a process, removing a
 * launch daemon. An NSAlert has the app's icon, a real title and body, and
 * buttons the app names, and is modal to the window rather than to the page so
 * it cannot end up hidden behind something.
 *
 * The bridge detection, the web fallbacks and the try/catch around each call
 * live in `@stacksjs/desktop` now. What stays here is the part that is this
 * app's judgement rather than the framework's: what the buttons are called,
 * which action is destructive, and when a finished job or action is worth a
 * native macOS Notification Center banner.
 *
 * These are attached to `window` because their callers are `@click` handlers in
 * stx views and the x-data scripts, none of which are modules.
 */
import { biometric, clipboard, fs, nativeWindow, printing, shell, showMessageBox, showOpenDialog, showSaveDialog } from '@stacksjs/desktop/browser'

import { postCleanupNotice, sendNativeNotice, TRAY_CHANNEL } from '../lib/cleanup-notifications'
import { formatReadableError } from '../lib/error-messages'
import { needsConfirmation, shouldNotifyAway } from '../lib/interruptions'
import { bounceDock, clearNativeClipboard as wipeClipboard, formatCsv, formatPowerNotice, getMacPowerState, hapticImpact, hapticNotification, hapticSelection, openMacNetworkSettings as openNetPrefs, openMacSystemSettings as openSysPrefs, previewWithQuickLook, relaunchApp } from '../lib/native-bridge'
import { readPref } from '../lib/preferences'

const APP_NAME = 'SystemCleaner'

/**
 * How long someone gets to answer before the bridge abandons the request.
 *
 * The injected bridge reaps every in-flight request after
 * `__craftBridgeRequestTimeoutMs` — 30s by default — and rejects it. That is
 * right for a native side that has gone quiet and wrong for a sheet the user
 * is still reading: past 30s the sheet is still up, the user clicks the
 * action, and the reply arrives to find no pending entry and is dropped.
 */
const DECISION_TIMEOUT_MS = 300_000

let decisionsInFlight = 0

async function whileUserDecides<T>(call: () => Promise<T>): Promise<T> {
  const host = window as unknown as { __craftBridgeRequestTimeoutMs?: number }
  const previous = host.__craftBridgeRequestTimeoutMs
  if (decisionsInFlight === 0)
    host.__craftBridgeRequestTimeoutMs = DECISION_TIMEOUT_MS
  decisionsInFlight++
  try {
    return await call()
  }
  finally {
    decisionsInFlight--
    if (decisionsInFlight === 0) {
      if (previous === undefined)
        delete host.__craftBridgeRequestTimeoutMs
      else
        host.__craftBridgeRequestTimeoutMs = previous
    }
  }
}

export interface ConfirmOptions {
  /** The question, as the bold first line of the sheet. */
  title: string
  /** The consequence, in the smaller second paragraph. */
  message?: string
  /** Names the action button — "Delete", "Kill", "Update". */
  confirmLabel?: string
  /** Tints the action red and makes Return mean Cancel. */
  destructive?: boolean
  /**
   * The action can be undone: it moves things to the Trash. Only these skip
   * the sheet when "Confirm before deleting" is off; everything else asks
   * regardless. See `needsConfirmation`.
   */
  recoverable?: boolean
}

async function verifyBiometricIfRequired(options: ConfirmOptions): Promise<boolean> {
  if (!options.destructive || options.recoverable === true || !readPref('requireTouchId'))
    return true
  try {
    if (!(await biometric.isAvailable()))
      return true
    const result = await whileUserDecides(() => biometric.evaluate(options.title, { allowPasscodeFallback: true }))
    if (!result?.success) {
      hapticNotification('error')
      return false
    }
    hapticNotification('success')
    return true
  }
  catch {
    return false
  }
}

/**
 * Ask a yes/no question. Resolves true when the user picks the action.
 */
async function nativeConfirm(options: ConfirmOptions): Promise<boolean> {
  if (!needsConfirmation(options, readPref('confirmDeletes')))
    return true

  if (options.destructive)
    hapticImpact('medium')

  const buttons = [options.confirmLabel || 'OK', 'Cancel']
  const CANCEL = 1

  const dialogApi = (window as unknown as {
    craft?: { dialog?: { showConfirm?: (message: string) => Promise<unknown> } }
  }).craft?.dialog

  if (typeof dialogApi?.showConfirm === 'function') {
    const prompt = options.message
      ? `${options.title}\n\n${options.message}`
      : options.title
    let unreadable = false
    for (let attempt = 0; attempt < 2; attempt++) {
      let answer: unknown
      try {
        answer = await whileUserDecides(() => dialogApi.showConfirm!(prompt))
      }
      catch {
        continue
      }

      if (answer === true)
        return await verifyBiometricIfRequired(options)
      if (answer && typeof answer === 'object' && 'ok' in (answer as object)) {
        return (answer as { ok?: unknown }).ok === true
          ? await verifyBiometricIfRequired(options)
          : false
      }

      unreadable = true
      break
    }

    if (!unreadable)
      return false
  }

  let raw: unknown
  try {
    raw = await whileUserDecides(() => showMessageBox({
      type: options.destructive ? 'warning' : 'question',
      title: APP_NAME,
      message: options.title,
      detail: options.message,
      buttons,
      cancelButton: CANCEL,
    }))
  }
  catch {
    return false
  }
  const { response } = (raw && typeof raw === 'object' ? raw : {}) as { response?: number }

  const confirmed = typeof response === 'number' && buttons[response] === buttons[0]
  return confirmed ? await verifyBiometricIfRequired(options) : false
}

/** Report something that already happened and cannot be undone from here. */
async function nativeAlert(title: string, message?: string): Promise<void> {
  hapticNotification('error')
  try {
    await showMessageBox({
      type: 'error',
      title: APP_NAME,
      message: title,
      detail: message,
      buttons: ['OK'],
    })
  }
  catch {
    // Fall back to console warning if the dialog bridge is unavailable.
    if (typeof console !== 'undefined')
      console.warn(`[${APP_NAME}] ${title}${message ? `: ${message}` : ''}`)
  }
}

/**
 * Put text on the pasteboard.
 *
 * `navigator.clipboard` in a WKWebView is gated on a user gesture the bridge
 * does not always carry, and fails silently when it is not — a Copy Path that
 * quietly does nothing. NSPasteboard has no such condition, and `clipboard`
 * prefers it and falls back on its own.
 */
async function nativeCopy(text: string): Promise<boolean> {
  try {
    await clipboard.writeText(text)
    hapticSelection()
    return true
  }
  catch {
    return false
  }
}

/**
 * Ask for a folder with the system's own open panel.
 */
async function nativeChooseFolder(title?: string): Promise<string | null> {
  try {
    const result = await whileUserDecides(() => showOpenDialog({
      title: title || 'Choose a folder to scan',
      canChooseDirectories: true,
      buttonLabel: 'Scan',
    }))
    return result.canceled ? null : (result.filePaths?.[0] ?? null)
  }
  catch {
    return null
  }
}

/**
 * Ask for one or more files or folders.
 */
async function nativeChooseItems(title?: string): Promise<string[]> {
  try {
    const result = await whileUserDecides(() => showOpenDialog({
      title: title || 'Choose files or folders',
      canChooseFiles: true,
      canChooseDirectories: true,
      multiSelections: true,
      buttonLabel: 'Choose',
    }))
    return result.canceled ? [] : (result.filePaths ?? [])
  }
  catch {
    return []
  }
}

export interface SaveFileOptions {
  title?: string
  defaultPath?: string
  buttonLabel?: string
  content: string
  filters?: Array<{ name: string, extensions: string[] }>
}

/**
 * Save text to disk using the macOS native NSSavePanel, falling back to a
 * browser download outside a Craft window.
 */
async function saveNativeFile(options: SaveFileOptions): Promise<{ saved: boolean, path?: string }> {
  if (nativeWindow.available) {
    try {
      const result = await whileUserDecides(() => showSaveDialog({
        title: options.title || 'Save Report',
        defaultPath: options.defaultPath || 'system-cleaner-report.md',
        buttonLabel: options.buttonLabel || 'Save',
        filters: options.filters,
        canCreateDirectories: true,
      }))
      if (result.canceled || !result.filePath)
        return { saved: false }
      await fs.writeFile(result.filePath, options.content)
      hapticNotification('success')
      return { saved: true, path: result.filePath }
    }
    catch (error) {
      await nativeAlert('Could not save file', error instanceof Error ? error.message : 'Save failed')
      return { saved: false }
    }
  }

  try {
    const blob = new Blob([options.content], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = options.defaultPath || 'system-cleaner-report.md'
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    return { saved: true }
  }
  catch {
    return { saved: false }
  }
}

/**
 * Render the current screen directly to a PDF file using macOS AppKit
 * `NSPrintOperation` (`printing.printToPDF`) and `NSSavePanel`.
 */
async function saveNativePDF(options?: { title?: string, defaultPath?: string, buttonLabel?: string }): Promise<{ saved: boolean, path?: string }> {
  if (nativeWindow.available) {
    try {
      const result = await whileUserDecides(() => showSaveDialog({
        title: options?.title || 'Export as PDF',
        defaultPath: options?.defaultPath || 'systemcleaner-report.pdf',
        buttonLabel: options?.buttonLabel || 'Export PDF',
        filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
        canCreateDirectories: true,
      }))
      if (result.canceled || !result.filePath)
        return { saved: false }
      const printed = await printing.printToPDF(result.filePath)
      if (!printed.ok)
        return { saved: false }
      hapticNotification('success')
      return { saved: true, path: printed.path || result.filePath }
    }
    catch (error) {
      await nativeAlert('Could not export PDF', error instanceof Error ? error.message : 'PDF export failed')
      return { saved: false }
    }
  }
  window.print()
  return { saved: false }
}

export interface AwayNotice {
  title: string
  body?: string
  route?: string
  /** How long the job actually took. */
  elapsedMs: number
  /** Below this, say nothing. Default 10s. */
  minMs?: number
}

async function readJsonSafe<T>(response: Response): Promise<T | null> {
  try {
    return await response.json() as T
  }
  catch {
    return null
  }
}

let cachedNativeTray: Promise<boolean> | undefined

function isNativeTraySession(): Promise<boolean> {
  cachedNativeTray ??= fetch('/api/platform', { method: 'POST', cache: 'no-store' })
    .then(async response => (response.ok ? await readJsonSafe<{ nativeTray?: boolean }>(response) : null))
    .then(data => Boolean(data?.nativeTray))
    .catch(() => {
      cachedNativeTray = undefined
      return false
    })
  return cachedNativeTray
}

function currentAppRoute(): string | undefined {
  if (typeof location === 'undefined') return undefined
  const path = location.pathname
  return path && path.startsWith('/app') && path !== '/app/tray' ? path : undefined
}

async function deliverSystemNotification(
  action: 'cleanup-notice' | 'system-notice',
  title: string,
  body: string,
  subtitle?: string,
  options?: { sound?: string, route?: string },
): Promise<boolean> {
  if (nativeWindow.available && typeof BroadcastChannel === 'function') {
    // Craft sends async permission replies to the primary webview. In the
    // direct macOS app that is the tray, even while the dashboard has focus.
    // Wait briefly for an acknowledgement from the tray webview; if it is
    // asleep or not mounted yet, fall back to direct delivery so notifications
    // are never silently dropped.
    if (await isNativeTraySession()) {
      const replyId = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random()}`
      const relayed = await new Promise<boolean>((resolve) => {
        const tray = new BroadcastChannel(TRAY_CHANNEL)
        let settled = false
        const finish = (ok: boolean) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          try { tray.close() }
          catch {}
          resolve(ok)
        }
        const timer = setTimeout(() => finish(false), 350)
        tray.addEventListener?.('message', (event: MessageEvent) => {
          const data = event.data as { action?: string, replyId?: string, delivered?: boolean } | undefined
          if (data?.action === 'notice-ack' && data.replyId === replyId)
            finish(data.delivered === true)
        })
        const payload: Record<string, unknown> = { action, replyId, title, body }
        if (subtitle) payload.subtitle = subtitle
        if (options?.sound) payload.sound = options.sound
        if (options?.route) payload.route = options.route
        tray.postMessage(payload)
      })
      if (relayed) return true
    }
  }
  if (action === 'cleanup-notice')
    return await postCleanupNotice(title, body, subtitle, options)
  return await sendNativeNotice(title, body, subtitle, options)
}

/**
 * Tell the user a long job finished, but only if they looked away.
 */
async function notifyIfAway(options: AwayNotice): Promise<void> {
  if (!shouldNotifyAway({ enabled: readPref('notifyOnFinish'), elapsedMs: options.elapsedMs, minMs: options.minMs, focused: document.hasFocus() }))
    return

  bounceDock('informational')
  await deliverSystemNotification('system-notice', options.title, options.body || '', undefined, {
    route: options.route,
  })
}

/** Completion feedback belongs to Notification Center, even in the foreground. */
async function notifyCleanup(title: string, body: string, subtitle?: string): Promise<void> {
  if (!readPref('notifyOnCleanup')) return
  const route = currentAppRoute()
  await deliverSystemNotification('cleanup-notice', title, body, subtitle, route ? { route } : undefined)
}

export interface NativeNotifyOptions {
  title?: string
  subtitle?: string
  type?: 'success' | 'error' | 'info'
  route?: string
  sound?: string
}

/**
 * Patterns that only narrate an in-progress spinner already visible on screen.
 * Sending those to macOS Notification Center would be noise.
 */
function isTransientProgressMessage(message: string, type: string): boolean {
  if (type !== 'info') return false
  return /^(?:Refreshing|Running|Scanning|Loading|Checking)\b/i.test(message.trim())
}

/**
 * Replace in-app web toasts with real macOS Notification Center notifications.
 */
async function nativeNotify(message: string, options: NativeNotifyOptions | string = {}): Promise<boolean> {
  const text = String(message || '').trim()
  if (!text) return false

  const opts: NativeNotifyOptions = typeof options === 'string'
    ? { type: (options === 'success' || options === 'error' || options === 'info') ? options : 'info' }
    : options
  const type = opts.type || 'info'

  if (isTransientProgressMessage(text, type))
    return false

  if (type === 'success') hapticNotification('success')
  else if (type === 'error') hapticNotification('error')
  else hapticSelection()

  const focused = typeof document !== 'undefined' && typeof document.hasFocus === 'function' ? document.hasFocus() : true
  if (type === 'error' && !focused)
    bounceDock('informational')

  const title = opts.title || (type === 'error' ? 'SystemCleaner Error' : APP_NAME)
  const sound = opts.sound ?? (type === 'error' ? 'Basso' : type === 'info' ? 'silent' : undefined)
  const route = opts.route ?? currentAppRoute()

  let displayText = text
  if (type === 'error') {
    const formatted = formatReadableError(text)
    displayText = formatted.readable
    // Only open the in-app diagnostic / BugHQ card for genuine internal bugs;
    // ordinary operational errors deliver cleanly as native macOS notifications.
    if (formatted.isInternalBug) {
      const reporter = (typeof window !== 'undefined'
        ? (window as unknown as { reportErrorNotice?: (input: { title?: string, message: string, technical?: string, category?: string }) => unknown }).reportErrorNotice
        : undefined)
      if (typeof reporter === 'function') {
        reporter({
          title,
          message: formatted.readable,
          technical: formatted.technical,
          category: opts.subtitle || 'SystemCleaner',
        })
      }
    }
  }

  const delivered = await deliverSystemNotification('system-notice', title, displayText, opts.subtitle, {
    ...(sound ? { sound } : {}),
    ...(route ? { route } : {}),
  })

  if (!delivered && type === 'error' && !nativeWindow.available && typeof window !== 'undefined')
    console.warn(`[SystemCleaner] ${displayText}`)

  return delivered
}

/**
 * Reveal a path in Finder via the local agent first so existence is verified,
 * real errors surface, and Finder is activated cleanly via `/usr/bin/open -R`
 * without relying on the fire-and-forget Craft shell bridge. Falls back to
 * native NSWorkspace (`shell.showInFinder`) when the agent cannot open Finder
 * (e.g. inside the Mac App Store sandbox) and the item was not reported missing.
 */
async function revealPath(targetPath: string): Promise<void> {
  if (!targetPath) return
  let agentError = ''
  let missing = false
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 10_000)
  try {
    const response = await fetch('/api/reveal-in-finder', {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: targetPath }),
      signal: controller.signal,
    })
    const result = await readJsonSafe<{ success?: boolean, error?: string }>(response)
    if (response.ok && result?.success) {
      hapticSelection()
      return
    }
    missing = response.status === 404
    agentError = result?.error || (response.ok ? 'Could not reveal this item' : `Could not reveal this item (HTTP ${response.status})`)
  }
  catch (error) {
    agentError = error instanceof Error && error.name === 'AbortError'
      ? 'Finder took too long to respond'
      : (error instanceof Error ? error.message : 'Could not open Finder')
  }
  finally {
    clearTimeout(timer)
  }

  if (!missing && nativeWindow.available) {
    try {
      await shell.showInFinder(targetPath)
      hapticSelection()
      return
    }
    catch {
      // Fall through to alert with the agent error.
    }
  }

  await nativeAlert('Could not reveal this item', agentError || 'Could not open Finder')
}

/** Open a file or app with its default macOS handler via NSWorkspace. */
async function openNativePath(targetPath: string): Promise<boolean> {
  if (!targetPath) return false
  if (nativeWindow.available) {
    try {
      await shell.openPath(targetPath)
      hapticSelection()
      return true
    }
    catch {
      return false
    }
  }
  await revealPath(targetPath)
  return false
}

/** Open macOS Quick Look (QLPreviewPanel) for one or more file paths. */
function quickLookPath(paths: string | string[], currentIndex = 0, toggle = false): boolean {
  const shown = previewWithQuickLook(paths, currentIndex, toggle)
  if (shown) hapticSelection()
  return shown
}

/** Trigger subtle native Force Touch trackpad feedback. */
function nativeHaptic(kind: 'selection' | 'impact' | 'success' | 'warning' | 'error' = 'selection'): void {
  if (kind === 'selection') hapticSelection()
  else if (kind === 'impact') hapticImpact('medium')
  else hapticNotification(kind)
}

/** Return a compact macOS thermal / Low Power notice, or empty string when nominal. */
async function getMacPowerNotice(): Promise<string> {
  try {
    return formatPowerNotice(await getMacPowerState())
  }
  catch {
    return ''
  }
}

/** Wipe macOS NSPasteboard contents cleanly and announce via native notification. */
async function clearNativeClipboard(): Promise<boolean> {
  const ok = await wipeClipboard()
  if (ok) {
    hapticNotification('success')
    void nativeNotify('Clipboard cleared.', { type: 'info', subtitle: 'Privacy', sound: 'silent' })
  }
  return ok
}

export interface SaveCSVOptions {
  title?: string
  defaultPath?: string
  subtitle?: string
  headers: string[]
  rows: unknown[][]
}

/** Format RFC-4180 CSV and save via macOS NSSavePanel with a native notification. */
async function saveNativeCSV(options: SaveCSVOptions): Promise<{ saved: boolean, path?: string }> {
  const res = await saveNativeFile({
    title: options.title || 'Export CSV',
    defaultPath: options.defaultPath || 'systemcleaner-export.csv',
    buttonLabel: 'Export',
    filters: [{ name: 'CSV Spreadsheet', extensions: ['csv'] }],
    content: formatCsv(options.headers, options.rows),
  })
  if (res.saved) {
    void nativeNotify(
      `Exported ${options.rows.length} ${options.rows.length === 1 ? 'row' : 'rows'} to CSV.`,
      { type: 'success', subtitle: options.subtitle || 'Export' },
    )
  }
  return res
}

/** Relaunch the native desktop bundle cleanly (e.g. after toggling Full Disk Access). */
function relaunchNativeApp(): boolean {
  hapticSelection()
  return relaunchApp()
}

/** Open macOS System Settings directly from the native bridge. */
function openMacSystemSettings(): boolean {
  hapticSelection()
  if (openSysPrefs()) return true
  void shell.openExternal('x-apple.systempreferences:').catch(() => {})
  return false
}

/** Open macOS Network Settings directly from the native bridge. */
function openMacNetworkSettings(): boolean {
  hapticSelection()
  if (openNetPrefs()) return true
  void shell.openExternal('x-apple.systempreferences:com.apple.Network-Settings.extension').catch(() => {})
  return false
}

declare global {
  interface Window {
    revealPath: typeof revealPath
    openNativePath: typeof openNativePath
    quickLookPath: typeof quickLookPath
    nativeHaptic: typeof nativeHaptic
    saveNativeFile: typeof saveNativeFile
    saveNativePDF: typeof saveNativePDF
    saveNativeCSV: typeof saveNativeCSV
    getMacPowerNotice: typeof getMacPowerNotice
    clearNativeClipboard: typeof clearNativeClipboard
    relaunchNativeApp: typeof relaunchNativeApp
    openMacSystemSettings: typeof openMacSystemSettings
    openMacNetworkSettings: typeof openMacNetworkSettings
    nativeConfirm: typeof nativeConfirm
    nativeAlert: typeof nativeAlert
    nativeCopy: typeof nativeCopy
    nativeChooseFolder: typeof nativeChooseFolder
    nativeChooseItems: typeof nativeChooseItems
    nativeNotify: typeof nativeNotify
    notifyIfAway: typeof notifyIfAway
    notifyCleanup: typeof notifyCleanup
  }
}

window.revealPath = revealPath
window.openNativePath = openNativePath
window.quickLookPath = quickLookPath
window.nativeHaptic = nativeHaptic
window.saveNativeFile = saveNativeFile
window.saveNativePDF = saveNativePDF
window.saveNativeCSV = saveNativeCSV
window.getMacPowerNotice = getMacPowerNotice
window.clearNativeClipboard = clearNativeClipboard
window.relaunchNativeApp = relaunchNativeApp
window.openMacSystemSettings = openMacSystemSettings
window.openMacNetworkSettings = openMacNetworkSettings
window.nativeConfirm = nativeConfirm
window.nativeAlert = nativeAlert
window.nativeCopy = nativeCopy
window.nativeChooseFolder = nativeChooseFolder
window.nativeChooseItems = nativeChooseItems
window.nativeNotify = nativeNotify
window.notifyIfAway = notifyIfAway
window.notifyCleanup = notifyCleanup
