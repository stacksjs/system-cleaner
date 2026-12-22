import * as fs from 'node:fs'
import * as path from 'node:path'
import { HOME, exec, shellEscape } from '@system-cleaner/core'

/**
 * Find and count .DS_Store files in the home directory (up to 5 levels deep).
 * Matches Mole's clean_ds_store_tree with the same exclusion patterns.
 */
export async function findDsStoreFiles(): Promise<{ paths: string[], count: number }> {
  // -xdev keeps `find` on the same filesystem as $HOME so it can't wander
  // into iCloud Drive sync points, Time Machine snapshots, NFS shares, or
  // mounted external drives — those make the 30s timer fire on partial
  // results and silently truncate the file list.
  const result = await exec(
    `find ${shellEscape(HOME)} -xdev -maxdepth 5 `
    + `-path "*/Library/Mobile Documents" -prune -o `
    + `-path "*/Library/Application Support/MobileSync" -prune -o `
    + `-path "*/Library/Developer" -prune -o `
    + `-path "*/.Trash" -prune -o `
    + `-path "*/node_modules" -prune -o `
    + `-path "*/.git" -prune -o `
    + `-path "*/Library/Caches" -prune -o `
    // `find` exits 1 when it meets one folder it may not read, which every home
    // folder has. The paths it did print are still right, so only a timeout
    // counts as a failure.
    + `-type f -name ".DS_Store" -print 2>/dev/null; true`,
    { timeout: 30_000 },
  )

  if (!result.ok)
    return { paths: [], count: 0 }

  const paths = result.stdout.split('\n').filter(Boolean)
  return { paths, count: paths.length }
}

/**
 * Remove all .DS_Store files found in the home directory.
 */
export async function cleanDsStoreFiles(): Promise<{ removed: number, errors: number }> {
  const { paths } = await findDsStoreFiles()
  let removed = 0
  let errors = 0

  const BATCH_SIZE = 16
  for (let i = 0; i < paths.length; i += BATCH_SIZE) {
    const results = await Promise.all(paths.slice(i, i + BATCH_SIZE).map(async (p) => {
      try {
        await fs.promises.unlink(p)
        return true
      }
      catch {
        return false
      }
    }))
    for (const ok of results) {
      if (ok) removed++
      else errors++
    }
  }

  return { removed, errors }
}

/**
 * Find and remove incomplete downloads (.download, .crdownload, .part).
 * Checks lsof in a single batched invocation to skip actively downloading
 * files without spawning one subprocess per file.
 */
export async function findIncompleteDownloads(): Promise<{ path: string, name: string, sizeBytes: number }[]> {
  const downloadsDir = path.join(HOME, 'Downloads')
  const result = await exec(
    `find ${shellEscape(downloadsDir)} -maxdepth 1 -type f \\( -name "*.download" -o -name "*.crdownload" -o -name "*.part" \\) 2>/dev/null; true`,
    { timeout: 5000 },
  )

  if (!result.ok || !result.stdout)
    return []

  const candidates = result.stdout.split('\n').filter(Boolean)
  if (candidates.length === 0)
    return []

  const openPaths = new Set<string>()
  const LSOF_BATCH = 50
  for (let i = 0; i < candidates.length; i += LSOF_BATCH) {
    const escaped = candidates.slice(i, i + LSOF_BATCH).map(p => shellEscape(p)).join(' ')
    const lsofResult = await exec(`lsof -F n -- ${escaped} 2>/dev/null`, { timeout: 5000 })
    if (lsofResult.stdout) {
      for (const line of lsofResult.stdout.split('\n')) {
        if (line.startsWith('n') && line.length > 1)
          openPaths.add(line.slice(1))
      }
    }
  }

  const files: { path: string, name: string, sizeBytes: number }[] = []
  await Promise.all(candidates.map(async (filePath) => {
    if (openPaths.has(filePath))
      return // Skip active downloads
    try {
      const stat = await fs.promises.stat(filePath)
      files.push({
        path: filePath,
        name: path.basename(filePath),
        sizeBytes: stat.size,
      })
    }
    catch { /* skip */ }
  }))

  return files
}

/**
 * Remove incomplete downloads.
 */
export async function cleanIncompleteDownloads(): Promise<{ removed: number, freedBytes: number }> {
  const files = await findIncompleteDownloads()
  let removed = 0
  let freedBytes = 0

  await Promise.all(files.map(async (file) => {
    try {
      await fs.promises.unlink(file.path)
      removed++
      freedBytes += file.sizeBytes
    }
    catch { /* skip */ }
  }))

  return { removed, freedBytes }
}
