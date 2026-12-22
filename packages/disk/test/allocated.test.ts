import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'
import { allocatedBytes, datalessFiles, occupiesNothing } from '../src/allocated'
import { findProjectArtifacts } from '../src/analysis'
import { categorizeFile } from '../src/categories'
import { findDuplicates } from '../src/duplicates'
import { scanLargeFiles } from '../src/large-files'
import { scanDirectory } from '../src/scanner'

/**
 * Figures that promise space back, checked against files that are longer than
 * what they occupy. Everything here is sparse, so the lengths cost no disk.
 */

const MB = 1024 * 1024
const POSIX = process.platform !== 'win32'
let root: string

beforeEach(() => {
  root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'system-cleaner-allocated-'))
})

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

/** A file `length` bytes long of which only the first `stored` are written. */
function sparse(name: string, length: number, stored = 0): string {
  const file = path.join(root, name)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, Buffer.alloc(stored, 1))
  fs.truncateSync(file, length)
  return file
}

describe('allocatedBytes', () => {
  it('uses the length where no block count is reported', () => {
    expect(allocatedBytes({ size: 1000 } as fs.Stats)).toBe(1000)
  })

  it.skipIf(!POSIX)('uses blocks everywhere else, including none at all', () => {
    expect(allocatedBytes({ size: 1000, blocks: 8 })).toBe(4096)
    expect(occupiesNothing({ size: 1000, blocks: 0 })).toBe(true)
    expect(occupiesNothing({ size: 0, blocks: 0 }), 'an empty file').toBe(false)
  })
})

describe.skipIf(!POSIX)('large files', () => {
  it('lists a sparse disk image at what it occupies, and keeps its length', () => {
    sparse('vm/Docker.raw', 200 * MB, 2 * MB)
    const { files, totalBytes } = scanLargeFiles({ roots: [root], minSizeBytes: MB })

    expect(files).toHaveLength(1)
    expect(files[0].sizeBytes).toBeGreaterThanOrEqual(2 * MB)
    expect(files[0].sizeBytes).toBeLessThan(10 * MB)
    expect(files[0].logicalBytes).toBe(200 * MB)
    expect(totalBytes).toBe(files[0].sizeBytes)
    expect(files[0].category).toBe('disk-image')
  })

  it('does not call a file large for a length it does not occupy', () => {
    sparse('empty.img', 200 * MB)
    expect(scanLargeFiles({ roots: [root], minSizeBytes: 100 * MB }).matched).toBe(0)
  })

  it('sizes a bundle the same way', () => {
    sparse('Disk.sparsebundle/bands/0', 200 * MB, 2 * MB)
    const [bundle] = scanLargeFiles({ roots: [root], minSizeBytes: MB }).files
    expect(bundle.isBundle).toBe(true)
    expect(bundle.sizeBytes).toBeLessThan(10 * MB)
    expect(bundle.logicalBytes).toBe(200 * MB)
  })
})

describe.skipIf(!POSIX)('disk usage', () => {
  it('counts a loose sparse file at what it occupies, as du does for folders', async () => {
    sparse('disk.img', 200 * MB, 2 * MB)
    const { tree } = await scanDirectory(root)
    expect(tree.sizeBytes).toBeGreaterThanOrEqual(2 * MB)
    expect(tree.sizeBytes).toBeLessThan(10 * MB)
  })
})

describe('categorizeFile', () => {
  it('knows the Docker disk from a camera raw file', () => {
    expect(categorizeFile('Docker.raw')).toBe('disk-image')
    expect(categorizeFile('IMG_0042.raw')).toBe('image')
  })
})

