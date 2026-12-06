#!/usr/bin/env bun
/* eslint-disable ts/no-top-level-await */
// Compiles the `system-cleaner` CLI into standalone binaries and zips each one
// for the GitHub release.
//
// The release workflow attaches exactly what this produces, so adding a target
// here is the only place that needs editing.
//
// macOS is the only RELEASE target. The CLI reads `~/Library`, `/Applications`
// and `df -k`, so a build for anywhere else compiles and then finds nothing on
// the first command.
//
// Windows is built but not released, behind --preview. Now that the CLI
// refuses a command the platform cannot carry out, that binary fails honestly:
// `system-cleaner clean` on Windows names the missing feature and exits 1,
// rather than reporting 0 B reclaimable and looking like a clean machine. That
// makes it worth compiling in CI, where it guards the toolchain and catches
// the next change that assumes a POSIX path. It is not worth shipping until
// the capability flags in @system-cleaner/core turn true.
// See stacksjs/system-cleaner#23.
//
// Apple silicon only, also on purpose: Bun stopped publishing a
// `bun-darwin-x64` runtime as of 1.4, so `--target=bun-darwin-x64` fails at
// the download step rather than producing an Intel binary. Re-add the target
// here if that ever comes back.

import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'

const ZIG_JS_BUILTIN_FILTER = /^(?:node:|bun:|fs$|fs\/promises$|path$|os$|process$|crypto$|child_process$|events$|url$|util$|stream\/consumers$|zlib$|tty$|readline$|stream$|buffer$)/

const CLI_SHIMS: Record<string, string> = {
  'node:buffer': 'module.exports = { Buffer: globalThis.Buffer, default: { Buffer: globalThis.Buffer } };',
  'buffer': 'module.exports = { Buffer: globalThis.Buffer, default: { Buffer: globalThis.Buffer } };',
  'node:tty': 'module.exports = { isatty: () => false, ReadStream: class {}, WriteStream: class {} };',
  'tty': 'module.exports = { isatty: () => false, ReadStream: class {}, WriteStream: class {} };',
  'node:readline': 'const rl = { createInterface: () => ({ question: (_q, cb) => cb && cb(""), close() {}, on() { return this; }, once() { return this; } }), emitKeypressEvents() {}, cursorTo() {}, clearLine() {}, moveCursor() {}, clearScreenDown() {} }; module.exports = { ...rl, default: rl };',
  'readline': 'const rl = { createInterface: () => ({ question: (_q, cb) => cb && cb(""), close() {}, on() { return this; }, once() { return this; } }), emitKeypressEvents() {}, cursorTo() {}, clearLine() {}, moveCursor() {}, clearScreenDown() {} }; module.exports = { ...rl, default: rl };',
  'node:stream': 'const { EventEmitter } = globalThis.__zigjs_require("node:events"); class Stream extends EventEmitter {} module.exports = { Stream, Readable: Stream, Writable: Stream, Duplex: Stream, Transform: Stream, PassThrough: Stream, default: Stream };',
  'stream': 'const { EventEmitter } = globalThis.__zigjs_require("node:events"); class Stream extends EventEmitter {} module.exports = { Stream, Readable: Stream, Writable: Stream, Duplex: Stream, Transform: Stream, PassThrough: Stream, default: Stream };',
}

function resolveZigJsRuntime(): string | null {
  if (process.platform !== 'darwin' || process.env.CLI_RUNTIME === 'bun')
    return null
  const candidates = [
    process.env.ZIG_JS_RUNTIME,
    Bun.which('zig-js-runtime'),
    process.env.HOME ? path.join(process.env.HOME, 'Code/Libraries/zig-js/zig-out/bin/zig-js-runtime') : undefined,
  ].filter((c): c is string => Boolean(c && c.trim()))
  for (const candidate of candidates) {
    if (fs.existsSync(candidate))
      return candidate
  }
  return null
}

