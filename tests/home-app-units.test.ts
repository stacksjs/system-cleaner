/**
 * Unit tests for SystemCleaner's actual TypeScript modules executed directly
 * inside the slim `home-app` runtime (via the same `bundleForHomeApp` pipeline
 * used to build the shipped desktop and CLI binaries).
 *
 * Unlike `bun test` alone, this runs real code from `packages/core`,
 * `packages/disk`, `packages/clean`, `packages/monitor`, `packages/uninstall`,
 * `app/Workers`, `app/Support`, and `app/Desktop` under `home-app` in ~2 seconds
 * without requiring a full desktop `.app` / DMG build.
 */
import { describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'
import { bundleForHomeApp } from '../scripts/home-app-bundle'

const ROOT = path.resolve(import.meta.dir, '..')
const HOME_APP_CANDIDATES = [
  process.env.HOME_APP_RUNTIME,
  process.env.ZIG_JS_RUNTIME,
  path.join(os.homedir(), 'Code/Home/lang/zig-out/bin/home-app'),
].filter((p): p is string => Boolean(p))
const HOME_APP_BIN = HOME_APP_CANDIDATES.find(p => fs.existsSync(p)) ?? null

async function runInHomeApp(entrySource: string, timeoutMs = 45_000): Promise<{ passed: string[], failed: Array<{ name: string, error: string }> }> {
  const scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-home-units-'))
  try {
    const entryFile = path.join(scratchDir, 'runner.ts')
    const bundleFile = path.join(scratchDir, 'runner.bundle.js')
    fs.writeFileSync(entryFile, entrySource, 'utf8')

    const bundled = await bundleForHomeApp(entryFile, bundleFile, { minify: false })
    fs.writeFileSync(bundleFile, bundled, 'utf8')

    const res = spawnSync(HOME_APP_BIN!, ['run', bundleFile], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: timeoutMs,
      maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, SYSTEM_CLEANER_REPO_ROOT: ROOT },
    })

    const marker = '__HOME_UNIT_RESULTS__='
    const line = (res.stdout || '').split('\n').find(l => l.startsWith(marker))
    if (!line) {
      throw new Error(`home-app unit runner crashed (exit=${res.status}, signal=${res.signal})\nstdout:\n${res.stdout}\nstderr:\n${res.stderr}`)
    }
    return JSON.parse(line.slice(marker.length)) as { passed: string[], failed: Array<{ name: string, error: string }> }
  }
  finally {
    fs.rmSync(scratchDir, { recursive: true, force: true })
  }
}

