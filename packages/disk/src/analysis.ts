import * as fs from 'node:fs'
import * as path from 'node:path'
import { HOME, classifyByGit, formatBytes, getDirSizes, pathExists, refusesDeletion } from '@system-cleaner/core'
import type { DiskEntry, DiskUsageByCategory, LargeFile, ProjectArtifact } from './types'
import { categorizeFile, getAllCategories, getProjectArtifactPatterns } from './categories'
import { flattenTree, scanDirectory } from './scanner'

/**
 * Analyze disk usage by file category
 */
export function analyzeByCategory(tree: DiskEntry): DiskUsageByCategory[] {
  const totals = new Map<string, { size: number, count: number }>()
  const allEntries = flattenTree(tree)
  let totalSize = 0

  for (const entry of allEntries) {
    if (entry.isDirectory || entry.aggregate)
      continue
    const cat = categorizeFile(entry.name)
    const existing = totals.get(cat) || { size: 0, count: 0 }
    existing.size += entry.sizeBytes
    existing.count++
    totals.set(cat, existing)
    totalSize += entry.sizeBytes
  }

  const categories = getAllCategories()
  const result: DiskUsageByCategory[] = []

  for (const cat of categories) {
    const data = totals.get(cat.category)
    if (!data || data.size === 0)
      continue
    result.push({
      category: cat.category,
      label: cat.label,
      icon: cat.icon,
      sizeBytes: data.size,
      sizeFormatted: formatBytes(data.size),
      fileCount: data.count,
      percentage: totalSize > 0 ? Math.round((data.size / totalSize) * 100) : 0,
      color: cat.color,
    })
  }

  // Add "other" for uncategorized files
  const otherData = totals.get('other')
  if (otherData && otherData.size > 0) {
    result.push({
      category: 'other',
      label: 'Other Files',
      icon: 'i-f7-folder-fill',
      sizeBytes: otherData.size,
      sizeFormatted: formatBytes(otherData.size),
      fileCount: otherData.count,
      percentage: totalSize > 0 ? Math.round((otherData.size / totalSize) * 100) : 0,
      color: '#98989d',
    })
  }

  return result.sort((a, b) => b.sizeBytes - a.sizeBytes)
}

/**
 * Find the N largest files in a directory tree
 */
export function findLargestFiles(tree: DiskEntry, count = 50): LargeFile[] {
  const files: LargeFile[] = []

  function walk(entry: DiskEntry): void {
    // `aggregate` nodes stand for "everything else in this folder". Listing one
    // as the largest file on the disk would be a lie with a real path on it.
    if (!entry.isDirectory && !entry.aggregate) {
      files.push({
        path: entry.path,
        name: entry.name,
        sizeBytes: entry.sizeBytes,
        sizeFormatted: formatBytes(entry.sizeBytes),
        modifiedAt: entry.modifiedAt || new Date(),
        category: categorizeFile(entry.name),
      })
    }
    if (entry.children) {
      for (const child of entry.children)
        walk(child)
    }
  }

  walk(tree)
  files.sort((a, b) => b.sizeBytes - a.sizeBytes)
  return files.slice(0, count)
}

/**
 * Scan for project build artifacts that can be cleaned up
 */
/**
 * Files that mean "a build happens here", so a directory beside one of them
 * was probably produced rather than written.
 *
 * Matching a bare directory name is not enough on its own, and the gap is not
 * theoretical: with `Documents` among the roots, a synthetic non-developer
 * tree produced `Insurance/2024/coverage` and `Music/Pods` as `safe`, one
 * click from deletion. `coverage`, `Pods`, `build`, `dist`, `vendor` and
 * `target` are ordinary English words before they are build output.
 */
const PROJECT_MARKERS = [
  'package.json',
  'bun.lock',
  'deps.yaml',
  'Cargo.toml',
  'go.mod',
  'build.zig',
  'pyproject.toml',
  'requirements.txt',
  'Gemfile',
  'composer.json',
  'pom.xml',
  'build.gradle',
  'build.gradle.kts',
  'Package.swift',
  'Podfile',
  'pubspec.yaml',
  'mix.exs',
  'CMakeLists.txt',
  'Makefile',
  'tsconfig.json',
]

const PROJECT_MARKER_SET = new Set(['.git', ...PROJECT_MARKERS])

