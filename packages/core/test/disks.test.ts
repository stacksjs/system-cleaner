import { describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import process from 'node:process'
import { bootMountPoint, listDisks, parseMacMounts, readMountTable, usageOf } from '../src/disks'

/**
 * Mounted volumes, and how full they are.
 *
 * Two bugs met here, and the tests are shaped by both.
 *
 * The first was the shell. This came from `exec('df -k')`, and `exec` runs
 * everything through `sh -c`, which Windows does not have — so the figures
 * worked for whoever had Git for Windows installed and came back empty for
 * everyone else.
 *
 * The second was the arithmetic, and it was live on macOS. The sizes were read
 * out of `df`'s columns, and on APFS `used` describes the sealed root volume
 * while `total` describes the shared container. Measured on the machine this
 * was written against: 460.4 GB total, 11.6 GB "used", 67.2 GB available, so
 * `used / total` came to 2% for a disk that is 85% full.
 *
 * And a third found on the way: plain `df -k` on macOS prints three inode
 * columns, while the parser read the mount point as the sixth field — the
 * layout `-P` produces. Every mount point came back as `455008 702793320 0% /`,
 * which matched none of the skip rules and was never equal to `/`, so
 * `getPrimaryDiskInfo` silently returned whichever volume was listed first.
 */

const POSIX = process.platform !== 'win32'

describe('listDisks', () => {
  it('finds the volume the machine booted from', async () => {
    const disks = await listDisks()
    expect(disks.length).toBeGreaterThan(0)

    // Exact equality, which is the assertion the mount-point parse broke. A
    // `/` that is really `455008 702793320 0% /` passes every substring check
    // and fails this one.
    const boot = disks.find(d => d.mountPoint === bootMountPoint())
    expect(boot, `no volume is mounted at ${bootMountPoint()}`).toBeDefined()
  })

  it('names mount points that are real paths', async () => {
    for (const disk of await listDisks()) {
      expect(path.isAbsolute(disk.mountPoint), disk.mountPoint).toBe(true)
      // The symptom of the parse bug: numeric columns carried into the name.
      expect(disk.mountPoint, 'a df column leaked into the mount point').not.toMatch(/^\d/)
    }
  })

  it('reports sizes that add up', async () => {
    for (const disk of await listDisks()) {
      expect(disk.totalBytes).toBeGreaterThan(0)
      // Free plus used is total by construction, and that is the point: the
      // three used to come from columns that described different scopes.
      expect(disk.usedBytes + disk.freeBytes).toBe(disk.totalBytes)
      expect(disk.usedPercent).toBe(Math.round((disk.usedBytes / disk.totalBytes) * 100))
      expect(disk.usedPercent).toBeGreaterThanOrEqual(0)
      expect(disk.usedPercent).toBeLessThanOrEqual(100)
    }
  })

  /**
   * The numbers have to match what the OS's own tool says, or this is just a
   * different way to be wrong.
   *
   * `total` is compared exactly — it does not move. `available` gets a
   * tolerance, because anything running on the machine writes between the two
   * calls.
   */
  it('agrees with df about the boot volume', async () => {
    if (!POSIX) return

    const out = spawnSync('df', ['-P', '-k', '/'], { encoding: 'utf8' })
    const parts = out.stdout.split('\n')[1]?.trim().split(/\s+/)
    expect(parts, 'df produced no data line').toBeDefined()

    const dfTotal = Number.parseInt(parts![1], 10) * 1024
    const dfAvail = Number.parseInt(parts![3], 10) * 1024

    const boot = (await listDisks()).find(d => d.mountPoint === '/')!
    expect(boot.totalBytes).toBe(dfTotal)
    expect(Math.abs(boot.freeBytes - dfAvail) / dfTotal).toBeLessThan(0.01)

    // The percentage, derived from df's own two columns by the same
    // definition. Deliberately not compared against df's Capacity column:
    // that is `used / (used + avail)`, which mixes the very two scopes this
    // module exists to stop mixing. On this disk it reads 15% against a real
    // 86%, and the first version of this assertion only passed because
    // `100 - 15` happened to land near 85.
    const expectedPercent = Math.round(((dfTotal - dfAvail) / dfTotal) * 100)
    expect(Math.abs(boot.usedPercent - expectedPercent)).toBeLessThanOrEqual(1)
  })

  it('leaves out volumes too small to be storage', async () => {
    for (const disk of await listDisks())
      expect(disk.totalBytes).toBeGreaterThanOrEqual(1024 ** 3)
  })
})

/**
 * Recovery and every simulator runtime were listed as disks. They are images
 * the OS mounts for itself, built full, so each one read as a volume that had
 * run out of space and dragged the health score down with it.
 */
describe('parseMacMounts', () => {
  const table = [
    '/dev/disk3s1s1 on / (apfs, sealed, local, read-only, journaled)',
    'devfs on /dev (devfs, local, nobrowse)',
    '/dev/disk3s5 on /System/Volumes/Data (apfs, local, journaled, nobrowse, protect, root data)',
    '/dev/disk3s3 on /Volumes/Recovery (apfs, local, journaled, nobrowse)',
    '/dev/disk5s1 on /private/var/run/com.apple.security.cryptexd/mnt/com.apple.iPhoneOS.SimulatorRuntime-v24.2.8117.0.3SwKDv (apfs, sealed, local, read-only, journaled, nobrowse)',
    '/dev/disk7s1 on /Library/Developer/CoreSimulator/Volumes/iOS_22A3351 (apfs, local, nodev, nosuid, read-only, journaled, noowners, noatime)',
    'map auto_home on /System/Volumes/Data/home (autofs, automounted, nobrowse)',
    '/dev/disk8s1 on /Volumes/Photos on tour (2024) (apfs, local, nodev, nosuid, journaled, noowners)',
    '//ada@nas.local/media on /Volumes/media (smbfs, nodev, nosuid, mounted by ada)',
  ].join('\n')

  it('keeps the boot volume and drives a person attached, and nothing else', () => {
    expect(parseMacMounts(table)).toEqual([
      { mountPoint: '/', filesystem: '/dev/disk3s1s1' },
      { mountPoint: '/Volumes/Photos on tour (2024)', filesystem: '/dev/disk8s1' },
      { mountPoint: '/Volumes/media', filesystem: '//ada@nas.local/media' },
    ])
  })

  it.skipIf(process.platform !== 'darwin')('leaves out what this Mac marks as its own', async () => {
    const own = spawnSync('/sbin/mount', { encoding: 'utf8' }).stdout.split('\n')
      .filter(line => /[(,] ?nobrowse[,)]/.test(line))
    for (const disk of await listDisks())
      expect(own.some(line => line.includes(` on ${disk.mountPoint} (`)), disk.mountPoint).toBe(false)
  })
})

/** A network drive that has gone away blocks `df` until it answers. */
describe.skipIf(!POSIX)('readMountTable', () => {
  it('gives up on a command that never answers', async () => {
    const started = Date.now()
    expect(await readMountTable(['sh', '-c', 'echo partial; sleep 5'], 150)).toBeNull()
    expect(Date.now() - started).toBeLessThan(2000)
  })

  it('returns the output of one that does, and null for one that is missing', async () => {
    expect(await readMountTable(['echo', 'hello'])).toBe('hello\n')
    expect(await readMountTable(['system-cleaner-no-such-command-9f3a'])).toBeNull()
  })
})

describe('usageOf', () => {
  it('describes a path that exists', async () => {
    const usage = await usageOf(bootMountPoint())
    expect(usage).not.toBeNull()
    expect(usage!.totalBytes).toBeGreaterThan(0)
    expect(usage!.freeBytes).toBeGreaterThanOrEqual(0)
  })

  it('returns null rather than throwing for a path that does not', async () => {
    expect(await usageOf(path.join(bootMountPoint(), 'no-such-volume-here-at-all'))).toBeNull()
  })
})

describe('bootMountPoint', () => {
  it('is the root on POSIX and a drive root on Windows', () => {
    if (POSIX) {
      expect(bootMountPoint()).toBe('/')
      return
    }
    // Not hardcoded to `C:\`: the system drive is usually C and is not
    // guaranteed to be.
    expect(bootMountPoint()).toMatch(/^[A-Z]:\\$/i)
    expect(bootMountPoint()).toBe(`${process.env.SystemDrive || 'C:'}\\`)
  })
})

/**
 * The regression guard for the original bug, stated as the thing that caused
 * it: this module must not reach the shell.
 *
 * Cheap, and it holds where a behavioural test cannot — on macOS `sh` is
 * present, so nothing observable distinguishes "spawns df directly" from
 * "spawns sh which spawns df" until someone runs it on Windows.
 */
describe('no shell', () => {
  it('does not route through exec', async () => {
    const src = await Bun.file('packages/core/src/disks.ts').text()
    // Comments stripped first: this file explains the shell problem at
    // length, and the first version of this test failed on its own prose.
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')

    expect(code).not.toContain('./exec')
    // And no shell reached around it either.
    expect(code).not.toMatch(/'(?:sh|bash|zsh|cmd(?:\.exe)?|cmd\/c)'/)
  })
})
