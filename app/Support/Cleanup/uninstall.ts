import type { AppInfo, AppRemnant, RemnantType } from '@system-cleaner/core'
import { existsSync } from 'node:fs'
import * as path from 'node:path'
import process from 'node:process'
import { formatMeasured, measureDirSize, HOME, TtlCache } from '@system-cleaner/core'
import { discoverApps, findRemnantPaths, findRemnants, getAppInfo, remnantPresentation, summarizeRemnants } from '@system-cleaner/uninstall'
import { isWithinDirFor } from '../Runtime/platform-roots'
import { bulkDelete, protectedPathSet } from './bulk-delete'
import type { BulkDeleteOutcome, DeleteMode } from './bulk-delete'

/**
 * The app uninstaller.
 *
 * Dragging an app to the Trash leaves its preferences, caches, containers,
 * launch agents and receipts behind — which is the entire reason AppCleaner
 * exists and the most-used panel in CleanMyMac. The engine for it
 * (`@system-cleaner/uninstall`) has been in this repo since the beginning,
 * reachable only from the CLI. This module is what puts it on screen.
 *
 * Two decisions worth stating, because they differ from the package's own
 * `uninstallApp()`:
 *
 *   - **The Trash, by default.** The package does `rm -rf`. Removing an app
 *     you use every day is a mistake someone will make, and one that is
 *     recoverable from Finder is a different class of mistake to one that is
 *     not. `bulkDelete` gives us that, plus the protected-path check and the
 *     lifetime-freed history every other delete in the app records.
 *   - **The user chooses.** The scan lists every remnant with its size and
 *     lets rows be unticked. A licence file living in Application Support is
 *     indistinguishable from a cache to any heuristic, and re-entering a
 *     licence key is a worse afternoon than leaving 4 KB on the disk.
 */

const appListCache = new TtlCache<InstalledApp[]>(5 * 60_000)
const appSizeCache = new TtlCache<Record<string, number>>(15 * 60_000)
let appListInFlight: Promise<InstalledApp[]> | null = null

export interface InstalledApp {
  name: string
  bundleId: string
  version: string
  path: string
  installedAt: string | null
  sizeBytes: number | null
}

/**
 * Every third-party app that can be uninstalled.
 *
 * Sizes are omitted here and filled in by {@link appSizes}: sizing 120 app
 * bundles is a `du` per bundle, which is seconds of work the list does not
 * need in order to render.
 */
export async function listInstalledApps(): Promise<{ apps: InstalledApp[], cached: boolean }> {
  const hit = appListCache.get('apps')
  if (hit)
    return { apps: hit, cached: true }

  if (!appListInFlight) {
    appListInFlight = (async () => {
      const discovered = await discoverApps(false)
      const sizes = appSizeCache.get('sizes') ?? {}
      const apps: InstalledApp[] = discovered.map(app => ({
        name: app.name,
        bundleId: app.bundleId,
        version: app.version,
        path: app.path,
        installedAt: app.installDate ? app.installDate.toISOString() : null,
        sizeBytes: sizes[app.path] ?? null,
      }))
      appListCache.set('apps', apps)
      return apps
    })().finally(() => {
      appListInFlight = null
    })
  }

  const apps = await appListInFlight
  return { apps, cached: false }
}

/** Bundle sizes, keyed by path. Ten at a time, so the disk is busy but not thrashed. */
export async function appSizes(
  onUpdate?: (sizes: Record<string, number>) => void,
  signal?: AbortSignal,
): Promise<Record<string, number>> {
  const hit = appSizeCache.get('sizes')
  if (hit)
    return hit

  const { apps } = await listInstalledApps()
  const sizes: Record<string, number> = {}
  const BATCH = 10

  for (let i = 0; i < apps.length; i += BATCH) {
    if (signal?.aborted) break
    const batch = apps.slice(i, i + BATCH)
    const measured = await Promise.all(batch.map(async (app) => {
      if (signal?.aborted) return null
      const size = await measureDirSize(app.path)
      // Left out rather than sent as 0: the list shows a dash for a size it
      // does not have, and nothing for an app that takes no space.
      return size.measured || size.bytes > 0 ? [app.path, size.bytes] as const : null
    }))
    if (signal?.aborted) break
    const known = measured.filter(entry => entry !== null)
    for (const [appPath, size] of known)
      sizes[appPath] = size
    onUpdate?.(Object.fromEntries(known))
  }

  if (!signal?.aborted) {
    appSizeCache.set('sizes', sizes)
    // Patch the cached app list in place so the next request gets populated sizes
    // immediately without triggering another bundle discovery pass.
    const cachedApps = appListCache.get('apps')
    if (cachedApps) {
      appListCache.set('apps', cachedApps.map(app => ({ ...app, sizeBytes: sizes[app.path] ?? app.sizeBytes })))
    }
  }
  return sizes
}

export function invalidateAppCaches(): void {
  appListCache.clear()
  appSizeCache.clear()
}

export interface RemnantRow {
  path: string
  displayPath: string
  type: RemnantType
  typeLabel: string
  icon: string
  sizeBytes: number
  sizeFormatted: string
  /** True when the path is on the user's never-delete list. */
  protected: boolean
  /**
   * True when removing it needs administrator rights this process does not
   * have — anything under `/Library`, which is every launch daemon and every
   * system-wide receipt.
   */
  needsAdmin: boolean
  /** True for data the user built up. Shown, and never ticked for them. */
  holdsUserData: boolean
}

