import type * as fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import process from 'node:process'
import { isMacOS } from '@system-cleaner/core'

/**
 * What a file occupies, as opposed to how long it is.
 *
 * The two part ways for sparse files (a Docker or VM disk that claims 60 GB
 * and holds 8), for files APFS compressed, and for iCloud files whose contents
 * are not on this Mac at all. Every figure that promises space back has to be
 * the first number, because that is all a delete can return.
 */

/** Windows reports no usable block count; see `billedBytes` in core's dirsize. */
const BLOCKS_ARE_REAL = process.platform !== 'win32'

type Sized = Pick<fs.Stats, 'size' | 'blocks'>

/** Bytes this file occupies, or its length where that is all there is. */
export function allocatedBytes(stat: Sized): number {
  return BLOCKS_ARE_REAL && typeof stat.blocks === 'number' ? stat.blocks * 512 : stat.size
}

/** True for a file with a length and nothing stored for it. */
export function occupiesNothing(stat: Sized): boolean {
  return stat.size > 0 && allocatedBytes(stat) === 0
}

/** `SF_DATALESS` from `sys/stat.h`: the contents live with a file provider. */
const SF_DATALESS = 0x40000000

const STAT_BATCH = 200

/**
 * Which of these files would have to be downloaded to be read.
 *
 * Occupying no blocks is necessary and not sufficient: APFS keeps a small
 * compressed file inside its own metadata, and those are perfectly readable
 * (621 of them in Finder and Calculator alone on the Mac this was checked on).
 * The flag that settles it is not in `fs.Stats`, so ask `stat`, which reads it
 * without fetching anything. Callers pass only files that
 * {@link occupiesNothing}, so this is almost always an empty list.
 *
 * A file `stat` cannot describe counts as dataless. Skipping a readable image
 * costs one missing match; opening the other kind starts a download.
 */
export function datalessFiles(paths: string[], statBin = '/usr/bin/stat'): Set<string> {
  const dataless = new Set<string>()
  if (!isMacOS)
    return dataless

  for (let i = 0; i < paths.length; i += STAT_BATCH) {
    const batch = paths.slice(i, i + STAT_BATCH)
    const res = spawnSync(statBin, ['-f', '%Xf %N', '--', ...batch], { encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'] })
    const present = new Set<string>()
    for (const line of (typeof res.stdout === 'string' ? res.stdout : '').split('\n')) {
      const space = line.indexOf(' ')
      const flags = Number.parseInt(line.slice(0, space), 16)
      if (space > 0 && Number.isFinite(flags) && (flags & SF_DATALESS) === 0)
        present.add(line.slice(space + 1))
    }
    for (const file of batch) {
      if (!present.has(file))
        dataless.add(file)
    }
  }
  return dataless
}
