/**
 * Spotlight-style Command Palette (⌘K) catalog, fuzzy ranker, and Keyboard
 * Shortcuts (⌘/) reference table. Pure data and scoring so it stays trivially
 * testable without a browser DOM.
 */
import type { SettingsPaneId } from './app-windows'
import { formatShortcut, isMacClient, localizePlatformString } from './platform-ui'
import { SECTIONS, SETTINGS_PATH, SIDEBAR_SHORTCUTS } from './sections'

export type PaletteActionId =
  | 'rescan'
  | 'empty-trash'
  | 'clear-clipboard'
  | 'export-pdf'
  | 'print'
  | 'toggle-float'
  | 'center-window'
  | 'toggle-sidebar'
  | 'check-updates'
  | 'theme-light'
  | 'theme-dark'
  | 'theme-system'
  | 'system-settings'
  | 'privacy-settings'
  | 'network-settings'
  | 'copy-specs'
  | 'relaunch'
  | 'open-shortcuts'

export interface PaletteItem {
  id: string
  label: string
  category: string
  description: string
  icon: string
  shortcut?: string
  href?: string
  settingsPane?: SettingsPaneId
  action?: PaletteActionId
  keywords: string[]
}

export interface ShortcutGroup {
  title: string
  items: Array<{ keys: string, label: string }>
}

const shortcutByHref = new Map(SIDEBAR_SHORTCUTS.map(entry => [entry.href, `⌘${entry.key}`]))

const toolExtraKeywords: Record<string, string[]> = {
  'ai-sessions': ['codex', 'claude', 'cursor', 'gemini', 'copilot', 'transcripts', 'chats', 'llm'],
}

const screenItems: PaletteItem[] = [
  ...SECTIONS.map(section => ({
    id: `section:${section.id}`,
    label: section.label,
    category: 'Sections',
    description: section.headline,
    icon: section.icon,
    shortcut: shortcutByHref.get(section.href),
    href: section.href,
    keywords: [section.id, section.label, section.lede],
  })),
  ...SECTIONS.flatMap(section => section.tools.map(tool => ({
    id: `tool:${tool.id}`,
    label: tool.label,
    category: section.label,
    description: tool.description,
    icon: tool.icon,
    shortcut: shortcutByHref.get(tool.href),
    href: tool.href,
    keywords: [tool.id, tool.label, section.label, tool.description, ...(toolExtraKeywords[tool.id] ?? [])],
  }))),
  {
    id: 'settings',
    label: 'Settings',
    category: 'App',
    description: 'General, Cleaning, Appearance, Notifications, and Updates.',
    icon: 'i-f7-gear-alt-fill',
    shortcut: '⌘,',
    href: SETTINGS_PATH,
    keywords: ['settings', 'preferences', 'touch id', 'accent', 'notifications', 'menu bar'],
  },
].filter((item, index, all) => all.findIndex(other => other.href === item.href) === index)

const settingsPaneItems: PaletteItem[] = [
  {
    id: 'settings:general',
    label: 'Settings: General',
    category: 'Settings',
    description: 'Open at login, menu bar readout, global shortcut, and update checks.',
    icon: 'i-f7-gear-alt-fill',
    settingsPane: 'general',
    keywords: ['settings', 'general', 'login', 'menu bar', 'hotkey', 'global shortcut', 'reset'],
  },
  {
    id: 'settings:appearance',
    label: 'Settings: Appearance',
    category: 'Settings',
    description: 'Light, Dark, or Auto theme, system accent color, and window material.',
    icon: 'i-f7-circle-lefthalf-fill',
    settingsPane: 'appearance',
    keywords: ['settings', 'appearance', 'theme', 'light', 'dark', 'auto', 'accent', 'vibrancy'],
  },
  {
    id: 'settings:notifications',
    label: 'Settings: Notifications',
    category: 'Settings',
    description: 'Completion banners, low-disk alerts, sounds, haptics, and Dock badge.',
    icon: 'i-f7-bell-fill',
    settingsPane: 'notifications',
    keywords: ['settings', 'notifications', 'alerts', 'sound', 'haptics', 'dock badge', 'low disk'],
  },
  {
    id: 'settings:cleaning',
    label: 'Settings: Cleaning',
    category: 'Settings',
    description: 'Trash vs permanent deletion, Touch ID confirmation, and safety rules.',
    icon: 'i-f7-sparkles',
    settingsPane: 'cleaning',
    keywords: ['settings', 'cleaning', 'trash', 'touch id', 'biometric', 'confirm', 'safe'],
  },
  {
    id: 'settings:schedule',
    label: 'Settings: Schedule',
    category: 'Settings',
    description: 'Automatic background cleanup schedule and weekly cadence.',
    icon: 'i-f7-clock-fill',
    settingsPane: 'schedule',
    keywords: ['settings', 'schedule', 'automatic', 'cron', 'weekly', 'night'],
  },
  {
    id: 'settings:privacy',
    label: 'Settings: Privacy',
    category: 'Settings',
    description: 'Local-only processing, opt-in crash reports, and Full Disk Access.',
    icon: 'i-f7-hand-raised-fill',
    settingsPane: 'privacy',
    keywords: ['settings', 'privacy', 'diagnostics', 'bug reports', 'full disk access', 'telemetry'],
  },
  {
    id: 'settings:software-update',
    label: 'Settings: Software Update',
    category: 'Settings',
    description: 'Check for newer versions of SystemCleaner and installed packages.',
    icon: 'i-f7-arrow-down-circle-fill',
    settingsPane: 'software-update',
    keywords: ['settings', 'software update', 'upgrade', 'release', 'version'],
  },
  {
    id: 'settings:storage',
    label: 'Settings: Storage',
    category: 'Settings',
    description: 'Disk thresholds, scan defaults, and local cache management.',
    icon: 'i-f7-tray-2-fill',
    settingsPane: 'storage',
    keywords: ['settings', 'storage', 'disk', 'cache', 'database'],
  },
  {
    id: 'settings:about',
    label: 'Settings: About',
    category: 'Settings',
    description: 'App version, build details, license, and local Mac identity.',
    icon: 'i-f7-info-circle-fill',
    settingsPane: 'about',
    keywords: ['settings', 'about', 'version', 'license', 'mac'],
  },
]