async function compileCliWithZigJs(runtimePath: string, outfile: string): Promise<void> {
  const built = await Bun.build({
    entrypoints: [ENTRY],
    target: 'browser',
    format: 'esm',
    minify: true,
    define: {
      'import.meta.url': JSON.stringify(`file:///${outfile.replace(/^\/+/, '')}`),
      'import.meta.dir': JSON.stringify(path.dirname(outfile)),
    },
    plugins: [{
      name: 'zigjs-runtime-builtins',
      setup(build) {
        build.onResolve({ filter: ZIG_JS_BUILTIN_FILTER }, args => ({
          path: args.path,
          namespace: 'zigjs-builtin',
        }))
        build.onLoad({ filter: /.*/, namespace: 'zigjs-builtin' }, args => ({
          contents: CLI_SHIMS[args.path] ?? `module.exports = globalThis.__zigjs_require(${JSON.stringify(args.path)});`,
          loader: 'js',
        }))
      },
    }],
  })
  if (!built.success)
    throw new Error(`Bundling CLI for zig-js-runtime failed: ${built.logs.map(l => l.message).join('; ')}`)
  const runtimePrelude = [
    'if(typeof globalThis.performance==="undefined")globalThis.performance={now:()=>Date.now()};',
    'if(!globalThis.process.stdin)globalThis.process.stdin={isTTY:false,on(){return this},once(){return this},off(){return this},removeListener(){return this},resume(){return this},pause(){return this},setRawMode(){return this}};',
    'const _osM=globalThis.__zigjs_require("node:os");if(!_osM.networkInterfaces)_osM.networkInterfaces=()=>({});',
    'const _oST=globalThis.setTimeout,_oCT=globalThis.clearTimeout,_oSI=globalThis.setInterval,_oCI=globalThis.clearInterval;',
    'globalThis.clearTimeout=(t)=>_oCT(t&&typeof t==="object"?t._id:t);',
    'globalThis.clearInterval=(t)=>_oCI(t&&typeof t==="object"?t._id:t);',
    'globalThis.setTimeout=(f,d,...a)=>{const id=_oST(f,d,...a);return{_id:id,[Symbol.toPrimitive](){return id},unref(){_oCT(id);return this},ref(){return this}}};',
    'globalThis.setInterval=(f,d,...a)=>{const id=_oSI(f,d,...a);return{_id:id,[Symbol.toPrimitive](){return id},unref(){_oCI(id);return this},ref(){return this}}};',
    'const _oR=globalThis.Response;',
    'globalThis.Response=class extends _oR{constructor(b,i){if(b&&typeof b==="object"&&typeof b.getReader==="function"&&!(b instanceof Uint8Array)){super("",i);this._zs=b}else{super(b,i)}}async text(){if(!this._zs)return super.text();const r=this._zs.getReader(),d=new TextDecoder(),p=[];while(true){const{done,value}=await r.read();if(done)break;if(value)p.push(typeof value==="string"?value:d.decode(value,{stream:true}))}p.push(d.decode());return p.join("")}async json(){return JSON.parse(await this.text())}async arrayBuffer(){if(!this._zs)return super.arrayBuffer();const r=this._zs.getReader(),c=[];while(true){const{done,value}=await r.read();if(done)break;if(value)c.push(value instanceof Uint8Array?value:new TextEncoder().encode(String(value)))}const n=c.reduce((a,b)=>a+b.byteLength,0),u=new Uint8Array(n);let o=0;for(const x of c){u.set(x,o);o+=x.byteLength}return u.buffer}};',
    'globalThis.Response.json=_oR.json;globalThis.Response.redirect=_oR.redirect;',
  ].join('\n')
  const rawCode = (await built.outputs[0].text())
    .replace(/^#![^\n]*\n/, '')
    .replace(/\bimport\s+([$\w]+)\s+from\s*["'](?:node:)?process["'];?/g, 'const $1=globalThis.process;')
  const wrapped = `(async () => {\n${runtimePrelude}\n${rawCode}\n})().catch(e => { console.error(e && e.stack ? e.stack : String(e)); process.exit(1); });\n`
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-cli-zigjs-'))
  try {
    const bundleFile = path.join(scratch, 'cli.bundle.js')
    fs.writeFileSync(bundleFile, wrapped)
    run(runtimePath, ['compile', bundleFile, '-o', outfile])
  }
  finally {
    fs.rmSync(scratch, { recursive: true, force: true })
  }
}

const RELEASE_TARGETS = [
  { target: 'bun-darwin-arm64', name: 'system-cleaner-darwin-arm64' },
  // Shipped from v0.3.6, which is the release that made Windows do anything.
  // Four capabilities are implemented there - Quick Clean, disk scanning,
  // Developer Junk and the Recycle Bin - and every command that depends on the
  // other five refuses by name and exits non-zero rather than reporting an
  // empty result. It is unsigned: there is no Authenticode certificate for
  // this project yet, so SmartScreen warns on first run.
  { target: 'bun-windows-x64', name: 'system-cleaner-windows-x64' },
] as const

/**
 * Nothing is preview-only any more.
 *
 * Kept rather than deleted because `--preview` is still how the Windows CI leg
 * asks for a build, and because the next platform to be half-finished belongs
 * here instead of in the release set.
 */
const PREVIEW_TARGETS = [] as const

const all: readonly { target: string, name: string }[]
  = process.argv.includes('--preview') ? [...RELEASE_TARGETS, ...PREVIEW_TARGETS] : RELEASE_TARGETS

// `--only <substring>` narrows to one target. The Windows CI leg builds only
// the Windows binary: cross-compiling the macOS one there costs a runtime
// download and proves nothing the macOS job has not already proven.
const onlyAt = process.argv.indexOf('--only')
const only = onlyAt === -1 ? null : process.argv[onlyAt + 1]
const TARGETS = only ? all.filter(t => t.target.includes(only)) : all

if (only && TARGETS.length === 0) {
  console.error(`[binaries] --only ${only} matched none of: ${all.map(t => t.target).join(', ')}`)
  process.exit(1)
}

const ROOT = process.cwd()
const ENTRY = path.join(ROOT, 'packages/cli/bin/system-cleaner.ts')
const OUT_DIR = path.join(ROOT, 'packages/cli/bin')

if (!fs.existsSync(ENTRY)) {
  console.error(`[binaries] entry not found: ${ENTRY}`)
  process.exit(1)
}

function run(cmd: string, args: string[]): void {
  const result = spawnSync(cmd, args, { stdio: 'inherit', cwd: ROOT })
  // `status` is null when the command could not be spawned at all, which reads
  // as "exited with undefined" and is how a missing `zip` first showed up.
  if (result.status !== 0)
    throw new Error(`${cmd} ${args.join(' ')} exited with ${result.status ?? `${result.error?.message ?? 'spawn failed'}`}`)
}

/**
 * Zip one file into a flat archive, with whatever this machine has.
 *
 * `zip` is not installed on windows-latest, and the failure is quiet: spawnSync
 * returns status null rather than throwing, so the build reported "exited with
 * undefined" after having compiled the binary successfully. PowerShell's
 * Compress-Archive ships with the runner and produces the same flat layout.
 */
function archiveFlat(file: string, archive: string): void {
  if (process.platform === 'win32') {
    run('powershell', [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
      `Compress-Archive -Path '${file}' -DestinationPath '${archive}' -Force`,
    ])
    return
  }
  run('zip', ['-j', '-q', archive, file])
}

let built = 0

for (const { target, name } of TARGETS) {
  // Windows will not execute a file without the extension, and `bun build`
  // does not add one.
  const binary = path.join(OUT_DIR, target.includes('windows') ? `${name}.exe` : name)
  const archive = `${path.join(OUT_DIR, name)}.zip`

  console.warn(`[binaries] building ${name}`)
  const zigJsRuntime = target === 'bun-darwin-arm64' ? resolveZigJsRuntime() : null
  if (zigJsRuntime) {
    await compileCliWithZigJs(zigJsRuntime, binary)
  }
  else {
    run('bun', ['build', ENTRY, '--compile', `--target=${target}`, '--outfile', binary])
  }

  // Flat archive, so extracting drops the binary in place rather than
  // recreating `packages/cli/bin/`.
  fs.rmSync(archive, { force: true })
  archiveFlat(binary, archive)
  // `--keep` leaves the binary beside the archive. CI smoke-tests the Windows
  // build by running it, and neither `unzip` nor `tar -xf` is a safe bet on
  // windows-latest - the same assumption that made `zip` fail there. Releases
  // still ship only the archive.
  if (!process.argv.includes('--keep'))
    fs.rmSync(binary, { force: true })

  const { size } = fs.statSync(archive)
  console.warn(`[binaries] ${path.basename(archive)} (${(size / 1e6).toFixed(1)} MB)`)
  built++
}

console.warn(`[binaries] ${built} archive(s) written to packages/cli/bin`)