/** True when this directory is plausibly the root of a project. */
function looksLikeProjectEntries(entryNames: Set<string>): boolean {
  for (const marker of PROJECT_MARKER_SET) {
    if (entryNames.has(marker))
      return true
  }
  return false
}

/**
 * True when the candidate is itself a checkout rather than build output.
 *
 * `pantry` is a vendored runtime directory in this project and the name of a
 * repository, and on the machine this was written against both existed:
 * fourteen vendored directories, and a 665 MB clone of pantry-pm/pantry whose
 * parent folder simply collects repositories. The clone matched on name, was
 * classified `safe`, and `cleanDirectory` would have removed every entry
 * including `.git`. Nothing in this app goes through the Trash, so that is a
 * repository and any unpushed work in it, gone.
 */
async function isCheckoutAsync(dir: string): Promise<boolean> {
  try {
    await fs.promises.access(path.join(dir, '.git'))
    return true
  }
  catch {
    return false
  }
}

export const DEFAULT_PROJECT_ROOTS: string[] = [
  // Checked in order and skipped when absent, so listing several conventions
  // costs nothing. The original four were `Code`, `Projects`, `Developer` and
  // `Work` under HOME, which found 11 artifacts on a machine that had 2012:
  // the repositories were in `~/Documents/Projects`, and a scanner that finds
  // nothing reads exactly like a machine that is already clean.
  'Code',
  'Projects',
  'Developer',
  'Work',
  'src',
  'dev',
  'repos',
  'git',
  'Sites',
  'Documents',
].map(dir => path.join(HOME, dir))

export interface ArtifactScanCallbacks {
  onProgress?: (info: { root: string, visited: number, found: number }) => void
  onBatch?: (batch: ProjectArtifact[]) => void
  signal?: AbortSignal
}

export async function findProjectArtifacts(
  searchPaths: string[] = DEFAULT_PROJECT_ROOTS,
  maxDepth = 4,
  /**
   * Below this, an artifact is noise rather than a finding. On a real machine
   * 1803 `dist` directories came to 2.9 GB and 82% of them were under a
   * megabyte — a list nobody can read, hiding the dozen entries that matter.
   */
  minSizeBytes = 1_000_000,
  callbacks?: ArtifactScanCallbacks,
): Promise<ProjectArtifact[]> {
  const allSized: ProjectArtifact[] = []
  const seenPaths = new Set<string>()
  const patterns = getProjectArtifactPatterns()
  const patternNames = new Set(patterns.map(p => p.dirName))

  const walkState = { visited: 0 }
  for (const searchPath of searchPaths) {
    if (callbacks?.signal?.aborted)
      break
    if (!pathExists(searchPath))
      continue
    callbacks?.onProgress?.({ root: searchPath, visited: walkState.visited, found: allSized.length })
    const rootArtifacts: ProjectArtifact[] = []
    await scanForArtifacts(searchPath, 0, maxDepth, patternNames, patterns, rootArtifacts, walkState, callbacks?.signal)

    const fresh = rootArtifacts.filter((a) => {
      if (seenPaths.has(a.path))
        return false
      seenPaths.add(a.path)
      return true
    })
    if (fresh.length === 0)
      continue

    // Size each root's candidates immediately and stream them to the UI so
    // findings appear within the first second instead of waiting for every root.
    const measured = await getDirSizes(fresh.map(a => a.path), 10_000)
    for (const artifact of fresh) {
      artifact.sizeBytes = measured[artifact.path] ?? 0
      artifact.sizeFormatted = formatBytes(artifact.sizeBytes)
    }

    const sized = fresh.filter(a => a.sizeBytes >= minSizeBytes)
    if (sized.length === 0)
      continue

    // Ask git in one batch per root so tracked/unverified directories are gated
    // before they ever reach the UI.
    const disposition = await classifyByGit(sized.map(a => a.path))
    for (const artifact of sized) {
      artifact.git = disposition.get(artifact.path) ?? 'unknown'
      if (refusesDeletion(artifact.git))
        artifact.risk = 'blocked'
    }

    sized.sort((a, b) => b.sizeBytes - a.sizeBytes)
    allSized.push(...sized)
    callbacks?.onBatch?.(sized)
    callbacks?.onProgress?.({ root: searchPath, visited: walkState.visited, found: allSized.length })
  }

  return allSized.sort((a, b) => b.sizeBytes - a.sizeBytes)
}