const actionItems: PaletteItem[] = [
  {
    id: 'action:rescan',
    label: 'Rescan Current Screen',
    category: 'Actions',
    description: 'Refresh scan results for the screen you are viewing.',
    icon: 'i-f7-arrow-2-circlepath',
    shortcut: '⌘R',
    action: 'rescan',
    keywords: ['refresh', 'scan', 'rescan', 'reload'],
  },
  {
    id: 'action:empty-trash',
    label: 'Empty Trash…',
    category: 'Actions',
    description: 'Open Quick Clean and empty the macOS Trash.',
    icon: 'i-f7-trash-fill',
    shortcut: '⌘⇧⌫',
    action: 'empty-trash',
    keywords: ['trash', 'bin', 'empty', 'delete', 'clean'],
  },
  {
    id: 'action:clear-clipboard',
    label: 'Clear Clipboard',
    category: 'Privacy',
    description: 'Wipe passwords, text, and images from the macOS pasteboard.',
    icon: 'i-f7-scissors',
    action: 'clear-clipboard',
    keywords: ['clipboard', 'pasteboard', 'privacy', 'clear', 'wipe', 'password'],
  },
  {
    id: 'action:export-pdf',
    label: 'Export Screen as PDF…',
    category: 'Actions',
    description: 'Save the current screen as a PDF via macOS Save panel.',
    icon: 'i-f7-doc-richtext',
    shortcut: '⌘⇧P',
    action: 'export-pdf',
    keywords: ['pdf', 'export', 'save', 'report'],
  },
  {
    id: 'action:print',
    label: 'Print Current Screen…',
    category: 'Actions',
    description: 'Open the native macOS Print dialog.',
    icon: 'i-f7-printer-fill',
    shortcut: '⌘P',
    action: 'print',
    keywords: ['print', 'paper'],
  },
  {
    id: 'action:toggle-float',
    label: 'Toggle Float on Top',
    category: 'Window',
    description: 'Keep SystemCleaner floating above other Mac windows.',
    icon: 'i-f7-pin-fill',
    shortcut: '⌘⇧T',
    action: 'toggle-float',
    keywords: ['float', 'pin', 'always on top', 'window'],
  },
  {
    id: 'action:center-window',
    label: 'Center Window',
    category: 'Window',
    description: 'Center the SystemCleaner window on the active display.',
    icon: 'i-f7-rectangle-compress-vertical',
    action: 'center-window',
    keywords: ['center', 'window', 'position'],
  },
  {
    id: 'action:toggle-sidebar',
    label: 'Toggle Sidebar',
    category: 'Window',
    description: 'Show or hide the navigation sidebar.',
    icon: 'i-f7-sidebar-left',
    shortcut: '⌘⌥S',
    action: 'toggle-sidebar',
    keywords: ['sidebar', 'rail', 'hide', 'show'],
  },
  {
    id: 'action:check-updates',
    label: 'Check for App Updates…',
    category: 'App',
    description: 'Open Software Update in Settings to check for new versions.',
    icon: 'i-f7-arrow-down-circle-fill',
    action: 'check-updates',
    keywords: ['update', 'upgrade', 'version', 'software update'],
  },
  {
    id: 'action:theme-light',
    label: 'Switch to Light Mode',
    category: 'Appearance',
    description: 'Use the light macOS appearance across every SystemCleaner window.',
    icon: 'i-f7-sun-max-fill',
    action: 'theme-light',
    keywords: ['theme', 'light', 'appearance', 'bright', 'day', 'color mode'],
  },
  {
    id: 'action:theme-dark',
    label: 'Switch to Dark Mode',
    category: 'Appearance',
    description: 'Use the dark macOS appearance across every SystemCleaner window.',
    icon: 'i-f7-moon-fill',
    action: 'theme-dark',
    keywords: ['theme', 'dark', 'appearance', 'night', 'color mode'],
  },
  {
    id: 'action:theme-system',
    label: 'Switch to Auto Appearance',
    category: 'Appearance',
    description: 'Automatically follow macOS Light and Dark Mode changes.',
    icon: 'i-f7-circle-lefthalf-fill',
    action: 'theme-system',
    keywords: ['theme', 'auto', 'system', 'appearance', 'macos', 'color mode'],
  },
  {
    id: 'action:system-settings',
    label: 'Open macOS System Settings…',
    category: 'macOS',
    description: 'Jump directly into macOS System Settings.',
    icon: 'i-f7-gear-alt-fill',
    action: 'system-settings',
    keywords: ['macos', 'system settings', 'preferences', 'apple'],
  },
  {
    id: 'action:privacy-settings',
    label: 'Open Privacy & Security (Full Disk Access)…',
    category: 'macOS',
    description: 'Grant Full Disk Access so scans can read protected folders.',
    icon: 'i-f7-hand-raised-fill',
    action: 'privacy-settings',
    keywords: ['privacy', 'security', 'full disk access', 'fda', 'permissions', 'macos'],
  },
  {
    id: 'action:network-settings',
    label: 'Open macOS Network Settings…',
    category: 'macOS',
    description: 'Inspect Wi-Fi, VPN, DNS, and network interfaces in macOS.',
    icon: 'i-f7-wifi',
    action: 'network-settings',
    keywords: ['network', 'wifi', 'vpn', 'dns', 'macos'],
  },
  {
    id: 'action:copy-specs',
    label: 'Copy System Specs',
    category: 'System',
    description: 'Copy hostname, macOS version, chip, memory, and disk usage.',
    icon: 'i-f7-doc-on-doc',
    action: 'copy-specs',
    keywords: ['specs', 'copy', 'system', 'hardware', 'chip', 'memory', 'macos', 'version'],
  },
  {
    id: 'action:relaunch',
    label: 'Relaunch SystemCleaner',
    category: 'App',
    description: 'Restart the app cleanly (useful after granting Full Disk Access).',
    icon: 'i-f7-arrow-2-circlepath',
    action: 'relaunch',
    keywords: ['relaunch', 'restart', 'reboot', 'full disk access'],
  },
  {
    id: 'action:shortcuts',
    label: 'Keyboard Shortcuts',
    category: 'Help',
    description: 'View all native macOS keyboard shortcuts in SystemCleaner.',
    icon: 'i-f7-keyboard',
    shortcut: '⌘/',
    action: 'open-shortcuts',
    keywords: ['shortcuts', 'hotkeys', 'keyboard', 'help', 'keys'],
  },
]

