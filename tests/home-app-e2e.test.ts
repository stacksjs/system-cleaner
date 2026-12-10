/**
 * End-to-end verification of the REAL packaged `home-app` desktop binary.
 *
 * Why this exists: unit tests under `bun test` exercise Bun's runtime, not the
 * slim `home-app` binary shipped inside `SystemCleaner.app`. Missing POSIX
 * primitives in `home-app` (`fs.renameSync`, `stat.blocks`/`dev`/`uid`/`birthtime`,
 * `process.getuid`, `fs.watch`, `Bun.spawn({ stdin: Uint8Array | Blob })`) broke
 * live scan progress, shredding, VPN UID resolution, gitignore classification,
 * and install dates while every Bun unit test stayed green.
 *
 * This suite boots the actual compiled `SystemCleaner` binary (`scan` + `agent`)
 * with an isolated SQLite database and temp fixture directory, exercises EVERY
 * major feature endpoint over real loopback HTTP, and reaps its entire process
 * group in `afterAll`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { spawn, spawnSync } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'

const ROOT = path.resolve(import.meta.dir, '..')
const PACKAGED_APP = path.join(ROOT, 'storage/framework/desktop-dist/SystemCleaner.app')
const PACKAGED_BIN = path.join(PACKAGED_APP, 'Contents/MacOS/SystemCleaner')
const PACKAGED_WEB_ROOT = path.join(PACKAGED_APP, 'Contents/Resources/web')
const PACKAGED_MIGRATIONS = path.join(PACKAGED_APP, 'Contents/Resources/migrations')

const HOME_APP_CANDIDATES = [
  process.env.HOME_APP_RUNTIME,
  process.env.ZIG_JS_RUNTIME,
  path.join(os.homedir(), 'Code/Home/lang/zig-out/bin/home-app'),
].filter((p): p is string => Boolean(p))
const HOME_APP_BIN = HOME_APP_CANDIDATES.find(p => fs.existsSync(p)) ?? null
const CHROME_BIN = [
  process.env.BROWSE_BROWSER,
  '/Applications/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find((p): p is string => Boolean(p && fs.existsSync(p)))

const HAS_PACKAGED_BIN = process.platform === 'darwin'
  && fs.existsSync(PACKAGED_BIN)
  && fs.existsSync(PACKAGED_WEB_ROOT)
  && fs.existsSync(PACKAGED_MIGRATIONS)

function killGroup(proc: ChildProcess | null): void {
  if (!proc?.pid) return
  try {
    if (process.platform === 'win32') proc.kill('SIGKILL')
    else process.kill(-proc.pid, 'SIGKILL')
  }
  catch { /* already exited */ }
}

function runSubprocess(bin: string, args: string[], timeoutMs = 20_000): { status: number | null, stdout: string, stderr: string } {
  const res = spawnSync(bin, args, {
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 16 * 1024 * 1024,
  })
  return {
    status: res.status,
    stdout: res.stdout || '',
    stderr: res.stderr || '',
  }
}

