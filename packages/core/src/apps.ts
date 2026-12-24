import * as fs from 'node:fs'
import * as path from 'node:path'
import { HOME } from './paths'
import { parsePlistToObject } from './plist'

export interface AppEntry {
  name: string
  plistPath: string
  appPath: string
}

/**
 * Every app bundle in these folders, and in the folders directly inside them.
 *
 * Suites install into a folder of their own: `/Applications/Adobe …/`,
 * `/Applications/Setapp/`. The `.localized` folders are left out: browsers put
 * the web apps they generate there, and those are removed from the browser.
 */
export function applicationBundles(dirs: string[]): string[] {
  const found = new Set<string>()
  const read = (dir: string): fs.Dirent[] => {
    try {
      return fs.readdirSync(dir, { withFileTypes: true })
    }
    catch {
      return []
    }
  }

  for (const dir of dirs) {
    for (const entry of read(dir)) {
      const full = path.join(dir, entry.name)
      if (entry.name.endsWith('.app')) {
        found.add(full)
        continue
      }
      if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name.endsWith('.localized'))
        continue
      for (const nested of read(full)) {
        if (nested.name.endsWith('.app'))
          found.add(path.join(full, nested.name))
      }
    }
  }

  return [...found]
}

/** List .app bundles under /Applications and ~/Applications (deduped by name). */
export function listApplicationEntries(dirs: string[] = ['/Applications', path.join(HOME, 'Applications')]): AppEntry[] {
  const byName = new Map<string, AppEntry>()
  for (const appPath of applicationBundles(dirs)) {
    const name = path.basename(appPath, '.app')
    if (!byName.has(name))
      byName.set(name, { name, appPath, plistPath: path.join(appPath, 'Contents', 'Info.plist') })
  }
  return [...byName.values()]
}

/** Read CFBundleShortVersionString from an Info.plist without spawning a shell. */
export function readAppVersion(plistPath: string): string {
  try {
    if (!fs.existsSync(plistPath)) return '?'
    const info = parsePlistToObject(plistPath)
    const version = info.CFBundleShortVersionString ?? info.CFBundleVersion
    if (typeof version === 'string' && version) return version
    return '?'
  }
  catch {
    return '?'
  }
}
