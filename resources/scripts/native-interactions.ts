/**
 * Native macOS desktop interactions across every screen in SystemCleaner:
 *
 * - Right-click NSMenu context menus on files, folders, apps, startup items,
 *   browser extensions, and running processes (`contextMenu.pick`).
 * - Spacebar Quick Look (`QLPreviewPanel`), including multi-item group
 *   navigation on Similar Images and Duplicates.
 * - Finder drag-in (`craft:fileDrop`) to scan dropped folders, queue files
 *   for Secure Erase, or inspect dropped `.app` bundles, plus native drag-out
 *   (`dragOut`) to drag files straight into Finder or other Mac apps.
 * - Standard macOS shortcuts: ⌘[ / ⌘] for Back/Forward and ⌘F to focus the
 *   active screen's filter/search field.
 * - Clickable Notification Center banners (`craft:notification:click`) that
 *   bring the right screen forward.
 */
import { contextMenu, dragOut, isDragOutAvailable, nativeWindow, printing, shell } from '@stacksjs/desktop/browser'
import type { ContextMenuItem } from '@stacksjs/desktop/browser'
import { openSettings } from '../lib/app-windows'
import { setColorMode } from '../lib/appearance'
import { resolveNotificationRoute } from '../lib/cleanup-notifications'
import { closeQuickLook, createSwipeNavigator, describeDropTarget, hapticSelection, isQuickLookAvailable, onFileDrop, onNotificationClick, onTrackpadSwipe, previewWithQuickLook } from '../lib/native-bridge'
import { filterPaletteItems, paletteItemsFor, shortcutGroupsFor } from '../lib/native-palette'
import { hasPrimaryModifier, isMacClient, platformTerms } from '../lib/platform-ui'
import type { PaletteItem } from '../lib/native-palette'
import { SETTINGS_PATH } from '../lib/sections'
import { installShiftClickSelection } from '../lib/table-selection'

let lastHoveredPathEl: HTMLElement | null = null
let focusedRowEl: HTMLElement | null = null

function clearFocusedRow(): void {
  if (focusedRowEl) {
    focusedRowEl.removeAttribute('data-native-focused')
    focusedRowEl = null
  }
}

function setFocusedRow(el: HTMLElement | null): void {
  if (focusedRowEl && focusedRowEl !== el)
    focusedRowEl.removeAttribute('data-native-focused')
  focusedRowEl = el
  if (el) {
    el.setAttribute('data-native-focused', 'true')
  }
}

/** Every element the arrow keys can step through. */
const ROW_SELECTOR = 'main [data-native-path], main [data-native-process]'
/** Marks a row whose `tabindex` is ours to move, not the template's. */
const ROVING_ATTR = 'data-native-roving'

function visibleRows(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(ROW_SELECTOR)).filter(row => row.offsetParent !== null)
}

function rowOf(target: EventTarget | null): HTMLElement | null {
  return target instanceof Element ? target.closest<HTMLElement>(ROW_SELECTOR) : null
}

/**
 * Make the list one Tab stop: the current row is reachable, the rest are only
 * focusable by script. Rows whose template sets its own `tabindex` keep it.
 *
 * Run just before focus can move (Tab, a press on a row, an arrow) instead of
 * from an observer, because these tables re-render on every scan and poll.
 */
function syncRowTabStops(current: HTMLElement | null): void {
  const rows = visibleRows().filter((row) => {
    if (row.hasAttribute(ROVING_ATTR)) return true
    if (row.hasAttribute('tabindex') || row.matches('a[href], button')) return false
    row.setAttribute(ROVING_ATTR, '')
    return true
  })
  const stop = current && rows.includes(current)
    ? current
    : rows.find(row => row.getAttribute('tabindex') === '0') ?? rows[0]
  for (const row of rows) {
    const value = row === stop ? '0' : '-1'
    if (row.getAttribute('tabindex') !== value) row.setAttribute('tabindex', value)
  }
}

/** Controls that use the arrow keys themselves. A checkbox does not. */
function usesArrowKeys(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return Boolean(target.closest('input:not([type="checkbox"]), textarea, select, [contenteditable="true"], [role="menu"], [role="listbox"], [role="slider"]'))
}

function activePathTarget(): HTMLElement | null {
  if (focusedRowEl?.isConnected && focusedRowEl.hasAttribute('data-native-path'))
    return focusedRowEl
  if (document.activeElement instanceof HTMLElement) {
    const el = document.activeElement.closest<HTMLElement>('[data-native-path]')
    if (el) return el
  }
  return lastHoveredPathEl?.isConnected ? lastHoveredPathEl : null
}

function navigateTo(href: string): void {
  if (!href) return
  if (href === 'settings:software-update') {
    void openSettings('software-update')
    return
  }
  if (location.pathname.replace(/\/$/, '') === href) return
  const router = (window as { stxRouter?: { navigate?: (url: string) => unknown } }).stxRouter
  if (typeof router?.navigate === 'function') {
    void router.navigate(href)
    return
  }
  const link = document.querySelector<HTMLAnchorElement>(`[data-rail-item][href="${href}"], a[data-stx-link][href="${href}"]`)
  if (link) link.click()
  else location.href = href
}

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return Boolean(target.closest('input, textarea, select, [contenteditable="true"]'))
}

function isInteractiveControl(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return Boolean(target.closest('button, a, input, textarea, select, summary, [role="button"], [contenteditable="true"]'))
}

