import * as fs from 'node:fs'
import * as path from 'node:path'
import process from 'node:process'

const HOME_APP_TRAILER_MAGIC = Buffer.from('HOMEAPP1', 'ascii')
const TRAILER_SIZE = 20 // [u64 len][u32 crc32][8-byte magic]

const HOME_APP_BUILTIN_FILTER = /^(?:node:|bun:|fs$|fs\/promises$|path$|os$|process$|crypto$|child_process$|events$|url$|util$|stream\/consumers$|zlib$|tty$|readline$|stream$|buffer$)/

export const HOME_APP_CLI_SHIMS: Record<string, string> = {
  'node:buffer': 'module.exports = { Buffer: globalThis.Buffer, default: { Buffer: globalThis.Buffer } };',
  'buffer': 'module.exports = { Buffer: globalThis.Buffer, default: { Buffer: globalThis.Buffer } };',
  'node:tty': 'module.exports = { isatty: () => false, ReadStream: class {}, WriteStream: class {} };',
  'tty': 'module.exports = { isatty: () => false, ReadStream: class {}, WriteStream: class {} };',
  'node:readline': 'const rl = { createInterface: () => ({ question: (_q, cb) => cb && cb(""), close() {}, on() { return this; }, once() { return this; } }), emitKeypressEvents() {}, cursorTo() {}, clearLine() {}, moveCursor() {}, clearScreenDown() {} }; module.exports = { ...rl, default: rl };',
  'readline': 'const rl = { createInterface: () => ({ question: (_q, cb) => cb && cb(""), close() {}, on() { return this; }, once() { return this; } }), emitKeypressEvents() {}, cursorTo() {}, clearLine() {}, moveCursor() {}, clearScreenDown() {} }; module.exports = { ...rl, default: rl };',
  'node:stream': 'const { EventEmitter } = globalThis.__zigjs_require("node:events"); class Stream extends EventEmitter {} module.exports = { Stream, Readable: Stream, Writable: Stream, Duplex: Stream, Transform: Stream, PassThrough: Stream, default: Stream };',
  'stream': 'const { EventEmitter } = globalThis.__zigjs_require("node:events"); class Stream extends EventEmitter {} module.exports = { Stream, Readable: Stream, Writable: Stream, Duplex: Stream, Transform: Stream, PassThrough: Stream, default: Stream };',
}

const RUNTIME_PRELUDE = [
  'if(typeof globalThis.performance==="undefined")globalThis.performance={now:()=>Date.now()};',
  'if(!globalThis.process.stdin)globalThis.process.stdin={isTTY:false,on(){return this},once(){return this},off(){return this},removeListener(){return this},resume(){return this},pause(){return this},setRawMode(){return this}};',
  'if(globalThis.Bun&&!globalThis.Bun.stdout){const _so={_std:1},_se={_std:2},_bw=globalThis.Bun.write.bind(globalThis.Bun);globalThis.Bun.stdout=_so;globalThis.Bun.stderr=_se;globalThis.Bun.write=async(d,data)=>{if(d===_so||d===_se){const t=typeof data==="string"?data:new TextDecoder().decode(data instanceof Uint8Array?data:new Uint8Array(data));(d===_se?globalThis.process.stderr:globalThis.process.stdout).write(t);return t.length}return _bw(d,data)}};',
  'const _fsM=globalThis.__zigjs_require("node:fs");if(_fsM&&_fsM.realpathSync&&!_fsM.realpathSync.native)_fsM.realpathSync.native=_fsM.realpathSync;',
  'const _osM=globalThis.__zigjs_require("node:os");if(!_osM.networkInterfaces)_osM.networkInterfaces=()=>({});',
  'const _oST=globalThis.setTimeout,_oCT=globalThis.clearTimeout,_oSI=globalThis.setInterval,_oCI=globalThis.clearInterval;',
  'globalThis.clearTimeout=(t)=>_oCT(t&&typeof t==="object"&&"_id" in t?t._id:t);',
  'globalThis.clearInterval=(t)=>_oCI(t&&typeof t==="object"&&"_id" in t?t._id:t);',
  'globalThis.setTimeout=(f,d,...a)=>{const id=_oST(f,d,...a);if(id&&typeof id==="object"&&typeof id.unref==="function")return id;return{_id:id,[Symbol.toPrimitive](){return id},unref(){return this},ref(){return this}}};',
  'globalThis.setInterval=(f,d,...a)=>{const id=_oSI(f,d,...a);if(id&&typeof id==="object"&&typeof id.unref==="function")return id;return{_id:id,[Symbol.toPrimitive](){return id},unref(){return this},ref(){return this}}};',
].join('\n')

/**
 * Bundle a TypeScript/JS entrypoint into a single minified JS bundle ready to
 * execute under `home-app` (on macOS, Linux, or Windows).
 */
