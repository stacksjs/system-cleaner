import { describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { crc32, patchPeSubsystemGui, writeStandaloneHomeApp } from '../scripts/home-app-bundle'

/** Build a minimal synthetic PE32+ header with Subsystem = 3 (Console). */
function syntheticPeConsole(size = 256): Buffer {
  const buf = Buffer.alloc(size, 0)
  buf[0] = 0x4D // 'M'
  buf[1] = 0x5A // 'Z'
  const peOff = 0x80
  buf.writeUInt32LE(peOff, 0x3C)
  buf.write('PE\0\0', peOff, 'ascii')
  const optOff = peOff + 24
  buf.writeUInt16LE(0x20B, optOff) // PE32+
  buf.writeUInt32LE(0x12345678, optOff + 64) // CheckSum
  buf.writeUInt16LE(3, optOff + 68) // IMAGE_SUBSYSTEM_WINDOWS_CUI
  return buf
}

describe('home-app packaging helpers', () => {
  it('computes standard IEEE 802.3 CRC-32', () => {
    expect(crc32(Buffer.from('123456789', 'ascii'))).toBe(0xCBF43926)
  })

  it('patches Windows PE32+ Subsystem from Console (3) to GUI (2) and zeroes CheckSum', () => {
    const pe = syntheticPeConsole()
    expect(patchPeSubsystemGui(pe)).toBe(true)
    const optOff = 0x80 + 24
    expect(pe.readUInt16LE(optOff + 68)).toBe(2)
    expect(pe.readUInt32LE(optOff + 64)).toBe(0)
  })

  it('rejects non-PE binaries cleanly', () => {
    expect(patchPeSubsystemGui(Buffer.from([0xCF, 0xFA, 0xED, 0xFE, 0, 0, 0, 0]))).toBe(false)
  })

  it('appends a verifiable HOMEAPP1 trailer and strips prior trailers on re-compile', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-home-app-test-'))
    try {
      const baseExe = path.join(tmp, 'home-app.exe')
      const out1 = path.join(tmp, 'out1.exe')
      const out2 = path.join(tmp, 'out2.exe')
      fs.writeFileSync(baseExe, syntheticPeConsole(512))

      const js1 = 'console.log("first");'
      writeStandaloneHomeApp(baseExe, js1, out1, { windowsGui: true })
      const b1 = fs.readFileSync(out1)
      expect(b1.length).toBe(512 + js1.length + 20)
      expect(b1.subarray(b1.length - 8).toString('ascii')).toBe('HOMEAPP1')
      expect(Number(b1.readBigUInt64LE(b1.length - 20))).toBe(js1.length)
      expect(b1.readUInt32LE(b1.length - 12)).toBe(crc32(Buffer.from(js1, 'utf8')))
      expect(b1.readUInt16LE(0x80 + 24 + 68)).toBe(2)

      // Re-compiling from an already-compiled binary strips the first trailer instead of doubling it
      const js2 = 'console.log("second-longer");'
      writeStandaloneHomeApp(out1, js2, out2)
      const b2 = fs.readFileSync(out2)
      expect(b2.length).toBe(512 + js2.length + 20)
      expect(b2.subarray(512, 512 + js2.length).toString('utf8')).toBe(js2)
    }
    finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })
})
