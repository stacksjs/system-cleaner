import { describe, expect, it } from 'bun:test'
import { Window } from 'very-happy-dom'
import {
  applyPlatformCopy,
  formatShortcut,
  hasPrimaryModifier,
  isMacClient,
  localizePlatformString,
  platformTerms,
  primaryModifierKey,
} from '../resources/lib/platform-ui'
import { filterPaletteItems, paletteItemsFor, shortcutGroupsFor } from '../resources/lib/native-palette'

describe('platform-ui: client detection and shortcuts', () => {
  it('identifies macOS vs Windows and Linux clients cleanly', () => {
    expect(isMacClient({ platform: 'MacIntel', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0)' })).toBe(true)
    expect(isMacClient({ platform: 'Win32', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' })).toBe(false)
    expect(isMacClient({ platform: 'Linux x86_64', userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' })).toBe(false)
    // Headless test stubs without OS tokens default to macOS to keep existing tests stable.
    expect(isMacClient({ userAgent: 'test' })).toBe(true)
  })

  it('checks the primary modifier per platform', () => {
    expect(hasPrimaryModifier({ metaKey: true, ctrlKey: false }, true)).toBe(true)
    expect(hasPrimaryModifier({ metaKey: false, ctrlKey: true }, true)).toBe(false)
    expect(hasPrimaryModifier({ metaKey: false, ctrlKey: true }, false)).toBe(true)
    expect(hasPrimaryModifier({ metaKey: true, ctrlKey: false }, false)).toBe(false)
    expect(primaryModifierKey(true)).toBe('Meta')
    expect(primaryModifierKey(false)).toBe('Control')
  })

  it('translates macOS shortcut glyphs to Windows Ctrl/Alt/Shift strings', () => {
    expect(formatShortcut('⌘K', true)).toBe('⌘K')
    expect(formatShortcut('⌘K', false)).toBe('Ctrl+K')
    expect(formatShortcut('⌥⌘S', false)).toBe('Ctrl+Alt+S')
    expect(formatShortcut('⌘⌥C', false)).toBe('Ctrl+Alt+C')
    expect(formatShortcut('⌘⇧⌫', false)).toBe('Ctrl+Shift+Backspace')
    expect(formatShortcut('⌘⇧⌥S', false)).toBe('Ctrl+Shift+Alt+S')
    expect(formatShortcut('⌘1 – ⌘9', false)).toBe('Ctrl+1 - Ctrl+9')
    expect(formatShortcut('⌘[ / ⌘]', false)).toBe('Ctrl+[ / Ctrl+]')
    expect(formatShortcut('Up one folder (Esc or ⌘↑)', false)).toBe('Up one folder (Esc or Ctrl+Up)')
  })

  it('provides Windows vocabulary and localizes macOS labels without touching macOS', () => {
    expect(platformTerms(true).revealLabel).toBe('Reveal in Finder')
    expect(platformTerms(false).revealLabel).toBe('Show in Explorer')
    expect(platformTerms(false).emptyTrash).toBe('Empty Recycle Bin')
    expect(platformTerms(false).settingsApp).toBe('Windows Settings')

    expect(localizePlatformString('Move to Trash', true)).toBe('Move to Trash')
    expect(localizePlatformString('Move to Trash', false)).toBe('Move to Recycle Bin')
    expect(localizePlatformString('Everything stays on this Mac', false)).toBe('Everything stays on this PC')
    expect(localizePlatformString('Hide Sidebar (⌥⌘S)', false)).toBe('Hide Sidebar (Ctrl+Alt+S)')
    expect(localizePlatformString('Open System Settings', false)).toBe('Open Windows Settings')
  })
})

describe('platform-ui: DOM localization and palette adaptation', () => {
  it('rewrites prerendered macOS labels, titles, and shortcut badges on Windows', () => {
    const win = new Window({ url: 'http://localhost/app' })
    const doc = win.document
    doc.body.innerHTML = `
      <aside id="app-sidebar">
        <a aria-keyshortcuts="Meta+1"><kbd class="side-shortcut">⌘1</kbd></a>
        <span title="Every scan runs on this Mac.">Everything stays on this Mac</span>
      </aside>
      <main>
        <button title="Hide Sidebar (⌥⌘S)">Hide</button>
        <button>Reveal in Finder</button>
        <button>Move to Trash</button>
        <code>Reveal in Finder</code>
      </main>
    `

    applyPlatformCopy(doc, false)

    expect(doc.querySelector('kbd')?.textContent).toBe('Ctrl+1')
    expect(doc.querySelector('a')?.getAttribute('aria-keyshortcuts')).toBe('Control+1')
    expect(doc.querySelector('span')?.textContent).toBe('Everything stays on this PC')
    expect(doc.querySelector('span')?.getAttribute('title')).toBe('Every scan runs on this PC.')
    expect(doc.querySelector('button[title]')?.getAttribute('title')).toBe('Hide Sidebar (Ctrl+Alt+S)')
    const buttons = Array.from(doc.querySelectorAll('button')).map(btn => btn.textContent)
    expect(buttons).toContain('Show in Explorer')
    expect(buttons).toContain('Move to Recycle Bin')
    // Code spans stay untouched.
    expect(doc.querySelector('code')?.textContent).toBe('Reveal in Finder')
  })

  it('adapts palette items and shortcut reference groups for Windows', () => {
    const winPalette = paletteItemsFor(false)
    const emptyTrash = winPalette.find(item => item.id === 'action:empty-trash')!
    expect(emptyTrash.label).toBe('Empty Recycle Bin…')
    expect(emptyTrash.shortcut).toBe('Ctrl+Shift+Backspace')
    expect(emptyTrash.description).toContain('Windows Recycle Bin')

    const sysSettings = winPalette.find(item => item.id === 'action:system-settings')!
    expect(sysSettings.label).toBe('Open Windows Settings…')
    expect(sysSettings.category).toBe('Windows')

    // Fuzzy search works over the adapted Windows palette too.
    expect(filterPaletteItems('recycle bin', winPalette).some(item => item.id === 'action:empty-trash')).toBe(true)

    const winShortcuts = shortcutGroupsFor(false)
    const allKeys = winShortcuts.flatMap(g => g.items.map(i => i.keys)).join(' ')
    const allLabels = winShortcuts.flatMap(g => g.items.map(i => i.label)).join(' ')
    expect(allKeys).not.toContain('⌘')
    expect(allKeys).toContain('Ctrl+K')
    expect(allKeys).toContain('Ctrl+Shift+Backspace')
    expect(allLabels).toContain('Show Item in Explorer')
    expect(allLabels).toContain('Empty Recycle Bin')
  })
})