export async function bundleForHomeApp(
  entrypoint: string,
  virtualOutfile: string,
  options: { minify?: boolean, shims?: Record<string, string> } = {},
): Promise<string> {
  const shims = options.shims ?? HOME_APP_CLI_SHIMS
  const built = await Bun.build({
    entrypoints: [entrypoint],
    target: 'browser',
    format: 'esm',
    minify: options.minify ?? true,
    define: {
      'import.meta.url': JSON.stringify(`file:///${virtualOutfile.replace(/\\/g, '/').replace(/^\/+/, '')}`),
      'import.meta.dir': JSON.stringify(path.dirname(virtualOutfile)),
    },
    plugins: [{
      name: 'home-app-runtime-builtins',
      setup(build) {
        build.onResolve({ filter: HOME_APP_BUILTIN_FILTER }, args => ({
          path: args.path,
          namespace: 'home-app-builtin',
        }))
        build.onLoad({ filter: /.*/, namespace: 'home-app-builtin' }, args => ({
          contents: shims[args.path] ?? `module.exports = globalThis.__zigjs_require(${JSON.stringify(args.path)});`,
          loader: 'js',
        }))
      },
    }],
  })
  if (!built.success) {
    throw new Error(`Bundling ${entrypoint} for home-app failed: ${built.logs.map(l => l.message).join('; ')}`)
  }
  const rawCode = (await built.outputs[0].text())
    .replace(/^#![^\n]*\n/, '')
    .replace(/\bimport\s+([$\w]+)\s+from\s*["'](?:node:)?process["'];?/g, 'const $1=globalThis.process;')
  return `(async () => {\n${RUNTIME_PRELUDE}\n${rawCode}\n})().catch(e => { console.error(e && e.stack ? e.stack : String(e)); process.exit(1); });\n`
}

/**
 * Patch a Windows PE32/PE32+ binary's Optional Header Subsystem field from
 * Console (3) to Windows GUI (2) so launching the executable does not flash a
 * console window. Mirrors `home-app patch-gui`.
 */
export function patchPeSubsystemGui(bytes: Buffer): boolean {
  if (bytes.length < 0x40 || bytes[0] !== 0x4D || bytes[1] !== 0x5A) // 'MZ'
    return false
  const peOff = bytes.readUInt32LE(0x3C)
  if (peOff + 24 + 70 > bytes.length)
    return false
  if (bytes[peOff] !== 0x50 || bytes[peOff + 1] !== 0x45 || bytes[peOff + 2] !== 0 || bytes[peOff + 3] !== 0)
    return false
  const optOff = peOff + 24
  const magic = bytes.readUInt16LE(optOff)
  if (magic !== 0x10B && magic !== 0x20B)
    return false
  bytes.writeUInt16LE(2, optOff + 68) // IMAGE_SUBSYSTEM_WINDOWS_GUI
  bytes.writeUInt32LE(0, optOff + 64) // Zero PE CheckSum
  return true
}

/** Standard IEEE 802.3 CRC-32 (matches `std.hash.Crc32.hash` in `home-app`). */
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++)
      c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1)
    table[i] = c >>> 0
  }
  return table
})()

export function crc32(data: Uint8Array): number {
  let c = 0xFFFFFFFF
  for (let i = 0; i < data.length; i++)
    c = CRC32_TABLE[(c ^ data[i]) & 0xFF] ^ (c >>> 8)
  return (c ^ 0xFFFFFFFF) >>> 0
}

/**
 * Assemble a standalone `home-app` executable by appending the `HOMEAPP1`
 * trailer `[u64 payload_len][u32 crc32]["HOMEAPP1"]` to a base `home-app`
 * binary. Works identically on macOS, Linux, and Windows (including cross-host).
 */
export function writeStandaloneHomeApp(
  runtimeBinaryPath: string,
  bundleSource: string,
  outfile: string,
  options: { windowsGui?: boolean } = {},
): void {
  let base = Buffer.from(fs.readFileSync(runtimeBinaryPath))
  // Strip any existing HOMEAPP1 / ZIGJSAPP trailer if re-compiling from a compiled binary.
  if (base.length >= TRAILER_SIZE) {
    const tailMagic = base.subarray(base.length - 8).toString('ascii')
    if (tailMagic === 'HOMEAPP1' || tailMagic === 'ZIGJSAPP') {
      const prevLen = Number(base.readBigUInt64LE(base.length - TRAILER_SIZE))
      if (prevLen > 0 && prevLen <= base.length - TRAILER_SIZE)
        base = base.subarray(0, base.length - TRAILER_SIZE - prevLen)
    }
  }

  if (options.windowsGui)
    patchPeSubsystemGui(base)

  const payload = Buffer.from(bundleSource, 'utf8')
  const trailer = Buffer.alloc(TRAILER_SIZE)
  trailer.writeBigUInt64LE(BigInt(payload.length), 0)
  trailer.writeUInt32LE(crc32(payload), 8)
  HOME_APP_TRAILER_MAGIC.copy(trailer, 12)

  fs.mkdirSync(path.dirname(outfile), { recursive: true })
  fs.writeFileSync(outfile, Buffer.concat([base, payload, trailer]))
  if (process.platform !== 'win32' && !outfile.endsWith('.exe'))
    fs.chmodSync(outfile, 0o755)
}