export interface AppScanResult {
  app: {
    name: string
    bundleId: string
    version: string
    path: string
    sizeBytes: number
    sizeFormatted: string
  }
  remnants: RemnantRow[]
  totalRemnantBytes: number
  totalRemnantFormatted: string
  totalBytes: number
  totalFormatted: string
}

export function shortPath(
  target: string,
  home: string = HOME,
  platform: NodeJS.Platform = process.platform,
): string {
  if (!target || !home)
    return target

  if (platform === 'win32') {
    const cleanHome = home.replace(/[\\/]+$/, '')
    const lowerTarget = target.toLowerCase()
    const lowerHome = cleanHome.toLowerCase()
    if (lowerTarget === lowerHome)
      return '~'
    if (lowerTarget.startsWith(`${lowerHome}\\`) || lowerTarget.startsWith(`${lowerHome}/`))
      return `~${target.slice(cleanHome.length)}`
    return target
  }

  return target.startsWith(`${home}/`) ? `~${target.slice(home.length)}` : target
}

export interface RemnantAdminOptions {
  home?: string
  platform?: NodeJS.Platform
  env?: Record<string, string | undefined>
}

export function remnantNeedsAdmin(targetPath: string, options: RemnantAdminOptions = {}): boolean {
  const platform = options.platform ?? process.platform
  const home = options.home ?? HOME
  const env = options.env ?? process.env

  if (platform === 'win32') {
    const userRoots = [home, env.LOCALAPPDATA, env.APPDATA, env.TEMP, env.TMP]
      .filter((entry): entry is string => Boolean(entry && path.win32.isAbsolute(entry)))
    return !userRoots.some(root => isWithinDirFor(targetPath, root, 'win32'))
  }

  return !isWithinDirFor(targetPath, home, platform) && !isWithinDirFor(targetPath, '/Applications', platform)
}

export function adminSkipReason(platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32')
    return 'Needs administrator rights. Remove it from an elevated terminal.'
  return 'Needs administrator rights. Remove it in Terminal with sudo.'
}

/** Everything this app has left around the system, sized and ready to review. */
export async function scanApp(appPath: string): Promise<AppScanResult | null> {
  const info = await getAppInfo(appPath)
  if (!info?.bundleId || info.isSystemApp)
    return null

  const { apps } = await listInstalledApps()
  const [remnants, protectedPaths, bundle] = await Promise.all([
    findRemnants(info, { installedBundleIds: apps.map(entry => entry.bundleId) }),
    protectedPathSet(),
    measureDirSize(appPath),
  ])

  const sized: AppInfo = { ...info, sizeBytes: bundle.bytes }
  const summary = summarizeRemnants(sized, remnants)
  const remnantsMeasured = remnants.every(remnant => !remnant.unmeasured)

  return {
    app: {
      name: info.name,
      bundleId: info.bundleId,
      version: info.version,
      path: info.path,
      sizeBytes: bundle.bytes,
      sizeFormatted: formatMeasured(bundle.bytes, bundle.measured),
    },
    remnants: remnants.map((remnant: AppRemnant) => {
      const presentation = remnantPresentation(remnant.type)
      return {
        path: remnant.path,
        displayPath: shortPath(remnant.path),
        type: remnant.type,
        typeLabel: presentation.label,
        icon: presentation.icon,
        sizeBytes: remnant.sizeBytes,
        sizeFormatted: formatMeasured(remnant.sizeBytes, !remnant.unmeasured),
        protected: protectedPaths.has(path.resolve(remnant.path)),
        holdsUserData: remnant.holdsUserData === true,
        needsAdmin: remnantNeedsAdmin(remnant.path),
      }
    }),
    totalRemnantBytes: summary.totalRemnantSize,
    totalRemnantFormatted: formatMeasured(summary.totalRemnantSize, remnantsMeasured),
    totalBytes: summary.totalSize,
    totalFormatted: formatMeasured(summary.totalSize, remnantsMeasured && bundle.measured),
  }
}

/**
 * Remove an app and the remnants the caller selected.
 *
 * Every path is re-derived from a fresh remnant scan rather than trusted from
 * the request: the client sends a list, and this only acts on the members of
 * that list which the scan itself produced. Without that check the endpoint
 * would be "delete any path you name", wearing an uninstaller's clothes.
 */
export async function uninstall(
  appPath: string,
  requestedPaths: string[],
  mode: DeleteMode,
): Promise<{ outcome: BulkDeleteOutcome, app: string } | null> {
  const app = await getAppInfo(appPath)
  if (!app?.bundleId || app.isSystemApp)
    return null

  const { apps } = await listInstalledApps()
  const scope = { installedBundleIds: apps.map(entry => entry.bundleId) }
  const allowed = new Set([app.path, ...findRemnantPaths(app, scope).filter(existsSync)].map(target => path.resolve(target)))
  const targets = requestedPaths
    .map(p => path.resolve(p))
    .filter(p => allowed.has(p))

  if (targets.length === 0)
    return { outcome: { succeeded: [], failed: [], skipped: [], freedBytes: 0, freedFormatted: '0 B' }, app: app.name }

  const outcome = await bulkDelete(targets, mode, 'uninstall', {
    first: { path: app.path, otherwise: `${app.name} could not be removed, so its files were kept.` },
  })

  // The skip reason `isPathSafe` gives for `/Library/...` is "outside home
  // directory", which reads as a bug rather than as the permission boundary it
  // is. Say what is actually true and what to do about it.
  outcome.skipped = outcome.skipped.map(entry => (
    entry.reason === 'Path is outside home directory'
      ? { path: entry.path, reason: adminSkipReason() }
      : entry
  ))

  invalidateAppCaches()
  return { outcome, app: app.name }
}
