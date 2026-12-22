import { afterAll, describe, expect, it } from 'bun:test'
import { Buffer } from 'node:buffer'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { deflateRawSync } from 'node:zlib'
import { largestZipEntry, runtimeOf } from '../scripts/fetch-home-app'
import { writeStandaloneHomeApp } from '../scripts/home-app-bundle'

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'fetch-home-app-'))
afterAll(() => fs.rmSync(folder, { recursive: true, force: true }))

/** A zip with only the fields a reader needs. */
function zip(files: Record<string, Buffer>): Buffer {
  const locals: Buffer[] = []
  const entries: Buffer[] = []
  let offset = 0
  for (const [name, data] of Object.entries(files)) {
    const packed = deflateRawSync(data)
    const local = Buffer.alloc(30)
    local.write('PK\x03\x04', 'latin1')
    local.writeUInt16LE(name.length, 26)
    const entry = Buffer.alloc(46)
    entry.write('PK\x01\x02', 'latin1')
    entry.writeUInt16LE(8, 10)
    entry.writeUInt32LE(packed.length, 20)
    entry.writeUInt16LE(name.length, 28)
    entry.writeUInt32LE(offset, 42)
    locals.push(local, Buffer.from(name), packed)
    entries.push(entry, Buffer.from(name))
    offset += local.length + name.length + packed.length
  }
  const end = Buffer.alloc(22)
  end.write('PK\x05\x06', 'latin1')
  end.writeUInt16LE(Object.keys(files).length, 10)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, ...entries, end])
}

describe('fetch-home-app', () => {
  it('gets back exactly the runtime a CLI was compiled with', () => {
    const runtime = Buffer.from(Array.from({ length: 5000 }, (_, i) => (i * 7) % 251))
    const base = path.join(folder, 'runtime')
    const compiled = path.join(folder, 'cli')
    fs.writeFileSync(base, runtime)
    writeStandaloneHomeApp(base, 'console.log("app")', compiled)

    const archive = zip({ 'README.md': Buffer.from('short'), 'cli': fs.readFileSync(compiled) })
    expect(runtimeOf(largestZipEntry(archive)).equals(runtime)).toBe(true)
  })

  it('refuses a file with no app on the end', () => {
    expect(() => runtimeOf(Buffer.alloc(100))).toThrow('not an executable')
    expect(() => largestZipEntry(Buffer.alloc(100))).toThrow('not a zip')
  })
})