function collectQuickLookTargets(el: HTMLElement): { paths: string[], index: number } {
  const path = el.getAttribute('data-native-path') || ''
  if (!path) return { paths: [], index: 0 }
  const group = el.closest('[data-native-quicklook-group]')
  if (!group) return { paths: [path], index: 0 }
  const nodes = Array.from(group.querySelectorAll<HTMLElement>('[data-native-path][data-native-quicklook]'))
  const paths = nodes.map(node => node.getAttribute('data-native-path') || '').filter(Boolean)
  const index = Math.max(0, paths.indexOf(path))
  return paths.length ? { paths, index } : { paths: [path], index: 0 }
}

async function safePickContextMenu(options: Parameters<typeof contextMenu.pick>[0]): Promise<string | null> {
  try {
    return await contextMenu.pick(options)
  }
  catch {
    return null
  }
}

async function openPathContextMenu(el: HTMLElement, x: number, y: number): Promise<boolean> {
  if (!contextMenu.available()) return false
  const targetPath = el.getAttribute('data-native-path') || ''
  if (!targetPath) return false

  const allowQuickLook = el.hasAttribute('data-native-quicklook') && isQuickLookAvailable()
  const allowOpen = el.getAttribute('data-native-open') !== '0'
  const bundleId = el.getAttribute('data-native-bundle-id') || ''
  const protectBtn = el.querySelector<HTMLButtonElement>('[data-native-protect-trigger]')
  const isProtected = el.getAttribute('data-native-protected') === 'true'

  const items: ContextMenuItem[] = []
  if (allowQuickLook)
    items.push({ id: 'ql', title: 'Quick Look', icon: 'eye' })
  items.push({ id: 'reveal', title: platformTerms().revealLabel, icon: 'folder' })
  if (allowOpen)
    items.push({ id: 'open', title: targetPath.endsWith('.app') ? 'Open Application' : 'Open', icon: 'arrow.up.forward.app' })
  items.push({ separator: true })
  items.push({ id: 'copy-path', title: 'Copy Path', icon: 'doc.on.doc' })
  if (bundleId)
    items.push({ id: 'copy-bundle', title: 'Copy Bundle ID', icon: 'tag' })
  if (protectBtn) {
    items.push({ separator: true })
    items.push({
      id: 'toggle-protect',
      title: isProtected ? 'Remove Protection' : 'Protect from Cleaning',
      icon: isProtected ? 'lock.open' : 'lock',
    })
  }

  const picked = await safePickContextMenu({ targetId: targetPath, x, y, items })
  if (!picked) return true

  if (picked === 'ql') {
    const { paths, index } = collectQuickLookTargets(el)
    previewWithQuickLook(paths, index, false)
  }
  else if (picked === 'reveal') {
    void window.revealPath(targetPath)
  }
  else if (picked === 'open') {
    void window.openNativePath(targetPath)
  }
  else if (picked === 'copy-path') {
    const ok = await window.nativeCopy(targetPath)
    if (ok) void window.nativeNotify('Path copied to clipboard', { type: 'info', subtitle: 'Clipboard', sound: 'silent' })
  }
  else if (picked === 'copy-bundle' && bundleId) {
    const ok = await window.nativeCopy(bundleId)
    if (ok) void window.nativeNotify(`Copied ${bundleId}`, { type: 'info', subtitle: 'Clipboard', sound: 'silent' })
  }
  else if (picked === 'toggle-protect') {
    protectBtn?.click()
  }
  return true
}

async function openProcessContextMenu(el: HTMLElement, x: number, y: number): Promise<boolean> {
  if (!contextMenu.available()) return false
  const pid = el.getAttribute('data-pid') || ''
  const name = el.getAttribute('data-name') || 'Process'
  const command = el.getAttribute('data-command') || ''
  const isSystem = el.getAttribute('data-system') === 'true'
  const killBtn = el.querySelector<HTMLButtonElement>('[data-native-kill-trigger]')

  const items: ContextMenuItem[] = [
    { id: 'copy-cmd', title: command === name ? 'Copy Process Name' : 'Copy Command', icon: 'doc.on.doc', disabled: !command },
    { id: 'copy-pid', title: `Copy PID (${pid})`, icon: 'number', disabled: !pid },
  ]
  if (location.pathname.replace(/\/$/, '') === '/app/monitor') {
    items.push({ separator: true })
    items.push({ id: 'open-processes', title: 'Open in Processes', icon: 'chart.bar' })
  }
  if (!isSystem && killBtn) {
    items.push({ separator: true })
    items.push({ id: 'kill', title: `Force Quit ${name}…`, icon: 'xmark.circle' })
  }

  const picked = await safePickContextMenu({ targetId: `pid:${pid}`, x, y, items })
  if (!picked) return true

  if (picked === 'copy-cmd' && command) {
    await window.nativeCopy(command)
  }
  else if (picked === 'copy-pid' && pid) {
    await window.nativeCopy(pid)
  }
  else if (picked === 'open-processes') {
    navigateTo('/app/processes')
  }
  else if (picked === 'kill') {
    killBtn?.click()
  }
  return true
}

