/**
 * Client-side platform vocabulary, shortcut formatting, and copy localization.
 *
 * Prerendered desktop views are built once at release time (no `<script server>`
 * platform branches), so macOS copy and symbols ship in the HTML and Windows /
 * Linux sessions adapt shortcuts, labels, and modifier checks here at runtime.
 */

export interface PlatformTerms {
  fileManager: string
  revealLabel: string
  showInFileManager: string
  trashName: string
  moveToTrash: string
  emptyTrash: string
  thisDevice: string
  ThisDevice: string
  settingsApp: string
  osLabel: string
}

export interface NavigatorLike {
  platform?: string
  userAgent?: string
}

/**
 * True on macOS (or when no non-macOS client hint is present, preserving
 * server-side and headless test defaults).
 */
export function isMacClient(nav?: NavigatorLike | null): boolean {
  const source = nav !== undefined ? nav : (typeof navigator !== 'undefined' ? navigator : null)
  const raw = `${source?.platform ?? ''} ${source?.userAgent ?? ''}`.trim()
  if (!raw)
    return true
  if (/\b(?:mac|darwin|iphone|ipad)\b/i.test(raw) || /mac os|macintosh/i.test(raw))
    return true
  if (/\b(?:win32|win64|windows|linux|x11|cros)\b/i.test(raw))
    return false
  return true
}

/** Primary command modifier: Command on macOS, Control on Windows/Linux. */
export function hasPrimaryModifier(
  event: Pick<KeyboardEvent, 'metaKey' | 'ctrlKey'>,
  mac: boolean = isMacClient(),
): boolean {
  return mac ? (event.metaKey && !event.ctrlKey) : (event.ctrlKey && !event.metaKey)
}

export function primaryModifierKey(mac: boolean = isMacClient()): 'Meta' | 'Control' {
  return mac ? 'Meta' : 'Control'
}

const KEY_GLYPH_MAP: Record<string, string> = {
  '⌫': 'Backspace',
  '↑': 'Up',
  '↓': 'Down',
  '←': 'Left',
  '→': 'Right',
}

function formatSingleShortcutToken(token: string): string {
  if (!/[⌘⌥⇧⌃⌫↑↓←→]/.test(token))
    return token

  const hasCtrl = token.includes('⌘') || token.includes('⌃')
  const hasShift = token.includes('⇧')
  const hasAlt = token.includes('⌥')
  const remainder = token.replace(/[⌘⌥⇧⌃]/g, '')
  const mappedKey = KEY_GLYPH_MAP[remainder] ?? remainder

  const parts: string[] = []
  if (hasCtrl) parts.push('Ctrl')
  if (hasShift) parts.push('Shift')
  if (hasAlt) parts.push('Alt')
  if (mappedKey) parts.push(mappedKey)
  return parts.join('+')
}

/**
 * Translate a macOS shortcut badge (e.g. `⌥⌘S`, `⌘⇧⌫`, `⌘1 – ⌘9`, `⌘[ / ⌘]`)
 * into its Windows/Linux `Ctrl+...` equivalent when running off macOS.
 */
export function formatShortcut(macShortcut: string, mac: boolean = isMacClient()): string {
  if (mac || !macShortcut)
    return macShortcut

  return macShortcut
    .replace(/\s*[–—]\s*/g, ' - ')
    .replace(/[⌘⌥⇧⌃]+[A-Za-z0-9,./[\]⌫↑↓←→]+/g, match => formatSingleShortcutToken(match))
}

export function platformTerms(mac: boolean = isMacClient()): PlatformTerms {
  if (mac) {
    return {
      fileManager: 'Finder',
      revealLabel: 'Reveal in Finder',
      showInFileManager: 'Show in Finder',
      trashName: 'Trash',
      moveToTrash: 'Move to Trash',
      emptyTrash: 'Empty Trash',
      thisDevice: 'this Mac',
      ThisDevice: 'This Mac',
      settingsApp: 'System Settings',
      osLabel: 'macOS',
    }
  }

  return {
    fileManager: 'Explorer',
    revealLabel: 'Show in Explorer',
    showInFileManager: 'Show in Explorer',
    trashName: 'Recycle Bin',
    moveToTrash: 'Move to Recycle Bin',
    emptyTrash: 'Empty Recycle Bin',
    thisDevice: 'this PC',
    ThisDevice: 'This PC',
    settingsApp: 'Windows Settings',
    osLabel: 'Windows',
  }
}