/**
 * Lockfiles, in no particular order — any one of them makes an install
 * reproducible enough that re-downloading is a cost rather than a gamble.
 */
const LOCKFILE_NAMES = ['bun.lock', 'bun.lockb', 'pnpm-lock.yaml', 'yarn.lock', 'package-lock.json']

function hasLockfileEntries(entryNames: Set<string>): boolean {
  return LOCKFILE_NAMES.some(name => entryNames.has(name))
}

const WALK_CONCURRENCY = 8
const WALK_YIELD_EVERY = 32

async function scanForArtifacts(
  dirPath: string,
  depth: number,
  maxDepth: number,
  patternNames: Set<string>,
  patterns: { dirName: string, type: string, label: string, risk: 'safe' | 'caution' }[],
  artifacts: ProjectArtifact[],
  walkState: { visited: number },
  signal?: AbortSignal,
): Promise<void> {
  if (depth > maxDepth || signal?.aborted)
    return

  if (++walkState.visited % WALK_YIELD_EVERY === 0)
    await new Promise<void>(resolve => setTimeout(resolve, 0))

  // Asynchronous on purpose. This walk runs inside the app's agent, which
  // also serves every page and API call. With `readdirSync` the whole walk ran
  // without once yielding (awaiting a resolved promise only drains
  // microtasks), so a cold Developer Junk scan froze the entire app for
  // seconds at a time: pages, figures, even the HTML for the next screen
  // waited behind it. One awaited read per directory hands the event loop
  // back between directories.
  let entries: fs.Dirent[]
  try {
    entries = await fs.promises.readdir(dirPath, { withFileTypes: true })
  }
  catch {
    return
  }

  const entryNames = new Set(entries.map(e => e.name))
  const isProject = looksLikeProjectEntries(entryNames)
  const lockfilePresent = hasLockfileEntries(entryNames)
  const subdirs: string[] = []

  for (const entry of entries) {
    if (!entry.isDirectory())
      continue
    if (entry.name.startsWith('.') && !patternNames.has(entry.name))
      continue

    const fullPath = path.join(dirPath, entry.name)

    if (patternNames.has(entry.name)) {
      // Two gates before this counts as build output. Without them the
      // scanner offered a 665 MB git clone and a folder of insurance PDFs,
      // both marked safe, both one click from an unrecoverable delete.
      if (!isProject || await isCheckoutAsync(fullPath)) {
        subdirs.push(fullPath)
        continue
      }

      const pattern = patterns.find(p => p.dirName === entry.name)!
      let mtime = new Date()
      try {
        mtime = (await fs.promises.stat(fullPath)).mtime
      }
      catch { /* skip */ }

      // Determine project name from parent directory
      const projectName = path.basename(dirPath)

      // `node_modules` is `safe` on the grounds that it comes back from a
      // command and a network round-trip. That holds while a lockfile is
      // there to come back to. Without one the restored tree is whatever the
      // registry resolves today, which is not necessarily what was deleted —
      // so the name alone no longer justifies putting it in Select All.
      const missingLockfile = entry.name === 'node_modules' && !lockfilePresent

      artifacts.push({
        path: fullPath,
        type: pattern.type,
        sizeBytes: 0,
        sizeFormatted: '...',
        projectName,
        lastModified: mtime,
        label: missingLockfile ? `${pattern.label} (no lockfile)` : pattern.label,
        risk: missingLockfile ? 'caution' : pattern.risk,
        // Settled in one batch once the list is final; see findProjectArtifacts.
        git: 'unversioned',
      })
      // Don't recurse into artifact directories
      continue
    }

    subdirs.push(fullPath)
  }

  if (depth < maxDepth && subdirs.length > 0) {
    for (let i = 0; i < subdirs.length; i += WALK_CONCURRENCY) {
      await Promise.all(
        subdirs.slice(i, i + WALK_CONCURRENCY).map(sub =>
          scanForArtifacts(sub, depth + 1, maxDepth, patternNames, patterns, artifacts, walkState, signal),
        ),
      )
    }
  }
}

/**
 * Get a summary of disk usage for the home directory
 */
export async function getHomeDirSummary(): Promise<{ tree: DiskEntry, scanTimeMs: number }> {
  const result = await scanDirectory(HOME, {
    maxDepth: 2,
    timeoutMs: 5000,
  })
  return { tree: result.tree, scanTimeMs: result.scanTimeMs }
}
