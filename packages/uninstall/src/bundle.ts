import * as fs from 'node:fs'
import * as path from 'node:path'
import { exec, execSync, pathExists, readAppInfoPlist, readAppInfoPlistAsync, TtlCache } from '@system-cleaner/core'

export interface BundleInfo {
  name: string
  bundleId: string
  version: string
  shortVersion: string
  iconPath: string
  executable: string
  minimumSystemVersion: string
  category: string
}

function buildBundleInfo(
  appPath: string,
  info: Record<string, string | boolean | string[]>,
  iconPath: string,
): BundleInfo {
  const name = (info.CFBundleName as string)
    || (info.CFBundleDisplayName as string)
    || path.basename(appPath, '.app')

  const bundleId = (info.CFBundleIdentifier as string) || ''
  const version = (info.CFBundleVersion as string) || ''
  const shortVersion = (info.CFBundleShortVersionString as string) || version
  const executable = (info.CFBundleExecutable as string) || ''
  const minimumSystemVersion = (info.LSMinimumSystemVersion as string) || ''
  const category = (info.LSApplicationCategoryType as string) || ''

  return {
    name,
    bundleId,
    version,
    shortVersion,
    iconPath,
    executable,
    minimumSystemVersion,
    category,
  }
}

/**
 * Read bundle info from an .app package
 */
export function readBundleInfo(appPath: string): BundleInfo {
  const info = readAppInfoPlist(appPath)

  let iconPath = ''
  const iconFile = (info.CFBundleIconFile as string) || ''
  if (iconFile) {
    const icnsName = iconFile.endsWith('.icns') ? iconFile : `${iconFile}.icns`
    const icnsPath = path.join(appPath, 'Contents/Resources', icnsName)
    if (pathExists(icnsPath))
      iconPath = icnsPath
  }

  return buildBundleInfo(appPath, info, iconPath)
}

/**
 * Async version of `readBundleInfo` so bulk discovery does not block the event loop.
 */
export async function readBundleInfoAsync(appPath: string): Promise<BundleInfo> {
  const info = await readAppInfoPlistAsync(appPath)

  let iconPath = ''
  const iconFile = (info.CFBundleIconFile as string) || ''
  if (iconFile) {
    const icnsName = iconFile.endsWith('.icns') ? iconFile : `${iconFile}.icns`
    const icnsPath = path.join(appPath, 'Contents/Resources', icnsName)
    try {
      await fs.promises.access(icnsPath)
      iconPath = icnsPath
    }
    catch { /* missing icon */ }
  }

  return buildBundleInfo(appPath, info, iconPath)
}

/**
 * Extract the bundle identifier from an app path
 */
export function getBundleId(appPath: string): string {
  return readBundleInfo(appPath).bundleId
}

/**
 * Check if an app is installed via Homebrew Cask
 */
export function isHomebrewCask(appPath: string): boolean {
  try {
    const realPath = fs.realpathSync(appPath)
    return realPath.includes('/Cellar/') || realPath.includes('/Caskroom/')
  }
  catch {
    return false
  }
}

/**
 * Get the Homebrew cask name for an app, if applicable.
 *
 * The previous version used `grep -i` against the cask list, which
 * returned multiple matches concatenated by newlines for ambiguous
 * names — `appName = "Code"` matched `visual-studio-code`,
 * `vscode-insiders`, `geany-with-spell-check-code-generator`, etc.,
 * and the caller treated the join as a single cask. Now we look for an
 * exact match against the slug derived from the app name.
 */
const caskListCache = new TtlCache<Set<string>>(60_000)

function toSlug(appName: string): string {
  return appName
    .replace(/\.app$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(?:^-+|-+$)/g, '')
}

function parseCaskSet(output: string): Set<string> {
  const set = new Set<string>()
  for (const line of output.split('\n')) {
    const cask = line.trim()
    if (cask) set.add(cask)
  }
  return set
}

export function getHomebrewCaskName(appName: string): string | null {
  const slug = toSlug(appName)
  if (!slug) return null

  let casks = caskListCache.get('casks')
  if (!casks) {
    const output = execSync('brew list --cask 2>/dev/null', { env: { HOMEBREW_NO_AUTO_UPDATE: '1' } })
    casks = parseCaskSet(output)
    caskListCache.set('casks', casks)
  }
  return casks.has(slug) ? slug : null
}

export async function getHomebrewCaskNameAsync(appName: string): Promise<string | null> {
  const slug = toSlug(appName)
  if (!slug) return null

  let casks = caskListCache.get('casks')
  if (!casks) {
    const res = await exec('brew list --cask 2>/dev/null', {
      timeout: 10_000,
      env: { HOMEBREW_NO_AUTO_UPDATE: '1' },
    })
    casks = parseCaskSet(res.ok ? res.stdout : '')
    caskListCache.set('casks', casks)
  }
  return casks.has(slug) ? slug : null
}