async function openUpdateContextMenu(el: HTMLElement, x: number, y: number): Promise<boolean> {
  if (!contextMenu.available()) return false
  const name = el.getAttribute('data-update-name') || ''
  const cmd = el.getAttribute('data-update-cmd') || ''
  const trigger = el.querySelector<HTMLButtonElement>('[data-native-update-trigger]')
  if (!name && !cmd) return false

  const items: ContextMenuItem[] = []
  if (trigger && !trigger.disabled)
    items.push({ id: 'update', title: `Update ${name}`, icon: 'arrow.down.circle' })
  if (cmd)
    items.push({ id: 'copy-cmd', title: 'Copy Upgrade Command', icon: 'terminal' })
  if (name)
    items.push({ id: 'copy-name', title: 'Copy Package Name', icon: 'doc.on.doc' })

  const picked = await safePickContextMenu({ targetId: `upd:${name}`, x, y, items })
  if (!picked) return true
  if (picked === 'update') {
    trigger?.click()
  }
  else if (picked === 'copy-cmd' && cmd) {
    const ok = await window.nativeCopy(cmd)
    if (ok) void window.nativeNotify(`Copied "${cmd}"`, { type: 'info', subtitle: 'Clipboard', sound: 'silent' })
  }
  else if (picked === 'copy-name' && name) {
    const ok = await window.nativeCopy(name)
    if (ok) void window.nativeNotify(`Copied ${name}`, { type: 'info', subtitle: 'Clipboard', sound: 'silent' })
  }
  return true
}

async function openDomainContextMenu(el: HTMLElement, x: number, y: number): Promise<boolean> {
  if (!contextMenu.available()) return false
  const domain = el.getAttribute('data-native-domain') || ''
  const removeBtn = el.querySelector<HTMLButtonElement>('[data-native-remove-domain]')
  if (!domain) return false

  const items: ContextMenuItem[] = [
    { id: 'copy-domain', title: 'Copy Domain', icon: 'doc.on.doc' },
    { id: 'open-site', title: `Open https://${domain}`, icon: 'safari' },
  ]
  if (removeBtn) {
    items.push({ separator: true })
    items.push({ id: 'remove-domain', title: `Stop Keeping ${domain}`, icon: 'trash' })
  }

  const picked = await safePickContextMenu({ targetId: `domain:${domain}`, x, y, items })
  if (!picked) return true
  if (picked === 'copy-domain') {
    const ok = await window.nativeCopy(domain)
    if (ok) void window.nativeNotify(`Copied ${domain}`, { type: 'info', subtitle: 'Clipboard', sound: 'silent' })
  }
  else if (picked === 'open-site') {
    void shell.openExternal(`https://${domain}`).catch(() => {})
  }
  else if (picked === 'remove-domain') {
    removeBtn?.click()
  }
  return true
}

/** Run `use` once the screen just navigated to has drawn, or give up quietly. */
function whenOnScreen<T>(find: () => T | null, use: (found: T) => void, triesLeft = 40): void {
  const found = find()
  if (found) use(found)
  else if (triesLeft > 0) setTimeout(() => whenOnScreen(find, use, triesLeft - 1), 100)
}

type PageScope = HTMLElement & { __stx_execute: (statement: string) => void }

function applicationsPage(): PageScope | null {
  const page = document.querySelector<HTMLElement>('[data-applications-page]') as PageScope | null
  return typeof page?.__stx_execute === 'function' ? page : null
}

function reviewDroppedApp(page: PageScope, appPath: string): void {
  (window as unknown as { __droppedAppPath?: string }).__droppedAppPath = appPath
  page.__stx_execute('reviewPath(window.__droppedAppPath)')
}

function handleDroppedPaths(paths: string[]): void {
  if (!paths.length) return
  const first = paths[0]
  const route = location.pathname.replace(/\/$/, '')

  if (route === '/app/disk') {
    hapticSelection()
    void window.scanSessions?.start('tree', { path: first })
    return
  }
  if (route === '/app/large-files') {
    hapticSelection()
    void window.scanSessions?.start('large-files', { path: first })
    return
  }
  if (route === '/app/duplicates') {
    hapticSelection()
    void window.scanSessions?.start('duplicates', { path: first })
    return
  }
  if (route === '/app/similar') {
    hapticSelection()
    void window.scanSessions?.start('similar', { path: first })
    return
  }
  if (route === '/app/maintenance') {
    const scope = document.querySelector<HTMLElement>('[data-maintenance-page]')
    const host = window as unknown as { __droppedShredPaths?: string[] }
    const exec = (scope as unknown as { __stx_execute?: (stmt: string) => void } | null)?.__stx_execute
    if (typeof exec === 'function') {
      host.__droppedShredPaths = paths
      exec.call(scope, 'addShredTargets(window.__droppedShredPaths)')
      hapticSelection()
      void window.nativeNotify(
        paths.length === 1 ? 'Added 1 item to Secure Erase.' : `Added ${paths.length} items to Secure Erase.`,
        { type: 'info', subtitle: 'Secure Erase', sound: 'silent' },
      )
      return
    }
  }
  if (route === '/app/applications' && first.endsWith('.app')) {
    const page = applicationsPage()
    if (page) {
      reviewDroppedApp(page, first)
      hapticSelection()
      return
    }
  }

  if (first.endsWith('.app')) {
    navigateTo('/app/applications')
    whenOnScreen(applicationsPage, page => reviewDroppedApp(page, first))
  }
  else {
    navigateTo('/app/disk')
    setTimeout(() => {
      void window.scanSessions?.start('tree', { path: first })
    }, 150)
  }
}

