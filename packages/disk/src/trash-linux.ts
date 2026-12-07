import * as fs from 'node:fs'
import * as path from 'node:path'
import process from 'node:process'
import { buildLinuxPaths } from '@system-cleaner/core'

/**
 * Format a FreeDesktop.org Trash Specification `.trashinfo` file body.
 *
 * Per https://specifications.freedesktop.org/trash-spec/1.0/:
 * - `Path` is URL-encoded (preserving `/`)
 * - `DeletionDate` uses `YYYY-MM-DDTHH:MM:SS` in local time
 */
export function formatTrashInfo(originalPath: string, now: Date = new Date()): string {
  const encodedPath = originalPath
    .split('/')
    .map(seg => encodeURIComponent(seg))
    .join('/')

  const pad = (n: number): string => String(n).padStart(2, '0')
  const deletionDate = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
    + `T${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`

  return `[Trash Info]\nPath=${encodedPath}\nDeletionDate=${deletionDate}\n`
}

/**
 * Pick a collision-free entry name inside `Trash/files` and `Trash/info` and
 * atomically reserve the `.trashinfo` file with `O_EXCL` (`wx`) before moving
 * the payload, matching the FreeDesktop.org Trash Spec race-avoidance rules.
 */
function reserveTrashSlot(
  trashFilesDir: string,
  trashInfoDir: string,
  originalPath: string,
  infoBody: string,
): { entryName: string, destFile: string, infoFile: string } {
  const base = path.basename(originalPath)
  const ext = path.extname(base)
  const stem = ext && ext !== base ? base.slice(0, -ext.length) : base

  for (let attempt = 0; attempt < 1000; attempt++) {
    const candidate = attempt === 0
      ? base
      : ext && ext !== base
        ? `${stem}.${attempt + 1}${ext}`
        : `${base}.${attempt + 1}`
    const infoFile = path.join(trashInfoDir, `${candidate}.trashinfo`)
    const destFile = path.join(trashFilesDir, candidate)

    if (fs.existsSync(destFile))
      continue

    try {
      fs.writeFileSync(infoFile, infoBody, { flag: 'wx', mode: 0o600 })
      return { entryName: candidate, destFile, infoFile }
    }
    catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST')
        continue
      throw err
    }
  }

  throw new Error(`Could not reserve unique Trash entry for ${base}`)
}

/**
 * Move a file or directory into the user's FreeDesktop.org Trash
 * (`$XDG_DATA_HOME/Trash/{files,info}`).
 */
export async function moveToFreeDesktopTrash(
  absPath: string,
  env: Record<string, string | undefined> = process.env,
): Promise<{ ok: boolean, error?: string, trashedPath?: string, infoPath?: string }> {
  try {
    const l = buildLinuxPaths(env)
    await fs.promises.mkdir(l.trashFiles, { recursive: true, mode: 0o700 })
    await fs.promises.mkdir(l.trashInfo, { recursive: true, mode: 0o700 })

    const infoBody = formatTrashInfo(absPath)
    const { destFile, infoFile } = reserveTrashSlot(l.trashFiles, l.trashInfo, absPath, infoBody)

    try {
      await fs.promises.rename(absPath, destFile)
    }
    catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EXDEV') {
        // Cross-filesystem move: copy payload then remove original.
        await fs.promises.cp(absPath, destFile, { recursive: true, preserveTimestamps: true })
        await fs.promises.rm(absPath, { recursive: true, force: true })
      }
      else {
        // Roll back the reserved .trashinfo so Trash/info stays consistent.
        await fs.promises.rm(infoFile, { force: true }).catch(() => {})
        throw err
      }
    }

    return { ok: true, trashedPath: destFile, infoPath: infoFile }
  }
  catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

export async function moveManyToFreeDesktopTrash(
  paths: string[],
  env: Record<string, string | undefined> = process.env,
): Promise<{ ok: boolean, error?: string }> {
  for (const p of paths) {
    const res = await moveToFreeDesktopTrash(path.resolve(p), env)
    if (!res.ok) return res
  }
  return { ok: true }
}