export const PALETTE_ITEMS: readonly PaletteItem[] = [...screenItems, ...settingsPaneItems, ...actionItems]

/**
 * Platform-adapted view of `PALETTE_ITEMS`. On macOS returns the original
 * entries untouched; on Windows/Linux adapts shortcuts (`⌘` -> `Ctrl+`) and
 * OS terminology (`Trash` -> `Recycle Bin`, `System Settings` -> `Windows Settings`).
 */
export function paletteItemsFor(mac: boolean = isMacClient()): PaletteItem[] {
  if (mac)
    return [...PALETTE_ITEMS]

  return PALETTE_ITEMS.map((item) => {
    const label = localizePlatformString(item.label, false)
    const description = localizePlatformString(item.description, false)
      .replace(/\bmacOS Trash\b/g, 'Windows Recycle Bin')
      .replace(/\bmacOS pasteboard\b/g, 'system clipboard')
      .replace(/\bmacOS Save panel\b/g, 'Save dialog')
      .replace(/\bnative macOS Print dialog\b/g, 'Print dialog')
      .replace(/\bother Mac windows\b/g, 'other windows')
      .replace(/\bmacOS appearance\b/g, 'system appearance')
      .replace(/\bmacOS Light and Dark Mode\b/g, 'Windows Light and Dark Mode')
      .replace(/\bin macOS\b/g, 'in Windows Settings')
      .replace(/\bmacOS version\b/g, 'OS version')
      .replace(/\blocal Mac identity\b/g, 'local computer identity')
      .replace(/\bnative macOS keyboard shortcuts\b/g, 'keyboard shortcuts')
      .replace(/\bTrash vs permanent deletion\b/g, 'Recycle Bin vs permanent deletion')
    const category = item.category === 'macOS' ? 'Windows' : item.category
    return {
      ...item,
      label,
      category,
      description,
      shortcut: item.shortcut ? formatShortcut(item.shortcut, false) : undefined,
    }
  })
}

