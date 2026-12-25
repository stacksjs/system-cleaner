import * as fs from 'node:fs'
import * as path from 'node:path'
import process from 'node:process'
import { HOME } from '@system-cleaner/core'
import { isWindowsStartupTarget, normalizeWindowsStartupTarget } from '@system-cleaner/uninstall'
import { dataDir } from '../../Desktop/bundle'
import type { DesktopPlatform } from '../../Desktop/bundle'

const MAC_OPEN = '/usr/bin/open'

function pathModuleFor(platform: NodeJS.Platform): typeof path.win32 | typeof path.posix {
  return platform === 'win32' ? path.win32 : path.posix
}

function toDesktopPlatform(platform: NodeJS.Platform): DesktopPlatform {
  if (platform === 'darwin' || platform === 'win32')
    return platform
  return 'linux'
}

/**
 * True when `target` is equal to `root` or sits underneath it, evaluated using
 * the target platform's path rules (case-insensitive backslashes on Windows).
 */
export function isWithinDirFor(
  target: string,
  root: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (!target || !root || target.includes('\0') || root.includes('\0'))
    return false

  const p = pathModuleFor(platform)
  if (!p.isAbsolute(target) || !p.isAbsolute(root))
    return false

  const resolvedTarget = p.resolve(target)
  const resolvedRoot = p.resolve(root)
  const lhs = platform === 'win32' ? resolvedTarget.toLowerCase() : resolvedTarget
  const rhs = platform === 'win32' ? resolvedRoot.toLowerCase() : resolvedRoot
  if (lhs === rhs)
    return true

  const prefix = rhs.endsWith(p.sep) ? rhs : `${rhs}${p.sep}`
  return lhs.startsWith(prefix)
}

function isDriveQualifiedWindowsPath(target: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(target)
}

/**
 * Secondary Windows volumes (`D:\` through `Z:\`), matching macOS `/Volumes/`.
 *
 * `C:\` is excluded because system folders (`C:\Windows`, `C:\Program Files`)
 * live there; paths on `C:\` must stay under the user's home directory.
 * Drive-relative paths like `/etc/hosts` or `\foo` are rejected so a process
 * whose working directory is on `D:\` never promotes them onto `D:\`.
 */
export function isWindowsSecondaryDrive(target: string): boolean {
  if (!target || target.includes('\0') || !isDriveQualifiedWindowsPath(target))
    return false
  const resolved = path.win32.resolve(target)
  return /^[D-Z]:\\/i.test(resolved)
}

export interface ScanRootOptions {
  platform?: NodeJS.Platform
  home?: string
  allowRootSlash?: boolean
}

export function isAllowedScanRootFor(target: string, options: ScanRootOptions = {}): boolean {
  const platform = options.platform ?? process.platform
  const home = options.home ?? HOME
  const allowRootSlash = options.allowRootSlash === true
  if (!target || target.includes('\0'))
    return false

  const p = pathModuleFor(platform)
  if (platform === 'win32' ? !isDriveQualifiedWindowsPath(target) : !p.isAbsolute(target))
    return false

  const resolved = p.resolve(target)
  if (isWithinDirFor(resolved, home, platform))
    return true

  if (platform === 'win32')
    return isWindowsSecondaryDrive(target)

  if (platform === 'darwin' && resolved.startsWith('/Volumes/'))
    return true

  if (platform === 'linux' && (resolved.startsWith('/media/') || resolved.startsWith('/mnt/') || resolved.startsWith('/run/media/')))
    return true

  if (allowRootSlash && resolved === '/')
    return true

  return false
}

export function isAllowedRevealTargetFor(
  target: string,
  roots: readonly string[],
  options: { platform?: NodeJS.Platform } = {},
): boolean {
  const platform = options.platform ?? process.platform
  if (!target || target.includes('\0'))
    return false

  const p = pathModuleFor(platform)
  if (platform === 'win32' ? !isDriveQualifiedWindowsPath(target) : !p.isAbsolute(target))
    return false

  if (roots.some(root => isWithinDirFor(target, root, platform)))
    return true

  if (platform === 'win32' && isWindowsSecondaryDrive(target))
    return true

  return false
}

export interface StartupTargetOptions {
  platform?: NodeJS.Platform
  home?: string
  env?: Record<string, string | undefined>
}

export function isAllowedStartupTarget(filepath: string, options: StartupTargetOptions = {}): boolean {
  const platform = options.platform ?? process.platform
  const home = options.home ?? HOME
  const env = options.env ?? process.env

  if (!filepath || filepath.includes('\0'))
    return false

  if (platform === 'win32')
    return isWindowsStartupTarget(filepath, env)

  if (platform !== 'darwin')
    return false

  if (!path.posix.isAbsolute(filepath))
    return false

  const resolved = path.posix.resolve(filepath)
  const roots = [
    path.posix.join(home, 'Library/LaunchAgents'),
    '/Library/LaunchAgents',
    '/Library/LaunchDaemons',
  ]
  return roots.some((root) => {
    const resolvedRoot = path.posix.resolve(root)
    return resolved !== resolvedRoot && resolved.startsWith(`${resolvedRoot}/`)
  })
}