function wire(): void {
  // Double-clicking a photo thumbnail or file row opens macOS Quick Look
  // (and compares the whole group on Similar Images and Duplicates).
  document.addEventListener('dblclick', (event) => {
    if (!isQuickLookAvailable()) return
    if (isInteractiveControl(event.target)) return
    const target = event.target instanceof Element
      ? event.target.closest<HTMLElement>('[data-native-path][data-native-quicklook]')
      : null
    if (!target) return
    const { paths, index } = collectQuickLookTargets(target)
    if (paths.length) {
      event.preventDefault()
      previewWithQuickLook(paths, index, false)
      hapticSelection()
    }
  })

  // Track hovered Quick Look row so Spacebar previews immediately like Finder.
  document.addEventListener('pointerover', (event) => {
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-native-path][data-native-quicklook]') : null
    if (target) lastHoveredPathEl = target
  }, { passive: true })

  // Native right-click NSMenu on rows/cards across the app.
  document.addEventListener('contextmenu', (event) => {
    const target = event.target
    if (!(target instanceof Element)) return
    if (isEditable(target)) return

    // Disk Usage sunburst segments manage their own context menu in disk-panel.js.
    if (target.closest('.segment')) return

    const processRow = target.closest<HTMLElement>('[data-native-process]')
    if (processRow && contextMenu.available()) {
      event.preventDefault()
      void openProcessContextMenu(processRow, event.clientX, event.clientY)
      return
    }

    const updateRow = target.closest<HTMLElement>('[data-native-update]')
    if (updateRow && contextMenu.available()) {
      event.preventDefault()
      void openUpdateContextMenu(updateRow, event.clientX, event.clientY)
      return
    }

    const domainChip = target.closest<HTMLElement>('[data-native-domain]')
    if (domainChip && contextMenu.available()) {
      event.preventDefault()
      void openDomainContextMenu(domainChip, event.clientX, event.clientY)
      return
    }

    const pathEl = target.closest<HTMLElement>('[data-native-path]')
    if (pathEl && contextMenu.available()) {
      event.preventDefault()
      void openPathContextMenu(pathEl, event.clientX, event.clientY)
    }
  })

  // Native Finder drag-out for file rows/cards marked draggable.
  document.addEventListener('dragstart', (event) => {
    if (!isDragOutAvailable()) return
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-native-path][data-native-draggable]') : null
    if (!target) return
    const filePath = target.getAttribute('data-native-path')
    if (!filePath) return
    event.preventDefault()
    void dragOut(filePath, { event }).catch(() => {})
  })

  // Keyboard shortcuts: ⌘K (Command Palette), ⌘/ (Shortcuts), Space (Quick Look),
  // ⌘[ / ⌘] (Back/Forward), ⌘F (Search), ⌘A (Select All), ⌘⌫ (Delete), ⌘⇧⌫ (Empty Trash).
  const paletteBackdrop = document.querySelector<HTMLElement>('[data-native-palette-backdrop]')
  const paletteInput = document.querySelector<HTMLInputElement>('[data-native-palette-input]')
  const paletteList = document.querySelector<HTMLElement>('[data-native-palette-list]')
  const shortcutsBackdrop = document.querySelector<HTMLElement>('[data-native-shortcuts-backdrop]')
  const shortcutsGrid = document.querySelector<HTMLElement>('[data-native-shortcuts-grid]')
  const shortcutsClose = document.querySelector<HTMLButtonElement>('[data-native-shortcuts-close]')

  let paletteMatches: PaletteItem[] = []
  let paletteIndex = 0

  // The palette is a combobox: focus stays in the field, and the highlighted
  // option is announced through `aria-activedescendant`.
  if (paletteList) {
    paletteList.id ||= 'native-palette-list'
    paletteList.setAttribute('role', 'listbox')
    paletteList.setAttribute('aria-label', 'Screens and actions')
  }
  if (paletteInput) {
    paletteInput.setAttribute('role', 'combobox')
    paletteInput.setAttribute('aria-label', 'Search screens and actions')
    paletteInput.setAttribute('aria-autocomplete', 'list')
    paletteInput.setAttribute('aria-haspopup', 'listbox')
    paletteInput.setAttribute('aria-expanded', 'false')
    if (paletteList) paletteInput.setAttribute('aria-controls', paletteList.id)
  }

  // One sheet is open at a time. While it is, everything behind it is inert
  // and focus returns to where it was once the sheet closes.
  let openSheet: HTMLElement | null = null
  let sheetReturnFocus: HTMLElement | null = null
  let sheetInerted: Element[] = []

  function showSheet(sheet: HTMLElement, initialFocus: HTMLElement | null): void {
    if (openSheet !== sheet) {
      sheetReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
      openSheet = sheet
      sheet.setAttribute('role', 'dialog')
      sheet.setAttribute('aria-modal', 'true')
      for (let el: Element = sheet; el.parentElement && el !== document.body; el = el.parentElement) {
        for (const sibling of Array.from(el.parentElement.children)) {
          if (sibling === el || sibling.hasAttribute('inert')) continue
          sibling.setAttribute('inert', '')
          sheetInerted.push(sibling)
        }
      }
    }
    sheet.hidden = false
    initialFocus?.focus()
  }

  function hideSheet(sheet: HTMLElement | null): void {
    if (!sheet) return
    sheet.hidden = true
    if (openSheet !== sheet) return
    openSheet = null
    for (const el of sheetInerted) el.removeAttribute('inert')
    sheetInerted = []
    const target = sheetReturnFocus
    sheetReturnFocus = null
    if (target?.isConnected && target !== document.body) target.focus()
    else if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  }

  /** Keep Tab inside the open sheet, wrapping at both ends. */
  function cycleSheetFocus(sheet: HTMLElement, backwards: boolean): void {
    const stops = Array.from(sheet.querySelectorAll<HTMLElement>('input, button, [tabindex="0"]'))
      .filter(el => el.getAttribute('tabindex') !== '-1' && !el.hasAttribute('disabled'))
    if (!stops.length) return
    const at = stops.findIndex(el => el === document.activeElement)
    const next = at === -1
      ? (backwards ? stops.length - 1 : 0)
      : (at + (backwards ? -1 : 1) + stops.length) % stops.length
    stops[next].focus()
  }

  function closeShortcuts(): void {
    hideSheet(shortcutsBackdrop)
  }

  function openShortcuts(): void {
    closePalette()
    if (!shortcutsBackdrop || !shortcutsGrid) return
    if (!shortcutsGrid.childElementCount) {
      for (const group of shortcutGroupsFor()) {
        const section = document.createElement('section')
        section.className = 'native-shortcuts-group'
        const heading = document.createElement('h3')
        heading.textContent = group.title
        section.appendChild(heading)
        for (const item of group.items) {
          const row = document.createElement('div')
          row.className = 'native-shortcuts-item'
          const label = document.createElement('span')
          label.textContent = item.label
          const kbd = document.createElement('span')
          kbd.className = 'native-palette-kbd'
          kbd.textContent = item.keys
          row.append(label, kbd)
          section.appendChild(row)
        }
        shortcutsGrid.appendChild(section)
      }
      // A Tab stop, so the list can be scrolled from the keyboard.
      shortcutsGrid.setAttribute('role', 'group')
      shortcutsGrid.setAttribute('aria-label', 'Shortcut list')
      shortcutsGrid.setAttribute('tabindex', '0')
    }
    showSheet(shortcutsBackdrop, shortcutsClose)
    hapticSelection()
  }

  function closePalette(): void {
    hideSheet(paletteBackdrop)
    paletteInput?.setAttribute('aria-expanded', 'false')
    paletteInput?.removeAttribute('aria-activedescendant')
  }

  function runPaletteItem(item: PaletteItem): void {
    closePalette()
    hapticSelection()
    if (item.settingsPane) {
      void openSettings(item.settingsPane)
      return
    }
    if (item.href) {
      if (item.href === SETTINGS_PATH) {
        void openSettings()
        return
      }
      navigateTo(item.href)
      return
    }
    if (item.action === 'rescan') {
      window.dispatchEvent(new CustomEvent('systemcleaner:menu-command', { detail: { action: 'rescan' } }))
      return
    }
    if (item.action === 'empty-trash') {
      const trigger = document.querySelector<HTMLButtonElement>('[data-native-empty-trash]')
      if (trigger && trigger.offsetParent !== null) {
        trigger.click()
      }
      else {
        navigateTo('/app/cleanup')
        whenOnScreen(() => document.querySelector<HTMLButtonElement>('[data-native-empty-trash]'), button => button.click())
      }
      return
    }
    if (item.action === 'clear-clipboard') {
      void window.clearNativeClipboard()
      return
    }
    if (item.action === 'export-pdf') {
      void window.saveNativePDF({ title: 'Export Screen as PDF', defaultPath: `systemcleaner-${location.pathname.replace(/^\/app\/?/, '') || 'overview'}.pdf` })
      return
    }
    if (item.action === 'print') {
      void printing.print().catch(() => window.print())
      return
    }
    if (item.action === 'toggle-float') {
      window.dispatchEvent(new CustomEvent('systemcleaner:menu-command', { detail: { action: 'float' } }))
      return
    }
    if (item.action === 'center-window') {
      window.dispatchEvent(new CustomEvent('systemcleaner:menu-command', { detail: { action: 'center' } }))
      return
    }
    if (item.action === 'toggle-sidebar') {
      window.dispatchEvent(new CustomEvent('systemcleaner:menu-command', { detail: { action: 'sidebar' } }))
      return
    }
    if (item.action === 'check-updates') {
      void openSettings('software-update')
      return
    }
    if (item.action === 'theme-light') {
      setColorMode('light')
      return
    }
    if (item.action === 'theme-dark') {
      setColorMode('dark')
      return
    }
    if (item.action === 'theme-system') {
      setColorMode('system')
      return
    }
    if (item.action === 'system-settings') {
      if (isMacClient()) window.openMacSystemSettings()
      else void shell.openExternal('ms-settings:').catch(() => {})
      return
    }
    if (item.action === 'privacy-settings') {
      void fetch('/api/open-privacy-settings', { method: 'POST' })
      return
    }
    if (item.action === 'network-settings') {
      if (isMacClient()) window.openMacNetworkSettings()
      else void shell.openExternal('ms-settings:network').catch(() => {})
      return
    }
    if (item.action === 'copy-specs') {
      void fetch('/api/dashboard-stats', { method: 'POST', cache: 'no-store' })
        .then(r => r.json())
        .then(async (d: { hostname?: string, macosVersion?: string, cpuLabel?: string, cpuCores?: number, totalMemGB?: string, diskUsed?: string, diskTotal?: string, diskAvail?: string }) => {
          const mac = isMacClient()
          const lines = [
            `Computer: ${d.hostname || 'Unknown'}`,
            `${mac ? 'macOS' : 'OS'}: ${d.macosVersion || 'Unknown'}`,
            `${mac ? 'Chip' : 'CPU'}: ${d.cpuLabel || 'Unknown'}${d.cpuCores ? ` (${d.cpuCores} cores)` : ''}`,
            `Memory: ${d.totalMemGB ? `${d.totalMemGB} GB` : 'Unknown'}`,
            `Storage: ${d.diskUsed && d.diskTotal ? `${d.diskUsed} / ${d.diskTotal} (${d.diskAvail || '?'} free)` : 'Unknown'}`,
          ].join('\n')
          const ok = await window.nativeCopy(lines)
          if (ok) void window.nativeNotify('System specs copied to clipboard.', { type: 'success', subtitle: 'System', sound: 'silent' })
        })
        .catch(() => {
          void window.nativeNotify('Could not read system specs.', { type: 'error', subtitle: 'System' })
        })
      return
    }
    if (item.action === 'relaunch') {
      window.relaunchNativeApp()
      return
    }
    if (item.action === 'open-shortcuts') {
      openShortcuts()
    }
  }

  function paletteOptionId(idx: number): string {
    return `native-palette-option-${idx}`
  }

  function markPaletteOption(): void {
    if (!paletteList) return
    Array.from(paletteList.children).forEach((child, idx) => {
      child.setAttribute('aria-selected', idx === paletteIndex ? 'true' : 'false')
    })
    paletteInput?.setAttribute('aria-activedescendant', paletteOptionId(paletteIndex))
  }

  function renderPaletteList(): void {
    if (!paletteList) return
    paletteList.textContent = ''
    paletteInput?.setAttribute('aria-expanded', 'true')
    if (paletteMatches.length === 0) {
      // A disabled option, so the empty result is announced like any other.
      const empty = document.createElement('div')
      empty.id = paletteOptionId(0)
      empty.className = 'native-palette-empty'
      empty.setAttribute('role', 'option')
      empty.setAttribute('aria-disabled', 'true')
      empty.setAttribute('aria-selected', 'false')
      paletteInput?.setAttribute('aria-activedescendant', empty.id)
      empty.textContent = 'No matching screens or actions.'
      paletteList.appendChild(empty)
      return
    }
    paletteIndex = Math.max(0, Math.min(paletteIndex, paletteMatches.length - 1))
    paletteMatches.forEach((item, idx) => {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'native-palette-row'
      btn.id = paletteOptionId(idx)
      btn.setAttribute('tabindex', '-1')
      btn.setAttribute('role', 'option')
      const ico = document.createElement('span')
      ico.className = `native-palette-ico ${item.icon}`
      ico.setAttribute('aria-hidden', 'true')
      const copy = document.createElement('span')
      copy.className = 'native-palette-copy'
      const label = document.createElement('span')
      label.className = 'native-palette-label'
      label.textContent = item.label
      const desc = document.createElement('span')
      desc.className = 'native-palette-desc'
      desc.textContent = `${item.category} · ${item.description}`
      copy.append(label, desc)
      btn.append(ico, copy)
      if (item.shortcut) {
        const kbd = document.createElement('span')
        kbd.className = 'native-palette-kbd'
        kbd.textContent = item.shortcut
        btn.appendChild(kbd)
      }
      btn.addEventListener('mouseenter', () => {
        if (paletteIndex === idx) return
        paletteIndex = idx
        markPaletteOption()
      })
      // Focus belongs to the field, also while an option is being pressed.
      btn.addEventListener('mousedown', event => event.preventDefault())
      btn.addEventListener('click', () => runPaletteItem(item))
      paletteList.appendChild(btn)
    })
    markPaletteOption()
    paletteList.children[paletteIndex]?.scrollIntoView({ block: 'nearest' })
  }

  function openPalette(): void {
    closeShortcuts()
    if (!paletteBackdrop || !paletteInput) return
    paletteInput.value = ''
    paletteMatches = filterPaletteItems('', paletteItemsFor())
    paletteIndex = 0
    renderPaletteList()
    showSheet(paletteBackdrop, paletteInput)
    hapticSelection()
  }

  paletteInput?.addEventListener('input', () => {
    paletteMatches = filterPaletteItems(paletteInput.value, paletteItemsFor())
    paletteIndex = 0
    renderPaletteList()
  })

  function onPaletteKey(event: KeyboardEvent): void {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (paletteMatches.length > 0) {
        const step = event.key === 'ArrowDown' ? 1 : -1
        paletteIndex = (paletteIndex + step + paletteMatches.length) % paletteMatches.length
        renderPaletteList()
        hapticSelection()
      }
    }
    else if (event.key === 'Enter') {
      event.preventDefault()
      const selected = paletteMatches[paletteIndex]
      if (selected) runPaletteItem(selected)
    }
  }

  // An open sheet owns the keyboard. Captured on the window, ahead of every
  // other listener, so a shortcut such as ⌘⌫ cannot reach the screen behind:
  // Disk Usage and the sidebar each listen for keys of their own.
  window.addEventListener('keydown', (event) => {
    if (!openSheet) return
    event.stopImmediatePropagation()
    if (event.isComposing) return

    const commandOnly = hasPrimaryModifier(event) && !event.altKey && !event.shiftKey
    if (event.key === 'Escape') {
      event.preventDefault()
      if (openSheet === paletteBackdrop) closePalette()
      else closeShortcuts()
    }
    else if (event.key === 'Tab') {
      event.preventDefault()
      cycleSheetFocus(openSheet, event.shiftKey)
    }
    else if (commandOnly && (event.key === 'k' || event.key === 'K')) {
      event.preventDefault()
      if (openSheet === paletteBackdrop) closePalette()
      else openPalette()
    }
    else if (commandOnly && (event.key === '/' || event.key === '?')) {
      event.preventDefault()
      if (openSheet === shortcutsBackdrop) closeShortcuts()
      else openShortcuts()
    }
    else if (openSheet === paletteBackdrop) {
      onPaletteKey(event)
    }
  }, true)

  paletteBackdrop?.addEventListener('click', (event) => {
    if (event.target === paletteBackdrop) closePalette()
  })
  shortcutsBackdrop?.addEventListener('click', (event) => {
    if (event.target === shortcutsBackdrop) closeShortcuts()
  })
  shortcutsClose?.addEventListener('click', closeShortcuts)
  document.addEventListener('click', (event) => {
    const trigger = event.target instanceof Element ? event.target.closest('[data-open-palette]') : null
    if (trigger) {
      event.preventDefault()
      openPalette()
    }
  })
  window.addEventListener('systemcleaner:open-palette', openPalette)
  window.addEventListener('systemcleaner:open-shortcuts', openShortcuts)

  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.isComposing) return

    if (hasPrimaryModifier(event) && !event.altKey && !event.shiftKey) {
      if (event.key === 'k' || event.key === 'K') {
        event.preventDefault()
        openPalette()
        return
      }
      if (event.key === '/' || event.key === '?') {
        event.preventDefault()
        openShortcuts()
        return
      }
      if (event.key === '[') {
        event.preventDefault()
        hapticSelection()
        history.back()
        return
      }
      if (event.key === ']') {
        event.preventDefault()
        hapticSelection()
        history.forward()
        return
      }
      if ((event.key === 'a' || event.key === 'A') && !isEditable(event.target)) {
        const trigger = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-native-select-all]'))
          .find(btn => !btn.disabled && btn.offsetParent !== null)
        if (trigger) {
          event.preventDefault()
          hapticSelection()
          trigger.click()
          return
        }
      }
      if (event.key === 'Backspace' && !isEditable(event.target)) {
        const trigger = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-native-delete-action]'))
          .find(btn => !btn.disabled && btn.offsetParent !== null)
        if (trigger) {
          event.preventDefault()
          trigger.click()
          return
        }
      }
      if (event.key === 'w' || event.key === 'W') {
        if (nativeWindow.available) {
          event.preventDefault()
          void nativeWindow.close().catch(() => {})
          return
        }
      }
      if (event.key === 'f' || event.key === 'F') {
        const candidates = Array.from(document.querySelectorAll<HTMLInputElement>(
          'main input[type="search"], main input[placeholder*="Filter" i], main input[placeholder*="Search" i]',
        ))
        const search = candidates.find(el => !el.disabled && el.offsetParent !== null)
        if (search) {
          event.preventDefault()
          search.focus()
          search.select()
          return
        }
      }
    }

    // Finder's ⌘⌥C / Windows Ctrl+Alt+C (Copy Pathname) on the focused or hovered file/app row.
    if (hasPrimaryModifier(event) && event.altKey && !event.shiftKey && (event.key === 'c' || event.key === 'C') && !isEditable(event.target)) {
      const target = activePathTarget()
      const filePath = target?.getAttribute('data-native-path')
      if (filePath) {
        event.preventDefault()
        void window.nativeCopy(filePath).then((ok) => {
          if (ok) void window.nativeNotify('Path copied to clipboard', { type: 'info', subtitle: 'Clipboard', sound: 'silent' })
        })
        return
      }
    }

    // Finder's ⌘⇧R / Windows Ctrl+Shift+R (Reveal in file manager) on the focused or hovered file/app row.
    if (hasPrimaryModifier(event) && event.shiftKey && !event.altKey && (event.key === 'r' || event.key === 'R') && !isEditable(event.target)) {
      const target = activePathTarget()
      const filePath = target?.getAttribute('data-native-path')
      if (filePath) {
        event.preventDefault()
        void window.revealPath(filePath)
        return
      }
    }

    // Tab is about to move focus: leave exactly one row in its path.
    if (event.key === 'Tab') {
      syncRowTabStops(rowOf(document.activeElement))
      return
    }

    // Native keyboard row stepping (↑ / ↓) across file and process tables so
    // users can step through rows and press Space (Quick Look), ⌘⌥C, or ⌘⇧R.
    // Only from inside the list: anywhere else the arrows scroll the page.
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && !event.metaKey && !event.altKey && !event.ctrlKey && !event.shiftKey && !usesArrowKeys(event.target)) {
      const row = rowOf(event.target)
      const rows = row ? visibleRows() : []
      const current = row ? rows.indexOf(row) : -1
      if (current !== -1) {
        event.preventDefault()
        const step = event.key === 'ArrowDown' ? 1 : -1
        const next = rows[(current + step + rows.length) % rows.length]
        syncRowTabStops(next)
        next.focus({ preventScroll: true })
        next.scrollIntoView({ block: 'nearest' })
        hapticSelection()
        return
      }
    }

    // Pressing Enter on a keyboard-focused row toggles its checkbox or triggers
    // its primary action button so full keyboard triage works across tables.
    if (event.key === 'Enter' && !event.metaKey && !event.altKey && !event.ctrlKey && !event.shiftKey && focusedRowEl && event.target === focusedRowEl) {
      const checkbox = focusedRowEl.querySelector<HTMLInputElement>('input[type="checkbox"]:not(:disabled)')
      const primary = checkbox ?? focusedRowEl.querySelector<HTMLButtonElement>('button:not(:disabled)')
      if (primary) {
        event.preventDefault()
        primary.click()
        hapticSelection()
        return
      }
    }

    // Finder's standard ⌘⇧⌫ / Windows Ctrl+Shift+Backspace shortcut triggers Empty Trash/Recycle Bin on Quick Clean
    // (still gated by the native confirmation dialog and optional Touch ID).
    if (hasPrimaryModifier(event) && event.shiftKey && !event.altKey && event.key === 'Backspace' && !isEditable(event.target)) {
      const emptyTrash = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-native-empty-trash]'))
        .find(btn => !btn.disabled && btn.offsetParent !== null)
      if (emptyTrash) {
        event.preventDefault()
        emptyTrash.click()
        return
      }
    }

    if (event.key === 'Escape' && document.activeElement instanceof HTMLInputElement && document.activeElement.type === 'search') {
      if (document.activeElement.value) {
        document.activeElement.value = ''
        document.activeElement.dispatchEvent(new Event('input', { bubbles: true }))
      }
      else {
        document.activeElement.blur()
      }
      return
    }

    if (event.key === ' ' && !event.metaKey && !event.ctrlKey && !event.altKey && isQuickLookAvailable()) {
      if (isInteractiveControl(event.target)) return
      const candidate = activePathTarget()
      if (!candidate || !candidate.hasAttribute('data-native-quicklook')) return
      const { paths, index } = collectQuickLookTargets(candidate)
      if (paths.length === 0) return
      event.preventDefault()
      previewWithQuickLook(paths, index, true)
      hapticSelection()
    }
  })

  // The highlight follows real focus, so it is always the row VoiceOver reads.
  document.addEventListener('focusin', (event) => {
    const row = rowOf(event.target)
    setFocusedRow(row && row === event.target ? row : null)
  })
  document.addEventListener('focusout', clearFocusedRow)

  // Clicking a row puts focus in the list, so the arrows continue from there.
  document.addEventListener('pointerdown', (event) => {
    const row = rowOf(event.target)
    if (row) syncRowTabStops(row)
  }, { passive: true })

  // Subtle tactile haptic feedback on native-style tabs, segmented controls, and switches.
  document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null
    if (!target) return
    if (target.closest('.tab, .side-row, .hub-module, [role="switch"]'))
      hapticSelection()
  }, { passive: true })

  // Native Finder drop onto the window, paired with a frosted drop-target
  // indicator so hovering a file or folder from Finder shows what will happen.
  let dragDepth = 0
  let dropHideTimer: ReturnType<typeof setTimeout> | null = null
  const dropOverlay = document.querySelector<HTMLElement>('[data-native-drop-overlay]')
  const dropTitle = document.querySelector<HTMLElement>('[data-native-drop-title]')
  const dropDetail = document.querySelector<HTMLElement>('[data-native-drop-detail]')

  function hideDropOverlay(): void {
    dragDepth = 0
    if (dropHideTimer) {
      clearTimeout(dropHideTimer)
      dropHideTimer = null
    }
    if (dropOverlay) dropOverlay.hidden = true
  }

  function showDropOverlay(): void {
    if (!dropOverlay) return
    const copy = describeDropTarget(location.pathname)
    if (dropTitle) dropTitle.textContent = copy.title
    if (dropDetail) dropDetail.textContent = copy.detail
    dropOverlay.hidden = false
    if (dropHideTimer) clearTimeout(dropHideTimer)
    dropHideTimer = setTimeout(hideDropOverlay, 1200)
  }

  function isExternalFileDrag(event: DragEvent): boolean {
    const types = event.dataTransfer?.types
    return Boolean(types && Array.from(types).includes('Files'))
  }

  window.addEventListener('dragenter', (event) => {
    if (!isExternalFileDrag(event)) return
    dragDepth += 1
    showDropOverlay()
  })
  window.addEventListener('dragover', (event) => {
    if (!isExternalFileDrag(event)) return
    event.preventDefault()
    showDropOverlay()
  })
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1)
    if (dragDepth === 0) hideDropOverlay()
  })
  window.addEventListener('drop', hideDropOverlay)
  window.addEventListener('blur', hideDropOverlay)

  onFileDrop((paths) => {
    hideDropOverlay()
    handleDroppedPaths(paths)
  })

  // Clicking a Notification Center banner brings the relevant screen forward.
  onNotificationClick((notificationId) => {
    const route = resolveNotificationRoute(notificationId)
    void nativeWindow.show().catch(() => {})
    void nativeWindow.focus().catch(() => {})
    if (route) navigateTo(route)
  })

  // Native macOS two-finger trackpad horizontal swipe Back / Forward.
  const handleSwipe = createSwipeNavigator((direction) => {
    if (openSheet) return
    hapticSelection()
    if (direction === 'back') history.back()
    else history.forward()
  })
  onTrackpadSwipe(handleSwipe)

  // Native macOS Shift+click range selection across every checkbox table.
  installShiftClickSelection()

  // Close floating Quick Look panel and clear keyboard row selection on navigation.
  window.addEventListener('stx:navigate', () => {
    lastHoveredPathEl = null
    clearFocusedRow()
    closeQuickLook()
  })

  // On platforms without the macOS menu-bar tray process, listen directly for
  // single-instance focus handoffs from a second launch of the app binary.
  if (nativeWindow.available && typeof EventSource === 'function' && !navigator.userAgent.includes('Mac')) {
    const focusEvents = new EventSource('/__focus')
    focusEvents.addEventListener('focus', () => {
      void nativeWindow.show()
      void nativeWindow.focus()
    })
  }
}

if (document.readyState === 'loading')
  document.addEventListener('DOMContentLoaded', wire, { once: true })
else
  wire()