describe('duplicates', () => {
  const payload = Buffer.alloc(200_000, 7)

  function pair(): void {
    fs.writeFileSync(path.join(root, 'a.bin'), payload)
    fs.copyFileSync(path.join(root, 'a.bin'), path.join(root, 'b.bin'))
  }

  // `copyFile` clones on APFS, so this pair may share every block. Nothing
  // here can tell, and the result has to admit it.
  it('labels what copies on one volume would free as an upper bound', () => {
    pair()
    const result = findDuplicates({ roots: [root], minSizeBytes: 1024 })
    expect(result.groups[0].wastedBytes).toBe(200_000)
    expect(result.groups[0].wastedIsUpperBound).toBe(true)
    expect(result.wastedIsUpperBound).toBe(true)
  })

  it('has nothing to hedge when it found nothing', () => {
    expect(findDuplicates({ roots: [root] }).wastedIsUpperBound).toBe(false)
  })

  it.skipIf(!POSIX)('counts sparse copies at what they occupy', () => {
    sparse('a.img', 20 * MB, 2 * MB)
    sparse('b.img', 20 * MB, 2 * MB)
    const [group] = findDuplicates({ roots: [root] }).groups
    expect(group.sizeBytes).toBe(20 * MB)
    expect(group.wastedBytes).toBeGreaterThanOrEqual(2 * MB)
    expect(group.wastedBytes).toBeLessThan(10 * MB)
    expect(group.files.every(f => f.freeableBytes === group.wastedBytes)).toBe(true)
  })

  it.skipIf(!POSIX)('does not read files whose contents are only in iCloud', () => {
    pair()
    // Identical all the way through, so reading them would make them a group.
    const evicted = [sparse('c.bin', payload.length), sparse('d.bin', payload.length)]
    const scan = (dataless: string[]) => {
      const asked: string[] = []
      const { groups } = findDuplicates({
        roots: [root],
        minSizeBytes: 1024,
        findDataless: (paths) => {
          asked.push(...paths)
          return new Set(dataless)
        },
      })
      expect(asked.sort(), 'only files with no blocks are asked about').toEqual(evicted)
      return groups.map(g => g.files.map(f => f.name).sort()).sort()
    }

    expect(scan([])).toEqual([['a.bin', 'b.bin'], ['c.bin', 'd.bin']])
    expect(scan(evicted)).toEqual([['a.bin', 'b.bin']])
  })
})

describe.skipIf(process.platform !== 'darwin')('datalessFiles', () => {
  /** A stand-in for `stat -f '%Xf %N' -- …` reporting one set of flags. */
  function fakeStat(flags: string): string {
    const script = path.join(root, `stat-${flags}`)
    fs.writeFileSync(script, `#!/bin/sh\nshift 3\nfor f in "$@"; do echo "${flags} $f"; done\n`, { mode: 0o755 })
    return script
  }

  it('does not mistake a readable file with no blocks for an evicted one', () => {
    const hole = sparse('with spaces.img', MB)
    expect(occupiesNothing(fs.lstatSync(hole))).toBe(true)
    expect(datalessFiles([hole])).toEqual(new Set())
  })

  it('reads the flag macOS sets, alone or beside others', () => {
    const file = sparse('a.jpg', MB)
    expect(datalessFiles([file], fakeStat('40000000'))).toEqual(new Set([file]))
    expect(datalessFiles([file], fakeStat('40000060'))).toEqual(new Set([file]))
    // UF_COMPRESSED: small, stored inline, and fine to read.
    expect(datalessFiles([file], fakeStat('20'))).toEqual(new Set())
  })

  it('assumes the worst about a file it could not ask about', () => {
    const file = sparse('a.jpg', MB)
    expect(datalessFiles([file], path.join(root, 'no-such-stat'))).toEqual(new Set([file]))
  })
})

describe.skipIf(!POSIX)('project artifacts', () => {
  it('keeps one that was too big to size in time, marked as such', async () => {
    const project = path.join(root, 'app')
    fs.mkdirSync(path.join(project, 'node_modules'), { recursive: true })
    fs.writeFileSync(path.join(project, 'package.json'), '{}')
    fs.writeFileSync(path.join(project, 'bun.lock'), '')

    expect(await findProjectArtifacts([root]), 'empty, so below the floor').toEqual([])

    // A folder that may not be listed takes the same path as one that timed
    // out, without a ten second wait.
    if (process.getuid?.() === 0)
      return
    fs.chmodSync(path.join(project, 'node_modules'), 0o000)
    try {
      const [artifact] = await findProjectArtifacts([root])
      expect(artifact.unmeasured).toBe(true)
      expect(artifact.sizeFormatted).toBe('Not measured')
    }
    finally {
      fs.chmodSync(path.join(project, 'node_modules'), 0o755)
    }
  })
})
