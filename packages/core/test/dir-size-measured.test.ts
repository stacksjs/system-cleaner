import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as path from 'node:path'
import process from 'node:process'
import { NEEDS_PORTABLE_SIZER } from '../src/dirsize'
import { getDirSize, getDirSizes, measureDirSize, measureDirSizes } from '../src/system'
import { makeTmpDir } from './_tmp'

/**
 * A folder too large to size in time came back as 0 bytes, the same answer as
 * an empty one, so the biggest finding on the disk was the likeliest to be
 * filtered out. These pin the difference, and that the older functions still
 * answer with plain numbers.
 */

let tmp: ReturnType<typeof makeTmpDir>
let full: string
let empty: string
const spawn = Bun.spawn
const patched = Bun as unknown as { spawn: unknown }

beforeEach(() => {
  tmp = makeTmpDir('measured')
  full = path.join(tmp.dir, 'full')
  empty = path.join(tmp.dir, 'empty')
  fs.mkdirSync(full)
  fs.mkdirSync(empty)
  fs.writeFileSync(path.join(full, 'a.bin'), Buffer.alloc(64 * 1024, 1))
})

afterEach(() => {
  patched.spawn = spawn
  tmp.cleanup()
})

/** Stand in for `du` with a script that sees the paths `du` was given. */
function fakeDu(script: string): void {
  patched.spawn = (argv: string[], options: Parameters<typeof spawn>[1]) =>
    spawn(['sh', '-c', script, 'du', ...argv.slice(argv.indexOf('--') + 1)], options)
}

describe('a size that was measured', () => {
  it('covers full, empty and missing folders', async () => {
    expect((await measureDirSize(full)).measured).toBe(true)
    expect((await measureDirSize(full)).bytes).toBeGreaterThanOrEqual(64 * 1024)
    expect((await measureDirSize(empty)).measured).toBe(true)
    expect(await measureDirSize(path.join(tmp.dir, 'gone'))).toEqual({ bytes: 0, measured: true })
  })

  it('reports nothing unmeasured for a batch that finished', async () => {
    const gone = path.join(tmp.dir, 'gone')
    const { sizes, unmeasured } = await measureDirSizes([full, empty, gone])
    expect(sizes[full]).toBeGreaterThanOrEqual(64 * 1024)
    expect(sizes[gone]).toBe(0)
    expect(unmeasured).toEqual({})
  })
})

describe.skipIf(NEEDS_PORTABLE_SIZER)('a size that was not', () => {
  it('says so when the time ran out, instead of claiming 0', async () => {
    fakeDu('sleep 5')
    expect(await measureDirSize(full, 100)).toEqual({ bytes: 0, measured: false, reason: 'timeout' })
    expect(await getDirSize(full, 100)).toBe(0)
  })

  it('names only the folders of a batch that did not finish', async () => {
    fakeDu('case "$1" in */empty) printf "8\\t%s\\n" "$1";; esac; sleep 5')
    const { sizes, unmeasured } = await measureDirSizes([empty, full], 100)
    expect(sizes).toEqual({ [empty]: 8192, [full]: 0 })
    expect(unmeasured).toEqual({ [full]: 'timeout' })
    expect(await getDirSizes([empty, full], 100)).toEqual({ [empty]: 8192, [full]: 0 })
  })

  it('does not read a line that was cut off mid-path as another folder', async () => {
    const short = path.join(tmp.dir, 'fu')
    fs.mkdirSync(short)
    // "…/full" killed two letters early is exactly the name of its neighbour.
    fakeDu(`[ $# -gt 1 ] && printf '900\\t%s' '${short}'; sleep 5`)
    const { sizes, unmeasured } = await measureDirSizes([short, full], 100)
    expect(sizes[short]).toBe(0)
    expect(Object.keys(unmeasured).sort()).toEqual([short, full].sort())
  })

  it.skipIf(process.getuid?.() === 0)('says so when the folder may not be opened', async () => {
    fs.chmodSync(full, 0o000)
    try {
      expect((await measureDirSize(full)).reason).toBe('unreadable')
      const { unmeasured } = await measureDirSizes([empty, full])
      expect(unmeasured).toEqual({ [full]: 'unreadable' })
    }
    finally {
      fs.chmodSync(full, 0o755)
    }
  })

  it.skipIf(process.getuid?.() === 0)('still trusts a total with one unreadable folder inside it', async () => {
    const locked = path.join(full, 'locked')
    fs.mkdirSync(locked, { mode: 0o000 })
    try {
      const measurement = await measureDirSize(full)
      expect(measurement.measured).toBe(true)
      expect(measurement.bytes).toBeGreaterThanOrEqual(64 * 1024)
    }
    finally {
      fs.chmodSync(locked, 0o755)
    }
  })
})