describe.skipIf(!HOME_APP_BIN)('home-app runtime parity contract', () => {
  it('supports every POSIX/Bun primitive system-cleaner relies on', () => {
    const script = `
      const fs = require('node:fs');
      const fsp = require('node:fs/promises');
      const os = require('node:os');
      const path = require('node:path');
      const cp = require('node:child_process');
      const crypto = require('node:crypto');
      const consumers = require('node:stream/consumers');
      const { Database } = require('bun:sqlite');
      const assert = (cond, msg) => { if (!cond) throw new Error('FAIL: ' + msg); };

      (async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-home-parity-'));
        try {
          // 1. fs.renameSync + fs.rename + fs.promises.rename (used by scan progress & shred)
          const a = path.join(dir, 'a.json');
          const b = path.join(dir, 'b.json');
          fs.writeFileSync(a, '{"ok":true}');
          assert(typeof fs.renameSync === 'function', 'fs.renameSync exists');
          fs.renameSync(a, b);
          assert(fs.existsSync(b) && !fs.existsSync(a), 'fs.renameSync moved file');

          // 2. fs.statSync / lstatSync metadata (used by dirsize, cleaner, duplicates, vpn, discover)
          const st = fs.lstatSync(b);
          assert(st.isFile() && st.size === 11, 'lstatSync size/isFile');
          assert(typeof st.dev === 'number', 'stat.dev');
          assert(typeof st.ino === 'number' && st.ino > 0, 'stat.ino');
          assert(typeof st.nlink === 'number' && st.nlink >= 1, 'stat.nlink');
          assert(typeof st.uid === 'number' && st.uid >= 0, 'stat.uid');
          assert(typeof st.gid === 'number' && st.gid >= 0, 'stat.gid');
          assert(typeof st.blocks === 'number' && st.blocks > 0, 'stat.blocks');
          assert(typeof st.blksize === 'number' && st.blksize > 0, 'stat.blksize');
          assert(typeof st.mtimeMs === 'number' && st.mtime instanceof Date, 'stat.mtime');
          assert(typeof st.birthtimeMs === 'number' && st.birthtime instanceof Date, 'stat.birthtime');
          assert(fs.lstatSync(path.join(dir, 'missing'), { throwIfNoEntry: false }) === undefined, 'throwIfNoEntry:false');

          // 3. process.getuid/gid (used by VPN state root & sudo -u)
          assert(typeof process.getuid === 'function' && process.getuid() >= 0, 'process.getuid');
          assert(typeof process.geteuid === 'function' && process.geteuid() >= 0, 'process.geteuid');
          assert(typeof process.getgid === 'function' && process.getgid() >= 0, 'process.getgid');

          // 4. fs.watch (used by DiskChanges live watcher)
          assert(typeof fs.watch === 'function', 'fs.watch exists');
          let sawRename = false;
          const watcher = fs.watch(dir, { persistent: false, interval: 250 }, (ev, name) => {
            if (ev === 'rename' && name === 'watched.txt') sawRename = true;
          });
          fs.writeFileSync(path.join(dir, 'watched.txt'), 'hi');
          for (let i = 0; i < 12 && !sawRename; i++) await Bun.sleep(60);
          watcher.close();
          assert(sawRename, 'fs.watch fired on new file');

          // 5. Bun.spawn with Uint8Array and Blob stdin (used by git check-ignore & osascript)
          const p1 = Bun.spawn(['/bin/cat'], { stdin: new TextEncoder().encode('u8-ok\\n'), stdout: 'pipe', stderr: 'ignore' });
          assert((await new Response(p1.stdout).text()).trim() === 'u8-ok' && (await p1.exited) === 0, 'Bun.spawn Uint8Array stdin');
          const p2 = Bun.spawn(['/bin/cat'], { stdin: new Blob(['blob-ok\\n']), stdout: 'pipe', stderr: 'ignore' });
          assert((await new Response(p2.stdout).text()).trim() === 'blob-ok' && (await p2.exited) === 0, 'Bun.spawn Blob stdin');

          // 5b. Real git check-ignore --stdin -z inside home-app (Developer Junk safety gate)
          const repoDir = path.join(dir, 'repo');
          fs.mkdirSync(path.join(repoDir, 'dist'), { recursive: true });
          fs.mkdirSync(path.join(repoDir, 'src'), { recursive: true });
          fs.writeFileSync(path.join(repoDir, '.gitignore'), 'dist/\\n');
          const gi = Bun.spawnSync(['git', 'init', '-q', repoDir]);
          assert(gi.exitCode === 0, 'git init');
          const chk = Bun.spawn(['git', '-C', repoDir, 'check-ignore', '--stdin', '-z'], {
            stdin: new TextEncoder().encode('dist\\0src\\0'),
            stdout: 'pipe',
            stderr: 'ignore',
          });
          const chkOut = await new Response(chk.stdout).text();
          const chkCode = await chk.exited;
          assert(chkCode === 0 && chkOut.split('\\0').includes('dist') && !chkOut.split('\\0').includes('src'), 'git check-ignore --stdin -z');

          // 6. Detached process group kill (used by scan-pool cancellation)
          const sleeper = cp.spawn('/bin/sleep', ['30'], { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
          process.kill(-sleeper.pid, 'SIGKILL');
          await new Promise(r => sleeper.once('close', r));

          // 7. crypto sha1/sha256 on Buffer.subarray + stream/consumers.text + bun:sqlite WAL
          const buf = Buffer.alloc(1024, 0x42);
          const h1 = crypto.createHash('sha1').update(buf.subarray(0, 512)).digest('hex');
          assert(h1.length === 40, 'sha1 hex');
          const c2 = cp.spawn('/bin/echo', ['stream-ok'], { stdio: ['ignore', 'pipe', 'pipe'] });
          assert((await consumers.text(c2.stdout)).trim() === 'stream-ok', 'stream/consumers.text');
          const db = new Database(path.join(dir, 't.sqlite'));
          db.run('PRAGMA journal_mode = WAL');
          db.run('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)');
          db.query('INSERT INTO t (v) VALUES (?)').run('ok');
          assert(db.query('SELECT v FROM t').get().v === 'ok', 'sqlite WAL');
          db.close();

          console.log('PARITY_OK');
        } finally {
          fs.rmSync(dir, { recursive: true, force: true });
        }
      })().catch(e => { console.error(e && e.stack ? e.stack : String(e)); process.exit(1); });
    `
    const res = runSubprocess(HOME_APP_BIN!, ['eval', script])
    expect(res.stderr).not.toContain('FAIL:')
    expect(res.status).toBe(0)
    expect(res.stdout).toContain('PARITY_OK')
  })
})

