import type { CleanCategory } from '@system-cleaner/core'

export interface CleanTarget {
  id: string
  name: string
  path: string
  description: string
  category: CleanCategory
  icon: string
  /** If true, clean contents only (don't remove the directory itself) */
  contentsOnly: boolean
  /** If true, requires elevated permissions */
  requiresSudo: boolean
  /**
   * What the user loses by cleaning this.
   *
   * `safe` — the app rebuilds or re-downloads it and nothing is gone for good.
   * `caution` — real content: chat transcripts, downloaded models, VM boxes.
   * Nothing stops you cleaning a `caution` target, but "Select All" leaves it
   * alone, because the largest entries on a developer machine are session
   * history and one careless Select All should not wipe it.
   */
  risk: 'safe' | 'caution'
  /** Glob patterns for files to skip within this target */
  skipPatterns?: string[]
}

export interface CleanScanResult {
  target: CleanTarget
  sizeBytes: number
  sizeFormatted: string
  /** The folder took too long to measure, so `sizeBytes` is a floor. */
  unmeasured?: boolean
  exists: boolean
  itemCount: number
}

export interface CleanResult {
  targetId: string
  targetName: string
  /** Bytes whose directory entries went away. */
  freedBytes: number
  freedFormatted: string
  /** False when the size was not known in time. The clean happened; its size is what is missing. */
  measured?: boolean
  /**
   * Bytes the filesystem actually gave back, or null if it could not be read.
   *
   * Not the same thing as `freedBytes`, and the gap is the point. Unlinking a
   * file a process holds open removes its directory entry at once and frees
   * none of its blocks until the holder closes it, so a walk-based count can
   * report hundreds of megabytes the disk never returned.
   */
  reclaimedBytes: number | null
  /** True when a substantial delete freed almost nothing, which means something still holds those files open. */
  heldOpen: boolean
  errors: string[]
  skipped: string[]
  success: boolean
}

export interface CleanOptions {
  dryRun?: boolean
  verbose?: boolean
  categories?: CleanCategory[]
  skipTargets?: string[]
  /**
   * Let `cleanAll` include `caution` targets. Off by default, for the same
   * reason the app's Select All leaves them out: a bulk clean should never be
   * how someone loses session history or downloaded models.
   */
  includeCaution?: boolean
  onProgress?: (targetId: string, status: string) => void
}

export interface BrowserProfile {
  browser: string
  browserIcon: string
  profilePath: string
  cachePaths: string[]
  /**
   * Caches every profile of this browser shares. Kept apart from `cachePaths`
   * so a browser with four profiles does not count them four times.
   */
  sharedCachePaths: string[]
  cookiePaths: string[]
  historyPaths: string[]
  serviceWorkerPaths: string[]
  localStoragePaths: string[]
}
