import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { cleanDirectory, cleanTargets, dedupeNestedPaths } from '../packages/clean/src/cleaner'
import type { CleanTarget } from '../packages/clean/src/types'
import { HOME, isSystemProtectedCache, PLATFORM } from '../packages/core/src'
import { getCleanupTargetsCached } from '../routes/data-service'

const SCRATCH_PREFIX = '.sc-qc-resilience-'
let ROOT: string

beforeEach(() => {
  ROOT = fs.mkdtempSync(path.join(os.homedir(), SCRATCH_PREFIX))
})

afterEach(() => {
  const resolved = fs.realpathSync(ROOT)
  if (path.dirname(resolved) !== fs.realpathSync(os.homedir()) || !path.basename(resolved).startsWith(SCRATCH_PREFIX))
    throw new Error(`refusing to rm anything outside this test scratch folder: ${resolved}`)
  fs.rmSync(resolved, { recursive: true, force: true })
})

describe('single-file clean targets (ENOTDIR regression)', () => {
  it('deletes a regular file cleanly instead of failing with ENOTDIR scandir', async () => {
    const compdump = path.join(ROOT, '.zcompdump')
    const payload = '#compdef sample\n'.repeat(128)
    fs.writeFileSync(compdump, payload)

    const result = await cleanDirectory(compdump, [])
    expect(result.errors).toEqual([])
    expect(result.permissionDenied).toBe(false)
    expect(result.freedBytes).toBe(Buffer.byteLength(payload))
    expect(fs.existsSync(compdump)).toBe(false)
  })
})

describe('nested target deduplication (ENOENT / Path does not exist regression)', () => {
  it('folds nested child targets under their shallowest ancestor regardless of order', () => {
    const caches = { id: 'user-caches', path: path.join(ROOT, 'Caches') }
    const google = { id: 'google', path: path.join(ROOT, 'Caches', 'Google') }
    const chrome = { id: 'chrome', path: path.join(ROOT, 'Caches', 'Google', 'Chrome') }
    const sibling = { id: 'caches2', path: path.join(ROOT, 'Caches2') }

    // Pass deepest first to verify coveredBy always points to the shallowest root.
    const { roots, covered } = dedupeNestedPaths([chrome, google, caches, sibling], t => t.path)
    expect(roots.map(t => t.id)).toEqual(['user-caches', 'caches2'])
    expect(covered.map(c => ({ id: c.item.id, by: c.coveredBy.id }))).toEqual([
      { id: 'chrome', by: 'user-caches' },
      { id: 'google', by: 'user-caches' },
    ])
  })

  it('cleanTargets cleans a parent and its nested children without false child failures', async () => {
    const cachesDir = path.join(ROOT, 'Caches')
    const bunDir = path.join(cachesDir, 'bun')
    const xcodeDir = path.join(cachesDir, 'com.apple.dt.Xcode')
    fs.mkdirSync(bunDir, { recursive: true })
    fs.mkdirSync(xcodeDir, { recursive: true })
    fs.writeFileSync(path.join(bunDir, 'a.bin'), '12345')
    fs.writeFileSync(path.join(xcodeDir, 'b.bin'), '67890')

    const makeTarget = (id: string, name: string, p: string): CleanTarget => ({
      id,
      name,
      path: p,
      icon: 'i-f7-folder',
      category: 'cache',
      description: name,
      contentsOnly: true,
      requiresSudo: false,
      risk: 'safe',
    })

    const { results } = await cleanTargets([
      makeTarget('user-caches', 'User Caches', cachesDir),
      makeTarget('bun-cache', 'Bun Cache', bunDir),
      makeTarget('xcode-cache', 'Xcode Cache', xcodeDir),
    ])

    expect(results).toHaveLength(3)
    for (const r of results) {
      expect(r.success, `${r.targetId}: ${r.errors.join(', ')}`).toBe(true)
      expect(r.errors).toEqual([])
    }
    expect(fs.readdirSync(cachesDir)).toEqual([])
  })
})