export function normalizeStartupTargetFor(filepath: string, platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32')
    return normalizeWindowsStartupTarget(filepath)
  return path.posix.resolve(filepath)
}

export function appDataFallbackDir(
  platform: NodeJS.Platform = process.platform,
  home: string = HOME,
  env: Record<string, string | undefined> = process.env,
): string {
  return dataDir(toDesktopPlatform(platform), 'SystemCleaner', home, env)
}

export function openSystemUpdatesCommand(platform: NodeJS.Platform = process.platform): string[] | null {
  if (platform === 'darwin')
    return [MAC_OPEN, 'macappstore://showUpdatesPage']
  if (platform === 'win32')
    return ['explorer.exe', 'ms-windows-store://downloadsandupdates']
  return null
}

export function openSoftwareUpdateCommand(platform: NodeJS.Platform = process.platform): string[] | null {
  if (platform === 'darwin')
    return [MAC_OPEN, 'x-apple.systempreferences:com.apple.Software-Update-Settings.extension']
  if (platform === 'win32')
    return ['explorer.exe', 'ms-settings:windowsupdate']
  return null
}

const WINDOWS_PRIVACY_URIS: Record<string, string> = {
  Privacy_Camera: 'ms-settings:privacy-webcam',
  camera: 'ms-settings:privacy-webcam',
  Privacy_Microphone: 'ms-settings:privacy-microphone',
  microphone: 'ms-settings:privacy-microphone',
  Privacy_LocationServices: 'ms-settings:privacy-location',
  location: 'ms-settings:privacy-location',
  Privacy_Photos: 'ms-settings:privacy-pictures',
  photos: 'ms-settings:privacy-pictures',
  Privacy_Contacts: 'ms-settings:privacy-contacts',
  contacts: 'ms-settings:privacy-contacts',
  Privacy_Calendars: 'ms-settings:privacy-calendar',
  calendar: 'ms-settings:privacy-calendar',
}

export function openPrivacySettingsCommand(
  platform: NodeJS.Platform = process.platform,
  anchor?: string,
): string[] | null {
  if (platform === 'darwin') {
    const suffix = anchor ? `?${anchor}` : ''
    return [MAC_OPEN, `x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension${suffix}`]
  }
  if (platform === 'win32') {
    const key = anchor?.trim() || ''
    const uri = WINDOWS_PRIVACY_URIS[key] ?? WINDOWS_PRIVACY_URIS[key.toLowerCase()] ?? 'ms-settings:privacy'
    return ['explorer.exe', uri]
  }
  return null
}

const WINDOWS_BROWSER_EXECUTABLES: Record<string, string[]> = {
  Chrome: [
    'Google\\Chrome\\Application\\chrome.exe',
  ],
  Edge: [
    'Microsoft\\Edge\\Application\\msedge.exe',
  ],
  Brave: [
    'BraveSoftware\\Brave-Browser\\Application\\brave.exe',
  ],
  Firefox: [
    'Mozilla Firefox\\firefox.exe',
  ],
  Vivaldi: [
    'Vivaldi\\Application\\vivaldi.exe',
  ],
  Opera: [
    'Programs\\Opera\\opera.exe',
    'Opera\\opera.exe',
  ],
  Zen: [
    'Zen Browser\\zen.exe',
  ],
  Arc: [
    'Arc\\Arc.exe',
  ],
  Dia: [
    'Dia\\Dia.exe',
  ],
}

export interface OpenExtensionsOptions {
  platform?: NodeJS.Platform
  env?: Record<string, string | undefined>
  exists?: (candidate: string) => boolean
}

export function openExtensionsPageCommand(
  browser: string,
  page: { app: string, url: string },
  options: OpenExtensionsOptions = {},
): string[] | null {
  const platform = options.platform ?? process.platform
  if (platform === 'darwin')
    return [MAC_OPEN, '-a', page.app, page.url]

  if (platform !== 'win32')
    return null

  const relPaths = WINDOWS_BROWSER_EXECUTABLES[browser]
  if (!relPaths)
    return null

  const env = options.env ?? process.env
  const exists = options.exists ?? fs.existsSync
  const roots = [
    env.ProgramFiles || 'C:\\Program Files',
    env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
    env.LOCALAPPDATA || (env.USERPROFILE ? path.win32.join(env.USERPROFILE, 'AppData', 'Local') : ''),
  ].filter(Boolean)

  for (const root of roots) {
    for (const rel of relPaths) {
      const candidate = path.win32.join(root, rel)
      if (exists(candidate))
        return [candidate, page.url]
    }
  }

  return null
}
