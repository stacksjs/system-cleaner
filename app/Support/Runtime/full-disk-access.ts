import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'

export type ProbeStatus = 'readable' | 'denied' | 'missing'

export interface FullDiskAccessOptions {
  platform?: NodeJS.Platform
  sandboxed?: boolean
  homeDir?: string
  probe?: (target: string, kind: 'file' | 'dir') => ProbeStatus
}

function defaultProbe(target: string, kind: 'file' | 'dir'): ProbeStatus {
  try {
    if (kind === 'dir') {
      fs.readdirSync(target)
      return 'readable'
    }
    const fd = fs.openSync(target, fs.constants.O_RDONLY)
    fs.closeSync(fd)
    return 'readable'
  }
  catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code
    if (code === 'EPERM' || code === 'EACCES')
      return 'denied'
    return 'missing'
  }
}

/**
 * Check whether this process holds macOS Full Disk Access without triggering a
 * TCC permission prompt.
 *
 * Reading `TCC.db` or `~/Library/Safari` fails silently with `EPERM` when Full
 * Disk Access is not granted and succeeds when it is; macOS never shows an
 * interactive dialog for these paths. Returns `true` off macOS, inside the Mac
 * App Store sandbox (which uses home-folder bookmarks instead), or when none of
 * the probe paths exist.
 */
export function hasFullDiskAccess(options?: FullDiskAccessOptions): boolean {
  const platform = options?.platform ?? process.platform
  if (platform !== 'darwin' || options?.sandboxed === true)
    return true

  const homeDir = options?.homeDir ?? os.homedir()
  const probe = options?.probe ?? defaultProbe
  const targets: Array<[string, 'file' | 'dir']> = [
    [path.join(homeDir, 'Library', 'Application Support', 'com.apple.TCC', 'TCC.db'), 'file'],
    ['/Library/Application Support/com.apple.TCC/TCC.db', 'file'],
    [path.join(homeDir, 'Library', 'Safari'), 'dir'],
  ]

  let sawDenied = false
  for (const [target, kind] of targets) {
    const status = probe(target, kind)
    if (status === 'readable')
      return true
    if (status === 'denied')
      sawDenied = true
  }

  return !sawDenied
}