describe('macOS Data Vault and EPERM resilience', () => {
  it('identifies macOS Data Vault caches while allowing ordinary app caches', () => {
    if (PLATFORM === 'windows') return
    expect(isSystemProtectedCache(path.join(HOME, 'Library/Caches/CloudKit'))).toBe(true)
    expect(isSystemProtectedCache(path.join(HOME, 'Library/Caches/familycircled'))).toBe(true)
    expect(isSystemProtectedCache(path.join(HOME, 'Library/Caches/com.apple.HomeKit'))).toBe(true)
    expect(isSystemProtectedCache(path.join(HOME, 'Library/Caches/com.apple.containermanagerd'))).toBe(true)
    expect(isSystemProtectedCache(path.join(HOME, 'Library/Caches/com.apple.Music'))).toBe(true)
    expect(isSystemProtectedCache(path.join(HOME, 'Library/Caches/bun'))).toBe(false)
    expect(isSystemProtectedCache(path.join(HOME, 'Library/Caches/com.apple.dt.Xcode'))).toBe(false)
  })

  it('skips per-entry EPERM inside a broad directory without failing the whole clean', async () => {
    const dir = path.join(ROOT, 'MixedCaches')
    const removable = path.join(dir, 'normal-app')
    const locked = path.join(dir, 'locked-vault')
    fs.mkdirSync(removable, { recursive: true })
    fs.mkdirSync(locked, { recursive: true })
    fs.writeFileSync(path.join(removable, 'data.bin'), 'x'.repeat(2048))
    fs.writeFileSync(path.join(locked, 'secret.bin'), 'y'.repeat(512))

    const realRm = fs.promises.rm.bind(fs.promises)
    const rmSpy = spyOn(fs.promises, 'rm').mockImplementation(async (target, opts) => {
      if (String(target) === locked) {
        const err = new Error(`EPERM: operation not permitted, rm '${locked}'`) as NodeJS.ErrnoException
        err.code = 'EPERM'
        throw err
      }
      return realRm(target, opts)
    })

    try {
      const result = await cleanDirectory(dir, [])
      expect(result.errors).toEqual([])
      expect(result.permissionDenied).toBe(false)
      expect(result.protectedSkipped).toBe(1)
      expect(fs.existsSync(removable)).toBe(false)
      expect(fs.existsSync(locked)).toBe(true)
    }
    finally {
      rmSpy.mockRestore()
    }
  })

  it('surfaces an actionable Full Disk Access message when the target itself hits EPERM on scandir', async () => {
    const dir = path.join(ROOT, 'TccLocked')
    fs.mkdirSync(dir, { recursive: true })

    const realReaddir = fs.promises.readdir.bind(fs.promises)
    const readdirSpy = spyOn(fs.promises, 'readdir').mockImplementation((async (target: fs.PathLike, opts?: unknown) => {
      if (String(target) === dir) {
        const err = new Error(`EPERM: operation not permitted, scandir '${dir}'`) as NodeJS.ErrnoException
        err.code = 'EPERM'
        throw err
      }
      return realReaddir(target, opts as Parameters<typeof realReaddir>[1])
    }) as typeof fs.promises.readdir)

    try {
      const result = await cleanDirectory(dir, [])
      expect(result.permissionDenied).toBe(true)
      expect(result.errors).toHaveLength(1)
      expect(result.errors[0]).toContain('Full Disk Access')
      expect(result.errors[0]).not.toContain('scandir')
    }
    finally {
      readdirSpy.mockRestore()
    }
  })
})

describe('Quick Clean unreadable target filtering and UI', () => {
  it('never lists a directory in targets that fails opendir with EPERM', () => {
    const { targets, protectedTargets, protectedCount } = getCleanupTargetsCached(true)
    expect(protectedCount).toBe(protectedTargets.length)
    const protectedIds = new Set(protectedTargets.map(t => t.id))

    for (const t of targets) {
      expect(protectedIds.has(t.id), `${t.id} should not appear in both lists`).toBe(false)
      const st = fs.statSync(t.path)
      if (st.isDirectory()) {
        const dh = fs.opendirSync(t.path)
        dh.closeSync()
      }
    }
  })

  it('wires Full Disk Access notice and nested deduplication in Quick Clean views', async () => {
    const panel = await Bun.file('resources/components/CleanupPanel.stx').text()
    const view = await Bun.file('resources/views/app/cleanup.stx').text()
    expect(panel).toContain('protectedCount > 0')
    expect(panel).toContain('/api/open-privacy-settings')
    expect(panel).toContain('refreshTargets(true)')
    expect(view).toContain('_partitionNestedTargets')
    expect(view).toContain('refreshTargets(true, true)')
  })
})
