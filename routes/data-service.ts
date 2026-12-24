import { exec, getDirSizes, HOME, isPermissionGated, SANDBOXED, TtlCache, usageOf } from '@system-cleaner/core'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { CLEAN_TARGETS, getAllExtensions } from '@system-cleaner/clean'
import { discoverStartupItems } from '@system-cleaner/uninstall'

const startupCache = new TtlCache<Awaited<ReturnType<typeof discoverStartupItems>>>(60_000)
const extensionsCache = new TtlCache<ReturnType<typeof getAllExtensions>>(60_000)
const extensionSizesCache = new TtlCache<Record<string, number>>(5 * 60_000)
const diskInfoCache = new TtlCache<Record<string, unknown>>(30_000)
let diskInfoInFlight: Promise<Record<string, unknown>> | null = null
interface CleanupTargetsEntry {
  targets: Array<{
    id: string
    name: string
    path: string
    icon: string
    desc: string
    category: string
    risk: 'safe' | 'caution'
  }>
  protectedTargets: Array<{
    id: string
    name: string
    path: string
    category: string
  }>
}

const cleanupTargetsCache = new TtlCache<CleanupTargetsEntry>(5 * 60_000)

async function safeExecAsync(cmd: string, fallback = ''): Promise<string> {
  const res = await exec(cmd, { timeout: 5000 })
  return res.ok ? res.stdout : fallback
}

export async function getStartupItemsCached() {
  const hit = startupCache.get('items')
  if (hit) return { items: hit, cached: true }
  const items = await discoverStartupItems()
  startupCache.set('items', items)
  return { items, cached: false }
}

export function getExtensionsCached() {
  const hit = extensionsCache.get('list')
  if (hit) return { extensions: hit, cached: true }
  const extensions = getAllExtensions()
  extensionsCache.set('list', extensions)
  return { extensions, cached: false }
}

export function invalidateStartupCache(): void {
  startupCache.clear()
}

export function invalidateExtensionsCache(): void {
  extensionsCache.clear()
  extensionSizesCache.clear()
}

/**
 * Forget how much free space the volume had.
 *
 * The 30-second TTL is right for a screen that polls and wrong for the moment
 * immediately after a delete, which is the one time the number is guaranteed
 * to have changed and the one time somebody is watching it. Without this, a
 * clean that genuinely freed gigabytes is followed by a re-read of the figure
 * from before the clean.
 */
export function invalidateDiskInfoCache(): void {
  diskInfoCache.clear()
}

/**
 * Extension sizes, measured separately from the list.
 *
 * Walking every version directory of every extension across every profile is
 * seconds of work, and the list is useful before the numbers arrive — same
 * two-phase shape as `/installed-apps`.
 */
export async function getExtensionSizesCached(
  onUpdate?: (sizes: Record<string, number>) => void,
  signal?: AbortSignal,
) {
  const hit = extensionSizesCache.get('sizes')
  if (hit) return { sizes: hit, cached: true }

  const { extensions } = getExtensionsCached()
  const sizes: Record<string, number> = {}
  const CONCURRENCY = 8
  for (let i = 0; i < extensions.length; i += CONCURRENCY) {
    if (signal?.aborted) break
    const batch = extensions.slice(i, i + CONCURRENCY)
    const measured = await getDirSizes(batch.map(ext => ext.path))
    const chunk: Record<string, number> = {}
    for (const extension of batch) {
      const bytes = measured[extension.path] ?? 0
      sizes[extension.id] = bytes
      chunk[extension.id] = bytes
    }
    onUpdate?.(chunk)
  }
  if (!signal?.aborted)
    extensionSizesCache.set('sizes', sizes)
  return { sizes, cached: false }
}

