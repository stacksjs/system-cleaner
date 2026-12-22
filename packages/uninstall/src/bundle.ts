import * as fs from 'node:fs'
import * as path from 'node:path'
import { pathExists, readAppInfoPlist, readAppInfoPlistAsync } from '@system-cleaner/core'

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