function fuzzyScore(query: string, candidate: string): number {
  const q = query.trim().toLowerCase()
  const text = candidate.toLowerCase()
  if (!q) return 1
  if (text === q) return 100
  if (text.startsWith(q)) return 85
  const idx = text.indexOf(q)
  if (idx !== -1) return 65 - Math.min(20, idx)
  // Subsequence match for compact abbreviations like "qk" -> "Quick Clean"
  let qi = 0
  let gaps = 0
  for (let ti = 0; ti < text.length && qi < q.length; ti++) {
    if (text[ti] === q[qi]) qi++
    else if (qi > 0) gaps++
  }
  if (qi === q.length) return Math.max(10, 40 - gaps)
  return 0
}

export function filterPaletteItems(query: string, items: readonly PaletteItem[] = PALETTE_ITEMS): PaletteItem[] {
  const q = query.trim()
  if (!q) return [...items]
  const tokens = q.toLowerCase().split(/\s+/).filter(Boolean)
  const ranked: Array<{ item: PaletteItem, score: number }> = []
  for (const item of items) {
    const labelScore = fuzzyScore(q, item.label) * 2
    const haystack = [item.label, item.category, item.description, ...item.keywords].join(' ')
    const allTokensMatch = tokens.every(token => fuzzyScore(token, haystack) > 0)
    if (!allTokensMatch && labelScore === 0) continue
    const tokenScore = tokens.reduce((sum, token) => sum + fuzzyScore(token, haystack), 0)
    ranked.push({ item, score: labelScore + tokenScore })
  }
  ranked.sort((a, b) => b.score - a.score)
  return ranked.map(entry => entry.item)
}

export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  {
    title: 'Navigation',
    items: [
      { keys: '⌘K', label: 'Quick Open Command Palette' },
      { keys: '⌘1 – ⌘9', label: 'Jump to Sidebar Sections & Disk Usage' },
      { keys: '⌘[ / ⌘]', label: 'Go Back / Forward' },
      { keys: '⌘F', label: 'Focus Search or Filter' },
      { keys: '⌘,', label: 'Open Settings' },
      { keys: '⌘/', label: 'Show Keyboard Shortcuts' },
    ],
  },
  {
    title: 'Files & Quick Look',
    items: [
      { keys: 'Space', label: 'Quick Look Hovered or Selected Item' },
      { keys: '↑ / ↓', label: 'Step Through File & Process Rows' },
      { keys: 'Enter', label: 'Toggle Checkbox on Focused Row' },
      { keys: '⌘⌥C', label: 'Copy Full Pathname' },
      { keys: '⌘⇧R', label: 'Reveal Item in Finder' },
      { keys: 'Right-Click', label: 'Native macOS Context Menu' },
    ],
  },
  {
    title: 'Cleaning & Actions',
    items: [
      { keys: '⌘R', label: 'Rescan Current Screen' },
      { keys: '⌘A', label: 'Select All Safe Items' },
      { keys: '⌘⌫', label: 'Remove Selected / Hovered Item' },
      { keys: '⌘⇧⌫', label: 'Empty Trash (on Quick Clean)' },
      { keys: '⌘P / ⌘⇧P', label: 'Print / Export Screen as PDF' },
    ],
  },
  {
    title: 'Window & System',
    items: [
      { keys: '⌘⌥S', label: 'Hide / Show Sidebar' },
      { keys: '⌘⇧T', label: 'Float Window on Top' },
      { keys: '⌘⇧M', label: 'Open Menu Bar Stats Popover' },
      { keys: '⌘W', label: 'Close Window' },
      { keys: '⌘⇧⌥S', label: 'Global Hotkey (when enabled in Settings)' },
    ],
  },
]

/** Platform-adapted shortcut reference table for the Shortcuts overlay. */
export function shortcutGroupsFor(mac: boolean = isMacClient()): ShortcutGroup[] {
  if (mac)
    return SHORTCUT_GROUPS.map(group => ({ title: group.title, items: [...group.items] }))

  return SHORTCUT_GROUPS.map(group => ({
    title: group.title === 'Files & Quick Look' ? 'Files & Preview' : group.title,
    items: group.items.map(item => ({
      keys: formatShortcut(item.keys, false),
      label: localizePlatformString(item.label, false),
    })),
  }))
}