export async function getSystemDiskInfoCached() {
  const hit = diskInfoCache.get('disk')
  if (hit) return { ...hit, cached: true }

  if (!diskInfoInFlight) {
    diskInfoInFlight = (async () => {
      let diskTotal = 0
      let diskFree = 0
      let diskPurgeable = 0

      if (SANDBOXED || process.platform !== 'darwin') {
        const usage = await usageOf(HOME)
        diskTotal = usage?.totalBytes ?? 0
        diskFree = usage?.freeBytes ?? 0
      }
      else {
        const [dfOut, diskInfo] = await Promise.all([
          safeExecAsync('df -k / 2>/dev/null'),
          safeExecAsync('diskutil info / 2>/dev/null'),
        ])
        const parts = dfOut.split('\n')[1]?.split(/\s+/)
        if (parts) {
          diskTotal = (Number.parseInt(parts[1], 10) || 0) * 1024
          diskFree = (Number.parseInt(parts[3], 10) || 0) * 1024
        }
        const purgeMatch = diskInfo.match(/Purgeable.*?(\d[\d.]*)\s*(GB|MB|TB)/i)
        if (purgeMatch) {
          const val = Number.parseFloat(purgeMatch[1])
          const unit = purgeMatch[2].toUpperCase()
          diskPurgeable = val * (unit === 'TB' ? 1e12 : unit === 'GB' ? 1e9 : 1e6)
        }
      }

      const diskUsed = diskTotal - diskFree
      const diskPct = diskTotal > 0 ? Math.round((diskUsed / diskTotal) * 100) : 0

      const fmt = (bytes: number) => {
        if (bytes >= 1e12) return `${(bytes / 1e12).toFixed(2)} TB`
        if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(2)} GB`
        if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`
        if (bytes >= 1e3) return `${(bytes / 1e3).toFixed(0)} KB`
        return `${bytes} B`
      }

      const payload = {
        // The disk view labels the scan root with this. It cannot come from a
        // `<script server>` block: the packaged app serves prerendered HTML, so
        // whatever a server script computed would be the build machine's home
        // directory, frozen.
        homeName: path.basename(HOME) || HOME,
        diskTotal,
        diskFree,
        diskUsed,
        diskPct,
        diskPurgeable,
        fDiskUsed: fmt(diskUsed),
        fDiskFree: fmt(diskFree),
        fDiskTotal: fmt(diskTotal),
        fDiskPurgeable: fmt(diskPurgeable),
        fDiskPct: String(diskPct),
        fDiskBarStyle: `width: ${diskPct}%;${diskPct > 90 ? ' background: linear-gradient(90deg, #ff453a, #ff453a);' : diskPct > 75 ? ' background: linear-gradient(90deg, #ff9f0a, #ff9f0a);' : ''}`,
        cached: false,
      }
      // No total means the disk did not answer, which is worth asking again.
      if (diskTotal > 0) diskInfoCache.set('disk', payload)
      return payload
    })().finally(() => {
      diskInfoInFlight = null
    })
  }

  return await diskInfoInFlight
}

export function invalidateCleanupTargetsCache(): void {
  cleanupTargetsCache.clear()
}

export function getCleanupTargetsCached(refresh = false) {
  if (!refresh) {
    const hit = cleanupTargetsCache.get('targets')
    if (hit) {
      return {
        targets: hit.targets,
        protectedTargets: hit.protectedTargets,
        protectedCount: hit.protectedTargets.length,
        cached: true,
      }
    }
  }

  const targets: CleanupTargetsEntry['targets'] = []
  const protectedTargets: CleanupTargetsEntry['protectedTargets'] = []

  for (const t of CLEAN_TARGETS) {
    if (t.requiresSudo || isPermissionGated(t.path))
      continue

    let st: fs.Stats
    try {
      st = fs.statSync(t.path)
    }
    catch {
      continue
    }

    if (!st.isDirectory() && t.contentsOnly)
      continue

    // On macOS, stat() succeeds on TCC-protected folders (Safari, Mail, Trash,
    // Chrome, Discord, sharedfilelist) even when opendir()/readdir() fails with
    // EPERM. Probe with opendir() up front so Quick Clean never lists targets
    // that are guaranteed to fail — and surfaces a Full Disk Access notice
    // instead.
    if (st.isDirectory()) {
      try {
        const dh = fs.opendirSync(t.path)
        dh.closeSync()
      }
      catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code
        if (code === 'EPERM' || code === 'EACCES') {
          protectedTargets.push({ id: t.id, name: t.name, path: t.path, category: t.category })
        }
        continue
      }
    }
    else {
      try {
        fs.accessSync(path.dirname(t.path), fs.constants.W_OK)
      }
      catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code
        if (code === 'EPERM' || code === 'EACCES') {
          protectedTargets.push({ id: t.id, name: t.name, path: t.path, category: t.category })
        }
        continue
      }
    }

    targets.push({
      id: t.id,
      name: t.name,
      path: t.path,
      icon: t.icon,
      desc: t.description,
      category: t.category,
      risk: t.risk,
    })
  }

  cleanupTargetsCache.set('targets', { targets, protectedTargets })
  return { targets, protectedTargets, protectedCount: protectedTargets.length, cached: false }
}

/**
 * The set Quick Clean sweeps, as one list.
 *
 * `risk !== 'caution'` is the screen's own rule for what Select All takes
 * (see `safeIds()` in the cleanup view), and the menu bar shows a number that
 * has to mean the same thing as the button under it. Deriving it twice is how
 * a tray comes to advertise 4 GB that the app then declines to remove, so
 * both read this.
 */
export function safeCleanTargets(): Array<{ id: string, name: string, path: string }> {
  return getCleanupTargetsCached()
    .targets
    .filter(t => t.risk !== 'caution')
    .map(t => ({ id: t.id, name: t.name, path: t.path }))
}

export async function getDashboardStatsCached() {
  const { items: startupItems, cached: startupCached } = await getStartupItemsCached()
  const { extensions, cached: extCached } = getExtensionsCached()

  return {
    enabledStartup: startupItems.filter(i => !i.disabled).length,
    disabledStartup: startupItems.filter(i => i.disabled).length,
    totalStartup: startupItems.length,
    extensions: extensions.length,
    cached: startupCached && extCached,
  }
}