const NON_MAC_REPLACEMENTS: ReadonlyArray<readonly [RegExp, string]> = [
  [/Reveal Item in Finder/g, 'Show Item in Explorer'],
  [/Reveal in Finder/g, 'Show in Explorer'],
  [/Show in Finder/g, 'Show in Explorer'],
  [/recoverable from Finder/g, 'recoverable from Recycle Bin'],
  [/Emptying Trash/g, 'Emptying Recycle Bin'],
  [/Empty Trash/g, 'Empty Recycle Bin'],
  [/Move to Trash/g, 'Move to Recycle Bin'],
  [/Native macOS Context Menu/g, 'Native Context Menu'],
  [/macOS System Settings/g, 'Windows Settings'],
  [/Open System Settings/g, 'Open Windows Settings'],
  [/System Settings/g, 'Windows Settings'],
  [/Your Mac at a glance/g, 'Your PC at a glance'],
  [/Reading this Mac/g, 'Reading this PC'],
  [/on this Mac/g, 'on this PC'],
  [/\bThis Mac\b/g, 'This PC'],
]

export function localizePlatformString(text: string, mac: boolean = isMacClient()): string {
  if (mac || !text)
    return text

  let out = text
  for (const [pattern, replacement] of NON_MAC_REPLACEMENTS)
    out = out.replace(pattern, replacement)

  if (/[⌘⌥⇧⌃]/.test(out))
    out = formatShortcut(out, false)

  return out
}

const SKIP_TEXT_TAGS = new Set(['SCRIPT', 'STYLE', 'CODE', 'PRE', 'TEXTAREA', 'INPUT'])

/**
 * Localize prerendered macOS labels, titles, and shortcut badges in place when
 * running on Windows or Linux. No-op on macOS.
 */
export function applyPlatformCopy(root: ParentNode | null | undefined, mac: boolean = isMacClient()): void {
  if (mac || !root || typeof root.querySelectorAll !== 'function')
    return

  for (const kbd of Array.from(root.querySelectorAll<HTMLElement>('kbd'))) {
    const raw = kbd.textContent || ''
    const next = formatShortcut(raw, false)
    if (next !== raw)
      kbd.textContent = next
  }

  for (const el of Array.from(root.querySelectorAll<HTMLElement>('[aria-keyshortcuts]'))) {
    const raw = el.getAttribute('aria-keyshortcuts') || ''
    const next = raw.replace(/\bMeta\+/g, 'Control+')
    if (next !== raw)
      el.setAttribute('aria-keyshortcuts', next)
  }

  for (const el of Array.from(root.querySelectorAll<HTMLElement>('[title], [aria-label]'))) {
    for (const attr of ['title', 'aria-label'] as const) {
      const raw = el.getAttribute(attr)
      if (!raw) continue
      const next = localizePlatformString(raw, false)
      if (next !== raw)
        el.setAttribute(attr, next)
    }
  }

  const ownerDoc = (root as Document).createTreeWalker
    ? (root as Document)
    : (root as Node).ownerDocument
  if (!ownerDoc || typeof ownerDoc.createTreeWalker !== 'function')
    return

  const startNode = (root as Document).body ?? (root as Node)
  if (!startNode)
    return

  const walker = ownerDoc.createTreeWalker(startNode, 4 /* NodeFilter.SHOW_TEXT */)
  let current = walker.nextNode()
  while (current) {
    const parentTag = current.parentElement?.tagName
    if (!parentTag || !SKIP_TEXT_TAGS.has(parentTag)) {
      const raw = current.nodeValue || ''
      if (raw.trim()) {
        const next = localizePlatformString(raw, false)
        if (next !== raw)
          current.nodeValue = next
      }
    }
    current = walker.nextNode()
  }
}