describe.skipIf(!HOME_APP_BIN)('unit tests running directly inside home-app', () => {
  it('passes core, disk, clean, monitor, uninstall, worker, and desktop unit suites under home-app', async () => {
    const runnerSource = `
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'

import {
  classifyByGit,
  formatBytes,
  freeSpaceOf,
  getDirSize,
  getDirSizes,
  getDirSizeSync,
  getPrimaryDiskInfo,
  getSystemInfo,
  getSystemInfoSync,
  listDisks,
  measureTree,
  measureTreeAsync,
  parsePlistToObject,
  refusesDeletion,
  repoRootOf,
  resolveAppIconFile,
  sanitizePackageName,
  sanitizePid,
  shellEscape,
  TtlCache,
} from '${path.join(ROOT, 'packages/core/src/index.ts')}'
import {
  categorizeFile,
  findDuplicates,
  findProjectArtifacts,
  scanDirectory,
  scanLargeFiles,
  shredPaths,
} from '${path.join(ROOT, 'packages/disk/src/index.ts')}'
import {
  buildKeepClause,
  CLEAN_TARGETS,
  classifySnapshot,
  extensionsPage,
  isWebStoreId,
  MAINTENANCE_TASKS,
  removeContentsAsync,
  scanPrivacyItemsAsync,
} from '${path.join(ROOT, 'packages/clean/src/index.ts')}'
import {
  calculateHealthScore,
  collectSnapshot,
  createCollectorState,
  getCpuMetrics,
  getDiskIoMetrics,
  getMemoryMetrics,
  getNetworkMetrics,
  getTopProcesses,
} from '${path.join(ROOT, 'packages/monitor/src/index.ts')}'
import {
  discoverApps,
  findRemnants,
} from '${path.join(ROOT, 'packages/uninstall/src/index.ts')}'
import { isValidRequest, runScan } from '${path.join(ROOT, 'app/Workers/disk-scan.ts')}'
import { ScanJobs } from '${path.join(ROOT, 'app/Workers/scan-jobs.ts')}'
import { DiskChanges } from '${path.join(ROOT, 'app/Support/Cleanup/disk-changes.ts')}'
import { diskSuggestions } from '${path.join(ROOT, 'app/Support/Cleanup/disk-suggestions.ts')}'
import { discoverAIWorktrees } from '${path.join(ROOT, 'app/Support/Cleanup/disk-worktrees.ts')}'
import { buildConnectCommand, validateConnectRequest } from '${path.join(ROOT, 'app/Support/Vpn/control.ts')}'
import {
  findCompanionApp,
  parseHostAuditJson,
  parseWafOutputs,
  parseZavScanLines,
  readProtectionEnginesStatus,
  runWafCheck,
} from '${path.join(ROOT, 'app/Support/Protection/engines.ts')}'
import { measurementStream } from '${path.join(ROOT, 'app/Support/measurement-stream.ts')}'
import { bundleLayout, dataDir } from '${path.join(ROOT, 'app/Desktop/bundle.ts')}'
import { ensureSchema } from '${path.join(ROOT, 'app/Desktop/server.ts')}'
import { Database } from 'bun:sqlite'

const passed: string[] = []
const failed: Array<{ name: string, error: string }> = []

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(msg)
}

async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn()
    passed.push(name)
  }
  catch (err: any) {
    failed.push({ name, error: err?.stack || err?.message || String(err) })
  }
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-home-unit-fx-'))
const homeTmp = fs.mkdtempSync(path.join(os.homedir(), '.sc-home-unit-'))

try {
  // ── @system-cleaner/core ───────────────────────────────────────────────
  await test('core: measureTree / measureTreeAsync match getDirSize & dedupe hardlinks', async () => {
    const dir = path.join(tmpRoot, 'dirsize')
    fs.mkdirSync(path.join(dir, 'sub'), { recursive: true })
    const fileA = path.join(dir, 'a.bin')
    fs.writeFileSync(fileA, Buffer.alloc(65_536, 0x41))
    fs.linkSync(fileA, path.join(dir, 'a-hardlink.bin'))
    fs.symlinkSync(fileA, path.join(dir, 'a-symlink.bin'))
    fs.writeFileSync(path.join(dir, 'sub', 'b.bin'), Buffer.alloc(32_768, 0x42))

    const syncTree = measureTree(dir, { maxDepth: 4 })
    const asyncTree = await measureTreeAsync(dir, { maxDepth: 4 })
    const duBytes = await getDirSize(dir)
    const duSyncBytes = getDirSizeSync(dir)
    const rootSync = syncTree.records.find(r => r.path === dir)?.bytes ?? 0
    const rootAsync = asyncTree.records.find(r => r.path === dir)?.bytes ?? 0

    assert(rootSync > 0 && rootSync === rootAsync, 'sync and async measureTree match: ' + rootSync + ' vs ' + rootAsync)
    assert(duBytes > 0 && duBytes === duSyncBytes, 'getDirSize and getDirSizeSync match: ' + duBytes + ' vs ' + duSyncBytes)
    // Hardlink must be counted once: total should stay well under 2x(64K)+32K = 160K
    assert(rootSync < 140_000, 'hardlink counted once: ' + rootSync)
    assert(Math.abs(rootSync - duBytes) <= 16_384, 'measureTree agrees closely with du: ' + rootSync + ' vs ' + duBytes)

    const batch = await getDirSizes([dir, path.join(dir, 'sub')])
    assert(batch[dir] === duBytes, 'getDirSizes root matches')
    assert(batch[path.join(dir, 'sub')] >= 32_768, 'getDirSizes subdir >= 32KB')
  })

  await test('core: classifyByGit distinguishes gitignored vs tracked directories via stdin', async () => {
    const repo = path.join(tmpRoot, 'git-repo')
    fs.mkdirSync(path.join(repo, 'dist'), { recursive: true })
    fs.mkdirSync(path.join(repo, 'build'), { recursive: true })
    fs.writeFileSync(path.join(repo, '.gitignore'), 'dist/\\n')
    fs.writeFileSync(path.join(repo, 'dist', 'out.js'), 'ignored')
    fs.writeFileSync(path.join(repo, 'build', 'keep.js'), 'tracked')

    const r1 = Bun.spawnSync(['git', 'init', '-q', repo])
    assert(r1.exitCode === 0, 'git init')
    Bun.spawnSync(['git', '-C', repo, 'config', 'user.email', 'test@example.com'])
    Bun.spawnSync(['git', '-C', repo, 'config', 'user.name', 'Test'])
    const r2 = Bun.spawnSync(['git', '-C', repo, 'add', 'build/keep.js', '.gitignore'])
    assert(r2.exitCode === 0, 'git add')
    const r3 = Bun.spawnSync(['git', '-C', repo, 'commit', '-q', '-m', 'init'])
    assert(r3.exitCode === 0, 'git commit')

    assert(repoRootOf(path.join(repo, 'dist')) === repo, 'repoRootOf finds repo')
    const map = await classifyByGit([path.join(repo, 'dist'), path.join(repo, 'build')])
    assert(map.get(path.join(repo, 'dist')) === 'ignored', 'dist is ignored, got: ' + map.get(path.join(repo, 'dist')))
    assert(map.get(path.join(repo, 'build')) === 'tracked', 'build is tracked, got: ' + map.get(path.join(repo, 'build')))
    assert(!refusesDeletion('ignored') && refusesDeletion('tracked') && refusesDeletion('unknown'), 'refusesDeletion policy')
  })

  await test('core: disks, free space, system info, plist, icons, format, sanitize, cache', async () => {
    const disks = await listDisks()
    assert(disks.length > 0, 'listDisks non-empty')
    const boot = await getPrimaryDiskInfo()
    assert(boot && boot.totalBytes > 0, 'getPrimaryDiskInfo valid')
    const free = freeSpaceOf('/')
    assert(typeof free === 'number' && free >= 0, 'freeSpaceOf numeric')
    const sys = await getSystemInfo()
    const sysSync = getSystemInfoSync()
    assert(sys.cpuCores > 0 && sysSync.cpuCores > 0, 'system info cpuCores')
    assert(formatBytes(1_500_000).includes('MB'), 'formatBytes')
    assert(shellEscape("a'b").includes("'"), 'shellEscape')
    assert(sanitizePackageName('bun') === 'bun' && sanitizePackageName('x; rm -rf') === null, 'sanitizePackageName')
    assert(sanitizePid(1234) === 1234 && sanitizePid(-1) === null, 'sanitizePid')
    const plist = parsePlistToObject('/System/Library/CoreServices/SystemVersion.plist')
    assert(typeof plist.ProductVersion === 'string' && plist.ProductVersion.length > 0, 'parsePlistToObject')
    if (fs.existsSync('/Applications/Safari.app')) {
      const icon = resolveAppIconFile('/Applications/Safari.app')
      assert(icon === null || icon.endsWith('.icns'), 'resolveAppIconFile')
    }
    const cache = new TtlCache<string>(5_000)
    cache.set('k', 'v')
    assert(cache.get('k') === 'v', 'TtlCache')
  })

  // ── @system-cleaner/disk ───────────────────────────────────────────────
  await test('disk: scanDirectory batches frontier dirs, handles dash names, streams progress & snapshots', async () => {
    const dir = path.join(tmpRoot, 'scan-tree')
    for (let i = 0; i < 18; i++) {
      const sub = path.join(dir, i % 2 === 0 ? 'dir-' + i : '-dash-' + i, 'leaf')
      fs.mkdirSync(sub, { recursive: true })
      fs.writeFileSync(path.join(sub, 'f.bin'), Buffer.alloc(16_384, i + 1))
    }
    const folded = path.join(dir, 'node_modules', 'pkg')
    fs.mkdirSync(folded, { recursive: true })
    fs.writeFileSync(path.join(folded, 'big.js'), Buffer.alloc(65_536, 0x61))

    let snapshots = 0
    const res = await scanDirectory(dir, {
      structureDepth: 1,
      maxDepth: 4,
      onSnapshot: () => { snapshots++ },
    })
    assert(!res.aborted, 'scan not aborted')
    assert(res.unmeasuredFolders === 0, 'zero unmeasured folders, got: ' + res.unmeasuredFolders)
    assert(res.tree.sizeBytes >= 18 * 16_384 + 65_536, 'totalBytes accurate: ' + res.tree.sizeBytes)
    assert(snapshots > 0, 'published at least one snapshot')
    const nm = (res.tree.children || []).find(c => c.name === 'node_modules')
    assert(nm && (nm.children || []).length === 0 && nm.sizeBytes >= 65_536, 'node_modules folded whole')
    assert((res.tree.children || []).some(c => c.name === '-dash-1' && c.sizeBytes >= 16_384), 'dash-prefixed dir measured')
  })

  await test('disk: scanDirectory, scanLargeFiles, and findDuplicates stay fast with progress/snapshots on 1,200+ entries', async () => {
    const perfRoot = path.join(tmpRoot, 'perf-tree')
    for (let d = 0; d < 40; d++) {
      const sub = path.join(perfRoot, 'dir-' + String(d).padStart(2, '0'), 'nested')
      fs.mkdirSync(sub, { recursive: true })
      for (let f = 0; f < 30; f++) {
        fs.writeFileSync(path.join(sub, 'file-' + String(f).padStart(2, '0') + '.txt'), 'payload-' + d + '-' + f)
      }
    }

    let progressCalls = 0
    let snapshotCalls = 0
    const t0 = Date.now()
    const treeRes = await scanDirectory(perfRoot, {
      maxDepth: 5,
      timeoutMs: 10_000,
      onProgress: () => { progressCalls++ },
      onSnapshot: () => { snapshotCalls++ },
    })
    const treeMs = Date.now() - t0
    assert(!treeRes.aborted && treeRes.unmeasuredFolders === 0, 'perf scan completed without abort or unmeasured: ' + JSON.stringify({ aborted: treeRes.aborted, unmeasured: treeRes.unmeasuredFolders }))
    assert(treeRes.tree.sizeBytes > 0 && snapshotCalls >= 1, 'perf scan measured bytes and emitted snapshot')
    assert(treeMs < 5_000, 'scanDirectory on 1,200 files under home-app took too long: ' + treeMs + 'ms (progressCalls=' + progressCalls + ')')

    const t1 = Date.now()
    const largeRes = scanLargeFiles({
      roots: [perfRoot],
      minSizeBytes: 1,
      timeoutMs: 10_000,
      onProgress: () => {},
      onSnapshot: () => {},
    })
    const largeMs = Date.now() - t1
    assert(!largeRes.truncated && largeRes.scanned >= 1_200, 'scanLargeFiles scanned all 1,200 files')
    assert(largeMs < 3_000, 'scanLargeFiles on 1,200 files under home-app took too long: ' + largeMs + 'ms')

    const t2 = Date.now()
    const dupRes = findDuplicates({
      roots: [perfRoot],
      minSizeBytes: 1,
      timeoutMs: 10_000,
      onProgress: () => {},
      onSnapshot: () => {},
    })
    const dupMs = Date.now() - t2
    assert(!dupRes.truncated && dupRes.scanned >= 1_200, 'findDuplicates scanned all 1,200 files')
    assert(dupMs < 3_000, 'findDuplicates on 1,200 files under home-app took too long: ' + dupMs + 'ms')
  })

  await test('disk: scanLargeFiles finds matching files and collapses .app bundles', () => {
    const dir = path.join(tmpRoot, 'large')
    fs.mkdirSync(path.join(dir, 'MyApp.app', 'Contents'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'MyApp.app', 'Contents', 'bin'), Buffer.alloc(200_000, 1))
    fs.writeFileSync(path.join(dir, 'movie.mp4'), Buffer.alloc(250_000, 2))
    fs.writeFileSync(path.join(dir, 'tiny.txt'), 'hi')

    const res = scanLargeFiles({ roots: [dir], minSizeBytes: 100_000 })
    assert(res.matched === 2, 'matched 2 items, got: ' + res.matched)
    assert(res.files.some(f => f.name === 'movie.mp4'), 'found movie.mp4')
    assert(res.files.some(f => f.name === 'MyApp.app' && f.isBundle), 'collapsed MyApp.app bundle')
    assert(categorizeFile('movie.mp4') === 'video', 'categorizeFile')
  })

  await test('disk: findDuplicates verifies full hashes, skips hardlinks, picks oldest keeper', () => {
    const dir = path.join(tmpRoot, 'dups')
    fs.mkdirSync(dir, { recursive: true })
    const payload = Buffer.alloc(150_000, 0x7A)
    const oldCopy = path.join(dir, 'orig.bin')
    const newCopy = path.join(dir, 'copy.bin')
    const hardlink = path.join(dir, 'hard.bin')
    const diffMid = Buffer.from(payload)
    diffMid[75_000] = 0x11

    fs.writeFileSync(oldCopy, payload)
    const oldDate = new Date(Date.now() - 86_400_000)
    fs.utimesSync(oldCopy, oldDate, oldDate)
    fs.writeFileSync(newCopy, payload)
    fs.linkSync(oldCopy, hardlink)
    fs.writeFileSync(path.join(dir, 'different-middle.bin'), diffMid)

    const res = findDuplicates({ roots: [dir], minSizeBytes: 100_000 })
    assert(res.groupCount === 1, 'exactly 1 dup group, got: ' + res.groupCount)
    assert(res.groups[0].files.length === 2, 'hardlink excluded from group, got: ' + res.groups[0].files.length)
    assert(res.groups[0].files.some(f => f.path === oldCopy && f.keep), 'oldest file marked keeper')
  })

  await test('disk: shredPaths overwrites, renames (fs.renameSync), and unlinks target', async () => {
    const target = path.join(homeTmp, 'secret.txt')
    fs.writeFileSync(target, 'sensitive-content-12345')
    const res = await shredPaths([target], { passes: 1 })
    assert(res.shredded.length === 1 && res.failed.length === 0, 'shred succeeded: ' + JSON.stringify(res))
    assert(!fs.existsSync(target), 'shredded file removed')
  })

  await test('disk: findProjectArtifacts applies lockfile and git tracked safety gates', async () => {
    const ws = path.join(tmpRoot, 'workspace')
    const proj = path.join(ws, 'demo-app')
    fs.mkdirSync(path.join(proj, 'dist'), { recursive: true })
    fs.mkdirSync(path.join(proj, 'build'), { recursive: true })
    fs.mkdirSync(path.join(proj, 'node_modules', 'dep'), { recursive: true })
    fs.writeFileSync(path.join(proj, 'package.json'), '{"name":"demo-app"}')
    fs.writeFileSync(path.join(proj, 'bun.lock'), '{}')
    fs.writeFileSync(path.join(proj, '.gitignore'), 'dist/\\nnode_modules/\\n')
    fs.writeFileSync(path.join(proj, 'dist', 'bundle.js'), Buffer.alloc(65_536, 1))
    fs.writeFileSync(path.join(proj, 'build', 'committed.js'), Buffer.alloc(65_536, 2))
    fs.writeFileSync(path.join(proj, 'node_modules', 'dep', 'index.js'), Buffer.alloc(65_536, 3))

    Bun.spawnSync(['git', 'init', '-q', proj])
    Bun.spawnSync(['git', '-C', proj, 'config', 'user.email', 'test@example.com'])
    Bun.spawnSync(['git', '-C', proj, 'config', 'user.name', 'Test'])
    Bun.spawnSync(['git', '-C', proj, 'add', 'package.json', 'bun.lock', '.gitignore', 'build/committed.js'])
    Bun.spawnSync(['git', '-C', proj, 'commit', '-q', '-m', 'init'])

    const artifacts = await findProjectArtifacts([ws], 3, 10_000)
    const nm = artifacts.find(a => a.path === path.join(proj, 'node_modules'))
    const dist = artifacts.find(a => a.path === path.join(proj, 'dist'))
    const build = artifacts.find(a => a.path === path.join(proj, 'build'))
    assert(nm && nm.risk === 'safe' && nm.git === 'ignored', 'node_modules safe & ignored: ' + JSON.stringify(nm))
    assert(dist && dist.git === 'ignored', 'dist ignored: ' + JSON.stringify(dist))
    assert(build && build.risk === 'blocked' && build.git === 'tracked', 'committed build blocked: ' + JSON.stringify(build))
  })

  // ── @system-cleaner/clean ──────────────────────────────────────────────
  await test('clean: targets, maintenance, privacy, extensions, snapshots, and removeContentsAsync preserve rules', async () => {
    assert(CLEAN_TARGETS.length > 10, 'CLEAN_TARGETS populated')
    assert(MAINTENANCE_TASKS.length > 0, 'MAINTENANCE_TASKS populated')
    const priv = await scanPrivacyItemsAsync()
    assert(Array.isArray(priv), 'scanPrivacyItemsAsync returns array')
    const keep = buildKeepClause('host_key', ['example.com'])
    assert(keep.clause.includes('host_key') && keep.params.length > 0, 'buildKeepClause works')
    assert(extensionsPage('Chrome')?.url.includes('extensions'), 'extensionsPage Chrome')
    assert(isWebStoreId('abcdefghijklmnopabcdefghijklmnop') === true, 'isWebStoreId valid')
    assert(isWebStoreId('not-a-valid-extension-id') === false, 'isWebStoreId rejects invalid')
    assert(classifySnapshot('com.apple.TimeMachine.2026-12-09-100000.local').kind === 'time-machine', 'classifySnapshot')

    const dir = path.join(tmpRoot, 'clean-dir')
    fs.mkdirSync(path.join(dir, 'memory'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'memory', 'notes.md'), 'keep')
    fs.writeFileSync(path.join(dir, 'junk.log'), 'delete')

    const out = { errors: [] as string[], kept: [] as string[], protectedSkipped: [] as string[], removedCount: 0 }
    await removeContentsAsync(dir, [path.join(dir, 'memory')], out)
    assert(out.errors.length === 0, 'removeContentsAsync no errors: ' + JSON.stringify(out.errors))
    assert(!fs.existsSync(path.join(dir, 'junk.log')), 'junk removed')
    assert(fs.existsSync(path.join(dir, 'memory', 'notes.md')), 'preserved file kept')
  })

  // ── @system-cleaner/monitor ────────────────────────────────────────────
  await test('monitor: CPU, memory, disk I/O, network, processes, and snapshot collectors work', async () => {
    const state = createCollectorState()
    const [cpu, mem, diskIo, net, procs] = await Promise.all([
      getCpuMetrics(),
      getMemoryMetrics(),
      getDiskIoMetrics(state),
      getNetworkMetrics(state),
      getTopProcesses(10),
    ])
    assert(cpu.logicalCores > 0, 'cpu cores')
    assert(mem.totalBytes > 0 && mem.usagePercent >= 0 && mem.usagePercent <= 100, 'memory metrics: ' + JSON.stringify(mem))
    assert(Array.isArray(diskIo.partitions), 'diskIo partitions')
    assert(Array.isArray(net.interfaces), 'network interfaces')
    assert(procs.length > 0 && procs[0].pid > 0, 'top processes')
    const snap = await collectSnapshot(state, { processCount: 5 })
    const health = calculateHealthScore(cpu, mem, diskIo, snap.battery)
    assert(health.score >= 0 && health.score <= 100 && typeof health.label === 'string', 'health score in range: ' + JSON.stringify(health))
  })

  // ── @system-cleaner/uninstall ──────────────────────────────────────────
  await test('uninstall: discoverApps populates birthtime installDate and findRemnants scans cleanly', async () => {
    const apps = await discoverApps()
    assert(apps.length > 0, 'discoverApps found apps')
    assert(apps.some(a => a.installDate instanceof Date), 'at least one app has birthtime installDate')
    const remnants = await findRemnants(apps[0])
    assert(Array.isArray(remnants), 'findRemnants returns array')
  })

  // ── Workers, Support, Desktop ──────────────────────────────────────────
  await test('workers: disk-scan runScan writes progress.json and ScanJobs omits known results', async () => {
    assert(isValidRequest({ kind: 'tree', home: tmpRoot }), 'isValidRequest accepts tree')
    assert(!isValidRequest({ kind: 'bogus' }), 'isValidRequest rejects invalid')

    const progressFile = path.join(tmpRoot, 'worker-progress.json')
    const result = await runScan({ kind: 'tree', home: path.join(tmpRoot, 'large'), maxDepth: 3, progressFile })
    assert(result.success === true && Number(result.totalBytes) > 0, 'runScan succeeded')
    assert(fs.existsSync(progressFile), 'worker-progress.json created atomically')

    const jobs = new ScanJobs<string>(async (_req, _sig, pub) => {
      pub({ scanned: 5, path: tmpRoot, measuredBytes: 100, snapshot: { success: true, totalBytes: 100 } })
      assert(jobs.activeProgress()?.progress.snapshot?.totalBytes === 100, 'activeProgress keeps snapshot')
      return { success: true, totalBytes: 200 }
    })
    await jobs.start('tree', tmpRoot)
    const id = jobs.sessions()[0].id
    assert(jobs.sessions({ tree: id })[0].resultOmitted === true, 'sessions omits known result')
  })

  await test('support: DiskChanges watches with fs.watch, VPN uses real UID, measurementStream emits NDJSON', async () => {
    const watchRoot = path.join(tmpRoot, 'watch-root')
    fs.mkdirSync(watchRoot, { recursive: true })
    const f = path.join(watchRoot, 'item.txt')
    fs.writeFileSync(f, 'x')
    const dc = new DiskChanges(watchRoot)
    const r1 = dc.read(0)
    assert(r1.watching === true, 'DiskChanges activated fs.watch')
    dc.mark(f)
    const r2 = dc.read(r1.revision)
    assert(r2.revision > r1.revision && r2.removed.includes(f), 'DiskChanges tracks removed path')
    dc.close()

    assert(validateConnectRequest({ coordinatorUrl: 'wss://vpn.example.com' }).ok, 'validateConnectRequest accepts wss://')
    assert(!validateConnectRequest({ coordinatorUrl: 'https://vpn.example.com' }).ok, 'validateConnectRequest rejects https://')
    const cmd = buildConnectCommand('/usr/local/bin/localtunnels', { coordinatorUrl: 'wss://vpn.example.com' })
    assert(!cmd.includes('undefined'), 'VPN command never interpolates undefined UID: ' + cmd.slice(0, 200))

    assert(Array.isArray(discoverAIWorktrees(new Set())), 'discoverAIWorktrees runs cleanly')
    assert(Array.isArray(diskSuggestions(undefined, new Set())), 'diskSuggestions runs cleanly')

    const resp = measurementStream(async (publish) => {
      publish({ '/a': 1024 })
      return { success: true, sizes: { '/a': 1024 } }
    })
    const lines = (await resp.text()).trim().split('\\n').map(l => JSON.parse(l))
    assert(lines.length === 2 && lines[0].sizes['/a'] === 1024 && lines[1].complete === true, 'measurementStream NDJSON')
  })

  await test('protection: zig-anti-virus, zig-waf, macOS firewall, and Guardian/VPN companion metadata work in home-app', async () => {
    const status = await readProtectionEnginesStatus(true)
    assert(typeof status.antivirus.available === 'boolean', 'antivirus status boolean')
    assert(typeof status.waf.available === 'boolean', 'waf status boolean')
    assert(findCompanionApp('guardian').name === 'Guardian', 'guardian companion metadata')
    assert(findCompanionApp('vpn').name === 'VPN', 'vpn companion metadata')

    const parsedAudit = parseHostAuditJson('{"score":91,"label":"good","highest":"low","findings":[]}', 'v0.1.1', 10)
    assert(parsedAudit && parsedAudit.score === 91, 'parseHostAuditJson')
    const parsedScan = parseZavScanLines('{"path":"/a","status":"OK","detail":null}', '/a', '/db', 5)
    assert(parsedScan.scanned === 1 && parsedScan.clean === 1, 'parseZavScanLines')
    const parsedWaf = parseWafOutputs('ok (2 rule(s))', true, 'BLOCKED')
    assert(parsedWaf.valid && parsedWaf.ruleCount === 2 && parsedWaf.decision === 'BLOCKED', 'parseWafOutputs')

    if (status.waf.available) {
      const q = String.fromCharCode(34)
      const rules = 'SecRuleEngine On\\nSecRule ARGS ' + q + '@rx (?i)or\\\\s+1=1' + q + ' ' + q + 'id:1001,phase:2,deny,status:403' + q
      const liveWaf = await runWafCheck({ inlineRules: rules, method: 'GET', uri: '/?id=1%20OR%201=1' })
      assert(liveWaf.ok && liveWaf.report.valid && liveWaf.report.decision === 'BLOCKED', 'live zig-waf test in home-app: ' + JSON.stringify(liveWaf))
    }
  })

  await test('desktop: bundleLayout, dataDir, and ensureSchema apply all SQLite migrations cleanly', () => {
    const mac = bundleLayout('/Applications/SystemCleaner.app/Contents/MacOS/SystemCleaner', 'darwin')
    assert(mac.webRoot.endsWith('Contents/Resources/web'), 'darwin layout')
    const win = bundleLayout('C:\\\\Program Files\\\\SystemCleaner\\\\SystemCleaner.exe', 'win32')
    assert(win.craftBinary.endsWith('craft-runtime.exe'), 'win32 layout')
    assert(dataDir('linux', 'SystemCleaner', '/home/u', {}).includes('.local/share/SystemCleaner'), 'linux dataDir')

    const dbPath = path.join(tmpRoot, 'schema.sqlite')
    const repoRoot = process.env.SYSTEM_CLEANER_REPO_ROOT!
    const packagedMigrations = path.join(repoRoot, 'storage/framework/desktop-dist/SystemCleaner.app/Contents/Resources/migrations')
    const migrationsDir = fs.existsSync(packagedMigrations) ? packagedMigrations : path.join(repoRoot, 'database/migrations')
    assert(fs.existsSync(migrationsDir) && fs.readdirSync(migrationsDir).some(name => name.endsWith('.sql')), 'build the app or generate migrations before the native schema test')
    ensureSchema(dbPath, migrationsDir)
    const db = new Database(dbPath)
    const tables = (db.query("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>).map(t => t.name)
    db.close()
    assert(tables.includes('cleanup_runs') && tables.includes('activity_events') && tables.includes('app_preferences'), 'all migrations applied: ' + tables.join(','))
  })
}
finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true })
  fs.rmSync(homeTmp, { recursive: true, force: true })
}

console.log('__HOME_UNIT_RESULTS__=' + JSON.stringify({ passed, failed }))
`
    const result = await runInHomeApp(runnerSource)
    if (result.failed.length > 0) {
      throw new Error(`home-app unit test failures:\n${result.failed.map(f => `- ${f.name}:\n${f.error}`).join('\n\n')}`)
    }
    expect(result.passed.length).toBeGreaterThanOrEqual(12)
  }, 60_000)
})
