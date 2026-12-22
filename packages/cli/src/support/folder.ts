import * as fs from 'node:fs'
import * as path from 'node:path'
import { HOME } from '@system-cleaner/core'
import { CliError } from './ui'

/**
 * Resolve a folder named on the command line, or say what is wrong with it.
 *
 * The scanners skip what they cannot open, so a mistyped path came back as a
 * successful scan of 0 B.
 */
export function requireFolder(input: string | undefined): string {
  const folder = path.resolve((input || HOME).replace(/^~(?=$|[\\/])/, HOME))
  let stat: fs.Stats
  try {
    stat = fs.statSync(folder)
  }
  catch (err) {
    throw new CliError((err as NodeJS.ErrnoException).code === 'ENOENT'
      ? `No such folder: ${folder}`
      : `Could not read ${folder}: ${(err as Error).message}`)
  }
  if (!stat.isDirectory())
    throw new CliError(`Not a folder: ${folder}`)
  try {
    fs.opendirSync(folder).closeSync()
  }
  catch {
    throw new CliError(`Could not read ${folder}. Grant your terminal Full Disk Access, or check the folder's permissions.`)
  }
  return folder
}

/** A path as a person would type it. */
export function shortPath(target: string): string {
  return target.startsWith(`${HOME}${path.sep}`) ? `~${target.slice(HOME.length)}` : target
}