describe.skipIf(!HAS_PACKAGED_BIN)('packaged SystemCleaner.app end-to-end on home-app', () => {
  let agentProc: ChildProcess | null = null
  let baseUrl = ''
  let tempStateDir = ''
  let homeFixtureDir = ''
  let appFixtureDir = ''

  async function api(endpoint: string, body: Record<string, unknown> = {}, timeoutMs = 20_000): Promise<{ status: number, json: Record<string, any> }> {
    const res = await fetch(`${baseUrl}/api/${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    })
    const json = await res.json() as Record<string, any>
    return { status: res.status, json }
  }

  beforeAll(async () => {
    tempStateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-agent-e2e-'))
    // Live scan endpoints restrict scan roots to HOME or /Volumes, so create an
    // isolated dot-prefixed temp fixture inside HOME and remove it in afterAll.
    homeFixtureDir = fs.mkdtempSync(path.join(os.homedir(), '.sc-e2e-fixture-'))

    // Populate fixture with nested folders, >1 MB large file, exact duplicate
    // pair, same-size non-duplicate, and a disposable file for shred/delete tests.
    const alpha = path.join(homeFixtureDir, 'alpha')
    const beta = path.join(homeFixtureDir, 'beta', 'nested')
    const dashDir = path.join(homeFixtureDir, '-dash-folder')
    fs.mkdirSync(alpha, { recursive: true })
    fs.mkdirSync(beta, { recursive: true })
    fs.mkdirSync(dashDir, { recursive: true })

    const dupPayload = Buffer.alloc(1_200_000, 0x5A)
    fs.writeFileSync(path.join(alpha, 'large-dup-1.bin'), dupPayload)
    fs.writeFileSync(path.join(beta, 'large-dup-2.bin'), dupPayload)
    // Make dup-1 older so keeper selection is deterministic.
    const older = new Date(Date.now() - 86_400_000)
    fs.utimesSync(path.join(alpha, 'large-dup-1.bin'), older, older)

    const uniquePayload = Buffer.alloc(1_200_000, 0x33)
    uniquePayload[600_000] = 0x77
    fs.writeFileSync(path.join(dashDir, 'unique-same-size.bin'), uniquePayload)
    fs.writeFileSync(path.join(homeFixtureDir, 'to-shred.tmp'), Buffer.alloc(16_384, 0x11))
    fs.writeFileSync(path.join(homeFixtureDir, 'to-delete.tmp'), Buffer.alloc(8_192, 0x22))
    fs.writeFileSync(path.join(homeFixtureDir, 'to-watch.tmp'), 'watch-me')

    // Installed bundles vary across developer machines and hosted runners.
    // Scan a disposable, identified app rather than the first discovered entry,
    // which can be an incomplete bundle with no CFBundleIdentifier.
    const applications = path.join(os.homedir(), 'Applications')
    fs.mkdirSync(applications, { recursive: true })
    const appTemp = fs.mkdtempSync(path.join(applications, '.sc-e2e-'))
    appFixtureDir = `${appTemp}.app`
    fs.renameSync(appTemp, appFixtureDir)
    fs.mkdirSync(path.join(appFixtureDir, 'Contents'), { recursive: true })
    fs.writeFileSync(path.join(appFixtureDir, 'Contents/Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleName</key><string>SystemCleaner E2E Fixture</string>
<key>CFBundleIdentifier</key><string>test.system-cleaner.native-fixture</string>
<key>CFBundleShortVersionString</key><string>1.0.0</string>
</dict></plist>`)

    const dbPath = path.join(tempStateDir, 'e2e.sqlite')
    agentProc = spawn(PACKAGED_BIN, ['agent'], {
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        APP_ENV: 'production',
        NODE_ENV: 'production',
        SYSTEM_CLEANER_AGENT: '1',
        SYSTEM_CLEANER_DESKTOP_SESSION: '1',
        SYSTEM_CLEANER_WEB_ROOT: PACKAGED_WEB_ROOT,
        SYSTEM_CLEANER_MIGRATIONS: PACKAGED_MIGRATIONS,
        SYSTEM_CLEANER_PORT: '0',
        DB_CONNECTION: 'sqlite',
        DB_DATABASE_PATH: dbPath,
      },
    })

    let stderrBuf = ''
    agentProc.stderr?.on('data', (chunk: Buffer | string) => {
      stderrBuf += typeof chunk === 'string' ? chunk : chunk.toString('utf8')
    })

    const port = await new Promise<number>((resolve, reject) => {
      let stdoutBuf = ''
      const timer = setTimeout(() => {
        reject(new Error(`Packaged agent did not print listening port within 15s. stderr=${stderrBuf}`))
      }, 15_000)

      agentProc!.stdout?.on('data', (chunk: Buffer | string) => {
        stdoutBuf += typeof chunk === 'string' ? chunk : chunk.toString('utf8')
        const match = stdoutBuf.match(/listening on http:\/\/127\.0\.0\.1:(\d+)/)
        if (match) {
          clearTimeout(timer)
          resolve(Number(match[1]))
        }
      })
      agentProc!.once('exit', (code) => {
        clearTimeout(timer)
        reject(new Error(`Packaged agent exited early with code ${code}. stderr=${stderrBuf}`))
      })
    })

    baseUrl = `http://127.0.0.1:${port}`
    const health = await fetch(`${baseUrl}/__health`)
    expect(health.status).toBe(200)
    expect(await health.text()).toBe('ok')
  })

  afterAll(() => {
    killGroup(agentProc)
    agentProc = null
    if (tempStateDir) fs.rmSync(tempStateDir, { recursive: true, force: true })
    if (homeFixtureDir) fs.rmSync(homeFixtureDir, { recursive: true, force: true })
    if (appFixtureDir) fs.rmSync(appFixtureDir, { recursive: true, force: true })
  })

  it('serves all prerendered app pages and CSS, and blocks cross-origin & path traversal', async () => {
    const pages = [
      '/app', '/app/cleanup', '/app/storage', '/app/performance', '/app/applications', '/app/protection',
      '/app/disk', '/app/large-files', '/app/duplicates', '/app/similar', '/app/developer',
      '/app/orphans', '/app/extensions', '/app/updates', '/app/monitor', '/app/processes',
      '/app/startup', '/app/maintenance', '/app/privacy', '/app/permissions', '/app/schedule',
      '/app/activity', '/app/settings', '/app/tray', '/_stx/generated.css',
    ]
    const responses = await Promise.all(pages.map(async (p) => {
      const res = await fetch(`${baseUrl}${p}`)
      const text = await res.text()
      return { p, status: res.status, len: text.length }
    }))
    for (const r of responses) {
      expect(r.status, `GET ${r.p}`).toBe(200)
      expect(r.len, `GET ${r.p} non-empty`).toBeGreaterThan(200)
    }

    const xOrigin = await fetch(`${baseUrl}/api/platform`, {
      method: 'POST',
      headers: { 'Origin': 'https://evil.example', 'Content-Type': 'application/json' },
      body: '{}',
    })
    expect(xOrigin.status).toBe(403)

    const traversal = await fetch(`${baseUrl}/../../etc/passwd`)
    expect(traversal.status).toBe(404)
  })

  it('writes live progress.json (not stuck .next) for the standalone scan subcommand', () => {
    const outDir = fs.mkdtempSync(path.join(tempStateDir, 'cli-scan-'))
    const progressFile = path.join(outDir, 'progress.json')
    const resultDir = path.join(outDir, 'result')

    const res = runSubprocess(PACKAGED_BIN, [
      'scan',
      JSON.stringify({
        kind: 'tree',
        home: homeFixtureDir,
        maxDepth: 4,
        timeoutMs: 10_000,
        progressFile,
        outputDirectory: resultDir,
      }),
    ])
    expect(res.status, `scan stderr: ${res.stderr}`).toBe(0)
    const resultPath = res.stdout.trim()
    expect(fs.existsSync(resultPath)).toBe(true)
    expect(fs.existsSync(progressFile), 'progress.json must exist (fs.renameSync working)').toBe(true)

    const progress = JSON.parse(fs.readFileSync(progressFile, 'utf8'))
    expect(progress.snapshot?.tree?.sizeBytes).toBeGreaterThan(3_000_000)

    const result = JSON.parse(fs.readFileSync(resultPath, 'utf8'))
    expect(result.success).toBe(true)
    expect(result.totalBytes).toBeGreaterThan(3_000_000)
    expect(result.unmeasured).toBe(0)
  })

  it('runs Disk Usage, Large Files, and Duplicates scans via live agent HTTP APIs with scan-state caching', async () => {
    // 1. Disk tree scan
    const treeRes = await api('disk-scan', { path: homeFixtureDir, maxDepth: 4 })
    expect(treeRes.status).toBe(200)
    expect(treeRes.json.success).toBe(true)
    expect(treeRes.json.totalBytes).toBeGreaterThan(3_000_000)
    expect(treeRes.json.unmeasured).toBe(0)
    const treeScanId = treeRes.json.scanId as string
    expect(typeof treeScanId).toBe('string')
    expect(treeScanId.length).toBeGreaterThan(0)

    // Verify scan-state returns full result on first request and omits it when knownResults matches
    const state1 = await api('scan-state')
    expect(state1.json.success).toBe(true)
    const treeSession1 = state1.json.scans.find((s: any) => s.kind === 'tree')
    expect(treeSession1?.result?.totalBytes).toBeGreaterThan(3_000_000)

    const state2 = await api('scan-state', { knownResults: { tree: treeScanId } })
    const treeSession2 = state2.json.scans.find((s: any) => s.kind === 'tree')
    expect(treeSession2?.resultOmitted).toBe(true)
    expect(treeSession2?.result).toBeUndefined()

    const last = await api('last-scan', { kind: 'tree' })
    expect(last.json.result?.totalBytes).toBeGreaterThan(3_000_000)

    // 2. Large Files scan (>= 1 MB)
    const largeRes = await api('large-files', { path: homeFixtureDir, minSizeMB: 1 })
    expect(largeRes.status).toBe(200)
    expect(largeRes.json.success).toBe(true)
    expect(largeRes.json.matched).toBeGreaterThanOrEqual(3)
    expect(largeRes.json.files.some((f: any) => f.name === 'large-dup-1.bin')).toBe(true)

    // 3. Duplicates scan (>= 1 MB): must find exact duplicate pair and ignore unique same-size file
    const dupRes = await api('duplicates-scan', { path: homeFixtureDir, minSizeMB: 1 })
    expect(dupRes.status).toBe(200)
    expect(dupRes.json.success).toBe(true)
    expect(dupRes.json.groupCount).toBe(1)
    expect(dupRes.json.duplicateCount).toBe(1)
    expect(dupRes.json.groups[0].files).toHaveLength(2)
    expect(dupRes.json.groups[0].files.some((f: any) => f.name === 'large-dup-1.bin' && f.keep === true)).toBe(true)
  })

  it('measures directory sizes via both JSON and NDJSON streaming /api/dir-sizes', async () => {
    const paths = [path.join(homeFixtureDir, 'alpha'), path.join(homeFixtureDir, 'beta')]

    const jsonRes = await api('dir-sizes', { paths })
    expect(jsonRes.status).toBe(200)
    expect(jsonRes.json.success).toBe(true)
    expect(jsonRes.json.sizes[paths[0]]).toBeGreaterThanOrEqual(1_200_000)
    expect(jsonRes.json.sizes[paths[1]]).toBeGreaterThanOrEqual(1_200_000)

    const streamRes = await fetch(`${baseUrl}/api/dir-sizes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths, stream: true }),
    })
    expect(streamRes.status).toBe(200)
    const lines = (await streamRes.text()).trim().split('\n').filter(Boolean).map(l => JSON.parse(l))
    expect(lines.length).toBeGreaterThanOrEqual(1)
    const finalRecord = lines[lines.length - 1]
    expect(finalRecord.complete).toBe(true)
    expect(finalRecord.success).toBe(true)
    expect(finalRecord.sizes[paths[0]]).toBeGreaterThanOrEqual(1_200_000)
  })

  it('exercises live disk watcher, shredding, deletion, and SQLite persistence round-trips', async () => {
    // Disk watcher activates (`watching: true` via home-app fs.watch)
    const changes1 = await api('disk-changes', { since: 0 })
    expect(changes1.json.success).toBe(true)
    expect(changes1.json.watching).toBe(true)

    // Shredding exercises fs.openSync + fs.writeSync + fs.fsyncSync + fs.renameSync + fs.unlinkSync
    const shredTarget = path.join(homeFixtureDir, 'to-shred.tmp')
    const shredRes = await api('shred-paths', { paths: [shredTarget], passes: 1 })
    expect(shredRes.status).toBe(200)
    expect(shredRes.json.success).toBe(true)
    expect(fs.existsSync(shredTarget)).toBe(false)

    // Permanent delete advances disk-changes revision
    const deleteTarget = path.join(homeFixtureDir, 'to-delete.tmp')
    const delRes = await api('delete-path', { path: deleteTarget, mode: 'permanent' })
    expect(delRes.status).toBe(200)
    expect(delRes.json.success).toBe(true)
    expect(fs.existsSync(deleteTarget)).toBe(false)

    const changes2 = await api('disk-changes', { since: changes1.json.revision })
    expect(changes2.json.revision).toBeGreaterThan(changes1.json.revision)

    // Protected paths SQLite round-trip
    const protectTarget = path.join(homeFixtureDir, 'alpha')
    expect((await api('protect-path', { path: protectTarget })).json.success).toBe(true)
    const protList = await api('protected-paths')
    expect(protList.json.paths.some((entry: any) => entry.path === protectTarget)).toBe(true)
    expect((await api('unprotect-path', { path: protectTarget })).json.success).toBe(true)

    // Preferences SQLite round-trip
    const prefSave = await api('app-preferences-save', { recordHistory: true, shareBugReports: false })
    expect(prefSave.json.success).toBe(true)
    const prefRead = await api('app-preferences')
    expect(prefRead.json.recordHistory).toBe(true)

    // Activity visit + history SQLite round-trip
    expect((await api('activity-visit', { route: '/app/disk' })).json.success).toBe(true)

    // Kept cookies SQLite round-trip
    expect((await api('keep-cookie', { domain: 'example.test' })).json.success).toBe(true)
    const cookies = await api('kept-cookies')
    expect(cookies.json.domains).toContain('example.test')
    expect((await api('unkeep-cookie', { domain: 'example.test' })).json.success).toBe(true)
  })

  it('returns live system metrics, profile, and cleanup targets', async () => {
    const sysInfo = await fetch(`${baseUrl}/api/system-info`)
    expect(sysInfo.status).toBe(200)
    const sysInfoJson = await sysInfo.json() as Record<string, any>
    expect(typeof sysInfoJson.username).toBe('string')
    expect(sysInfoJson.username.length).toBeGreaterThan(0)
    expect(typeof sysInfoJson.macosVersion).toBe('string')

    const diskInfo = await api('system-disk-info')
    expect(diskInfo.json.success).toBe(true)
    expect(diskInfo.json.diskTotal).toBeGreaterThan(0)

    const sysStatus = await api('system-status')
    expect(sysStatus.json.success).toBe(true)
    expect(sysStatus.json.cpu.cores).toBeGreaterThan(0)
    expect(sysStatus.json.memory.totalBytes).toBeGreaterThan(0)
    expect(sysStatus.json.memory.availableBytes).toBeGreaterThan(0)

    const dash = await api('dashboard-stats')
    expect(dash.json.success).toBe(true)
    expect(dash.json.cpuCores).toBeGreaterThan(0)
    expect(dash.json.processes.length).toBeGreaterThan(0)

    const profile = await api('user-profile')
    expect(profile.json.success).toBe(true)
    expect(profile.json.shortName.length).toBeGreaterThan(0)

    const targets = await api('cleanup-targets')
    expect(targets.json.success).toBe(true)
    expect(targets.json.targets.length).toBeGreaterThan(5)
  })

  it('measures safe cleanup candidates on the real home directory', async () => {
    // The endpoint batches disk walks with per-path 15-second deadlines. A
    // large developer home can legitimately take longer than one API timeout.
    const safeClean = await api('safe-to-clean', {}, 60_000)
    expect(safeClean.json.success).toBe(true)
    expect(typeof safeClean.json.bytes).toBe('number')
  }, 65_000)

  it('inspects installed apps, their remnants, and icons', async () => {
    const installed = await api('installed-apps')
    expect(installed.json.success).toBe(true)
    expect(installed.json.apps.length).toBeGreaterThan(0)
    // Verify stat.birthtime populated at least one app's installDate under home-app!
    expect(installed.json.apps.some((a: any) => typeof a.installedAt === 'string' && a.installedAt.length > 0)).toBe(true)

    const scanCandidate = installed.json.apps.find((a: any) => a.path === appFixtureDir)
    expect(scanCandidate?.bundleId).toBe('test.system-cleaner.native-fixture')
    const appScan = await api('app-scan', { path: scanCandidate.path })
    expect(appScan.status).toBe(200)
    expect(appScan.json.success).toBe(true)
    expect(Array.isArray(appScan.json.remnants)).toBe(true)

    // Verify /api/app-icon serves a real PNG for a known macOS app
    const iconCandidate = installed.json.apps.find((a: any) => a.name === 'Safari' || a.name === 'SystemCleaner') || installed.json.apps[0]
    const iconRes = await fetch(`${baseUrl}/api/app-icon?size=32&name=${encodeURIComponent(iconCandidate.name)}`)
    if (iconRes.status === 200) {
      const iconBytes = new Uint8Array(await iconRes.arrayBuffer())
      expect(iconBytes[0]).toBe(0x89)
      expect(iconBytes[1]).toBe(0x50) // 'P'
      expect(iconBytes[2]).toBe(0x4E) // 'N'
      expect(iconBytes[3]).toBe(0x47) // 'G'
    }
  })

  it('returns startup, process, privacy, maintenance, activity, and VPN data', async () => {
    const startup = await api('startup-items')
    expect(startup.json.success).toBe(true)
    expect(Array.isArray(startup.json.items)).toBe(true)

    const extensions = await api('extensions-list')
    expect(extensions.json.success).toBe(true)
    expect(Array.isArray(extensions.json.extensions)).toBe(true)

    const procs = await api('live-processes')
    expect(Array.isArray(procs.json.processes)).toBe(true)
    expect(procs.json.processes.length).toBeGreaterThan(0)

    const privacy = await api('privacy-scan')
    expect(privacy.json.success).toBe(true)

    const permissions = await api('permissions')
    expect(permissions.status).toBe(200)
    expect(typeof permissions.json.success).toBe('boolean')

    const maint = await api('maintenance-tasks')
    expect(maint.json.success).toBe(true)
    expect(maint.json.tasks.length).toBeGreaterThan(0)

    const snapshots = await api('snapshots')
    expect(snapshots.status).toBe(200)
    expect(typeof snapshots.json.success).toBe('boolean')

    const updatesSummary = await api('updates-summary')
    expect(updatesSummary.json.success).toBe(true)

    const selfUpdate = await api('self-update/status')
    expect(selfUpdate.json.success).toBe(true)

    const similar = await api('similar-images-scan', { path: homeFixtureDir })
    expect(similar.status).toBe(200)
    expect(similar.json.success).toBe(true)

    const schedule = await api('schedule')
    expect(schedule.json.success).toBe(true)

    const activity = await api('activity-history', { page: 1, kind: 'all' })
    expect(activity.json.success).toBe(true)

    const cleanStats = await api('cleanup-stats')
    expect(cleanStats.json.success).toBe(true)

    const cleanHistory = await api('cleanup-history')
    expect(cleanHistory.json.success).toBe(true)

    const bughq = await api('bughq-status')
    expect(bughq.json.success).toBe(true)

    const platform = await api('platform')
    expect(platform.json.success).toBe(true)
    expect(platform.json.platform).toBe('macos')

    const suggestions = await api('disk-suggestions')
    expect(suggestions.json.success).toBe(true)
    expect(Array.isArray(suggestions.json.suggestions)).toBe(true)

    const vpn = await api('vpn-status')
    expect(vpn.json.success).toBe(true)
    expect(typeof vpn.json.connected).toBe('boolean')
    expect(typeof vpn.json.needsRestore).toBe('boolean')
    expect(vpn.json.companionApp?.name).toBe('VPN')

    const engines = await api('protection-engines')
    expect(engines.json.success).toBe(true)
    expect(typeof engines.json.antivirus?.available).toBe('boolean')
    expect(typeof engines.json.waf?.available).toBe('boolean')
    expect(engines.json.companionApps?.guardian?.name).toBe('Guardian')
    expect(engines.json.companionApps?.vpn?.name).toBe('VPN')

    if (engines.json.antivirus?.available) {
      const audit = await api('protection-host-audit')
      expect(audit.json.success).toBe(true)
      expect(typeof audit.json.report?.score).toBe('number')

      if (engines.json.antivirus?.dbPath) {
        const relFixture = `~/${path.basename(homeFixtureDir)}`
        const scan = await api('protection-malware-scan', { path: relFixture })
        expect(scan.json.success).toBe(true)
        expect(scan.json.report?.scanned).toBeGreaterThanOrEqual(1)
        expect(scan.json.report?.infected).toBe(0)
      }
    }

    if (engines.json.waf?.available) {
      const wafCheck = await api('protection-waf-check', {
        inlineRules: 'SecRuleEngine On\nSecRule ARGS "@rx (?i)or\\s+1=1" "id:1001,phase:2,deny,status:403"',
        method: 'GET',
        uri: '/?id=1%20OR%201=1',
      })
      expect(wafCheck.json.success).toBe(true)
      expect(wafCheck.json.report?.valid).toBe(true)
      expect(wafCheck.json.report?.decision).toBe('BLOCKED')
    }
  })

  it.skipIf(!CHROME_BIN)('renders Disk Usage unclipped at 1024px while scanning and across all key routes in real Chromium', async () => {
    const puppeteer = await import('puppeteer')
    const browser = await puppeteer.default.launch({
      executablePath: CHROME_BIN,
      headless: true,
      args: ['--no-sandbox', '--disable-gpu'],
    })
    try {
      const page = await browser.newPage()
      await page.setViewport({ width: 1024, height: 700 })
      const pageErrors: string[] = []
      const http5xx: string[] = []
      page.on('pageerror', err => pageErrors.push(err.message))
      page.on('response', res => {
        if (res.status() >= 500) http5xx.push(`${res.status()} ${res.url()}`)
      })

      // 1. Disk Usage at 1024x700: verify Details inspector is NOT clipped while scanning OR after scan completes
      await page.goto(`${baseUrl}/app/disk`, { waitUntil: 'domcontentloaded', timeout: 10_000 })
      await new Promise(r => setTimeout(r, 700))

      const layoutBefore = await page.evaluate(() => {
        const vw = window.innerWidth
        const inspector = document.querySelector('.disk-inspector')?.getBoundingClientRect()
        const sidebar = document.querySelector('.disk-sidebar')?.getBoundingClientRect()
        const chart = document.querySelector('.disk-chart')?.getBoundingClientRect()
        return {
          vw,
          scrollW: document.documentElement.scrollWidth,
          inspectorRight: inspector ? Math.round(inspector.right) : 0,
          inspectorWidth: inspector ? Math.round(inspector.width) : 0,
          sidebarWidth: sidebar ? Math.round(sidebar.width) : 0,
          chartWidth: chart ? Math.round(chart.width) : 0,
        }
      })
      expect(layoutBefore.scrollW).toBeLessThanOrEqual(layoutBefore.vw + 1)
      expect(layoutBefore.inspectorWidth).toBeGreaterThanOrEqual(180)
      expect(layoutBefore.inspectorRight).toBeLessThanOrEqual(layoutBefore.vw + 1)
      expect(layoutBefore.chartWidth).toBeGreaterThan(200)

      // Verify scanning state (the exact state that previously clipped Details to "Deta") stays unclipped!
      const layoutScanning = await page.evaluate(() => {
        const el = document.querySelector('.disk-layout') as any
        if (el?.__stx_execute) el.__stx_execute("hasResults = false; scanState = 'scanning'; scanProgress = '0 items · 27s';")
        const vw = window.innerWidth
        const inspector = document.querySelector('.disk-inspector')?.getBoundingClientRect()
        return {
          vw,
          scrollW: document.documentElement.scrollWidth,
          inspectorRight: inspector ? Math.round(inspector.right) : 0,
          inspectorWidth: inspector ? Math.round(inspector.width) : 0,
        }
      })
      expect(layoutScanning.scrollW).toBeLessThanOrEqual(layoutScanning.vw + 1)
      expect(layoutScanning.inspectorWidth).toBeGreaterThanOrEqual(180)
      expect(layoutScanning.inspectorRight).toBeLessThanOrEqual(layoutScanning.vw + 1)

      // 2. Spot-check core screens (including Protection, Security, and VPN) for zero JS pageerrors, zero HTTP 5xx, zero horizontal overflow
      for (const route of ['/app', '/app/cleanup', '/app/large-files', '/app/duplicates', '/app/applications', '/app/monitor', '/app/protection', '/app/security', '/app/vpn', '/app/settings']) {
        await page.goto(`${baseUrl}${route}`, { waitUntil: 'domcontentloaded', timeout: 10_000 })
        await new Promise(r => setTimeout(r, 500))
        if (route === '/app/security')
          await page.waitForSelector('.companion-callout', { visible: true, timeout: 15_000 })
        const ovf = await page.evaluate(() => ({ vw: window.innerWidth, sw: document.documentElement.scrollWidth, text: document.body.innerText }))
        expect(ovf.sw, `no horizontal overflow on ${route}`).toBeLessThanOrEqual(ovf.vw + 1)
        if (route === '/app/vpn')
          expect(ovf.text).not.toContain('Localtunnels')
        if (route === '/app/security') {
          expect(ovf.text).toContain('Anti-Virus')
          expect(ovf.text).toContain('Firewall')
          expect(ovf.text).toContain('Guardian')
          expect(ovf.text).not.toContain('zig-anti-virus')
          expect(ovf.text).not.toContain('zig-waf')
        }
      }

      expect(pageErrors).toEqual([])
      expect(http5xx).toEqual([])
    }
    finally {
      await browser.close()
    }
  }, 60_000)
})
