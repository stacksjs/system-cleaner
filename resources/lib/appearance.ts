import { nativeWindow } from '@stacksjs/desktop/browser'
import { getSystemAppearanceTraits } from './native-bridge'
import { PREFS_KEY, readPref } from './preferences'

export const APPEARANCE_KEY = 'systemcleaner-appearance'
export const COLOR_MODES = ['system', 'light', 'dark'] as const
export type ColorMode = typeof COLOR_MODES[number]

function readAppearance(): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(APPEARANCE_KEY) || '{}')
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {}
  }
  catch {
    return {}
  }
}

export function currentColorMode(): ColorMode {
  const mode = readAppearance().colorMode
  return COLOR_MODES.includes(mode as ColorMode) ? mode as ColorMode : 'system'
}

let notifyChange: ((mode: ColorMode) => void) | undefined

function parseHexColor(color: string): [number, number, number] | null {
  const cleaned = color.trim().replace(/^#/, '')
  if (!/^[0-9a-f]{6}$/i.test(cleaned)) return null
  return [
    Number.parseInt(cleaned.slice(0, 2), 16),
    Number.parseInt(cleaned.slice(2, 4), 16),
    Number.parseInt(cleaned.slice(4, 6), 16),
  ]
}

function toHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')
  return `#${clamp(r)}${clamp(g)}${clamp(b)}`
}

/**
 * Derive a readable text accent and solid fill from the macOS System Settings
 * accent color for the current light/dark surface.
 */
function adaptAccentForTheme(hex: string, dark: boolean): { text: string, fill: string } | null {
  const rgb = parseHexColor(hex)
  if (!rgb) return null
  const [r, g, b] = rgb
  const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
  if (dark) {
    // Lift dark accent colors (e.g. Graphite or deep Blue) so text stays crisp on dark surfaces.
    const lift = luminance < 0.45 ? 0.34 : 0.14
    return {
      text: toHex(r + (255 - r) * lift, g + (255 - g) * lift, b + (255 - b) * lift),
      fill: toHex(r, g, b),
    }
  }
  // Deepen bright accent colors (e.g. Yellow or Orange) so text stays legible on white surfaces.
  const darken = luminance > 0.55 ? 0.72 : 0.88
  return {
    text: toHex(r * darken, g * darken, b * darken),
    fill: toHex(r * 0.92, g * 0.92, b * 0.92),
  }
}

export async function syncSystemAppearanceTraits(): Promise<void> {
  const root = document.documentElement
  const dark = root.dataset.theme === 'dark'

  if (!nativeWindow.available) {
    root.removeAttribute('data-native-accent')
    return
  }

  try {
    const traits = await getSystemAppearanceTraits()
    const accent = readPref('matchSystemAccent') ? traits.accentColor : ''

    root.toggleAttribute('data-reduce-transparency', traits.reduceTransparency)
    root.toggleAttribute('data-increase-contrast', traits.increaseContrast)

    const adapted = accent ? adaptAccentForTheme(accent, dark) : null
    if (adapted && readPref('matchSystemAccent')) {
      root.style.setProperty('--native-accent', adapted.text)
      root.style.setProperty('--native-accent-fill', adapted.fill)
      root.setAttribute('data-native-accent', 'true')
    }
    else {
      root.removeAttribute('data-native-accent')
      root.style.removeProperty('--native-accent')
      root.style.removeProperty('--native-accent-fill')
    }
  }
  catch {
    // Keep default palette when system traits cannot be queried.
  }
}

function applyColorMode(mode: ColorMode): void {
  const root = document.documentElement
  const dark = mode === 'dark' || (mode === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
  root.dataset.colorMode = mode
  root.dataset.theme = dark ? 'dark' : 'light'
  root.classList.toggle('dark', dark)
  void nativeWindow.setAppearance(mode)
  void syncSystemAppearanceTraits()
  notifyChange?.(mode)
}

export function setColorMode(mode: ColorMode): void {
  localStorage.setItem(APPEARANCE_KEY, JSON.stringify({ ...readAppearance(), colorMode: mode }))
  applyColorMode(mode)
}

/** Each window owns its native appearance; all windows share the preference. */
export function watchAppearance(onChange?: (mode: ColorMode) => void): void {
  notifyChange = onChange
  const sync = () => applyColorMode(currentColorMode())
  window.addEventListener('storage', (event) => {
    if (event.key === APPEARANCE_KEY || event.key === PREFS_KEY || event.key === null)
      sync()
  })
  window.addEventListener('focus', sync)
  window.addEventListener('craft:window:focus', sync)
  window.addEventListener('craft:theme', sync)
  window.addEventListener('pageshow', sync)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible')
      sync()
  })
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (currentColorMode() === 'system')
      sync()
  })
  sync()
}
