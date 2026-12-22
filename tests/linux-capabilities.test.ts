import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { buildLinuxTargets } from '../packages/clean/src/categories-linux'
import { chromiumRoots, firefoxRoots } from '../packages/clean/src/browser'
import { buildLinuxPaths, isPathSafe } from '../packages/core/src/paths'
import { formatTrashInfo, moveToFreeDesktopTrash } from '../packages/disk/src/trash-linux'
import { parseProcMeminfo } from '../packages/monitor/src/memory'
import { parseUnixPsOutput } from '../packages/monitor/src/processes'

describe('Linux paths & XDG clean targets', () => {
  const env = {
    HOME: '/home/ada',
    XDG_CACHE_HOME: '/home/ada/.xdg-cache',
    XDG_DATA_HOME: '/home/ada/.xdg-data',
    XDG_CONFIG_HOME: '/home/ada/.xdg-config',
    XDG_STATE_HOME: '/home/ada/.xdg-state',
  }

  it('honors XDG environment variables and defaults cleanly', () => {
    const custom = buildLinuxPaths(env)
    expect(custom.cacheHome).toBe('/home/ada/.xdg-cache')
    expect(custom.dataHome).toBe('/home/ada/.xdg-data')
    expect(custom.trashFiles).toBe('/home/ada/.xdg-data/Trash/files')
    expect(custom.trashInfo).toBe('/home/ada/.xdg-data/Trash/info')

    const defaults = buildLinuxPaths({ HOME: '/home/ada' })
    expect(defaults.cacheHome).toBe('/home/ada/.cache')
    expect(defaults.dataHome).toBe('/home/ada/.local/share')
    expect(defaults.configHome).toBe('/home/ada/.config')
    expect(defaults.trashFiles).toBe('/home/ada/.local/share/Trash/files')
  })

  it('builds user-scope Linux clean targets with Trash and browsers', () => {
    const targets = buildLinuxTargets(env)
    expect(targets.length).toBeGreaterThanOrEqual(45)
    for (const target of targets) {
      expect(target.requiresSudo).toBeFalsy()
      expect(target.path.startsWith('/home/ada/')).toBe(true)
    }
    const ids = new Set(targets.map(t => t.id))
    expect(ids.has('linux-thumbnails')).toBe(true)
    expect(ids.has('chrome-cache')).toBe(true)
    expect(ids.has('firefox-cache')).toBe(true)
    expect(ids.has('npm-cache')).toBe(true)
    expect(ids.has('cargo-cache')).toBe(true)
    expect(ids.has('trash')).toBe(true)
  })

  it('blocks Linux system roots in isPathSafe', () => {
    if (process.platform === 'win32') return
    for (const root of ['/proc', '/sys', '/dev', '/boot', '/lib', '/lib64', '/opt', '/root']) {
      expect(isPathSafe(root).safe).toBe(false)
    }
  })
})

describe('FreeDesktop.org Trash specification', () => {
  let tmpRoot = ''

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-linux-trash-'))
  })

  afterEach(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('formats spec-compliant .trashinfo metadata with percent-encoded paths', () => {
    const info = formatTrashInfo('/home/ada/Documents/my file #1.txt', new Date(2026, 11, 7, 9, 5, 3))
    expect(info).toBe(
      '[Trash Info]\n'
      + 'Path=/home/ada/Documents/my%20file%20%231.txt\n'
      + 'DeletionDate=2026-12-07T09:05:03\n',
    )
  })

  it('moves files to XDG_DATA_HOME/Trash and resolves filename collisions cleanly', async () => {
    const fakeEnv = { HOME: tmpRoot, XDG_DATA_HOME: path.join(tmpRoot, 'xdg-data') }
    const f1 = path.join(tmpRoot, 'report.txt')
    fs.writeFileSync(f1, 'first')

    const res1 = await moveToFreeDesktopTrash(f1, fakeEnv)
    expect(res1.ok).toBe(true)
    expect(fs.existsSync(f1)).toBe(false)
    expect(fs.readFileSync(res1.trashedPath!, 'utf8')).toBe('first')
    expect(fs.readFileSync(res1.infoPath!, 'utf8')).toContain('[Trash Info]\nPath=')

    // Re-create a file with the exact same name and trash it again — must pick `report.2.txt`
    fs.writeFileSync(f1, 'second')
    const res2 = await moveToFreeDesktopTrash(f1, fakeEnv)
    expect(res2.ok).toBe(true)
    expect(path.basename(res2.trashedPath!)).toBe('report.2.txt')
    expect(fs.readFileSync(res2.trashedPath!, 'utf8')).toBe('second')
    expect(fs.readFileSync(res1.trashedPath!, 'utf8')).toBe('first')
  })
})

describe('Linux monitor parsers', () => {
  it('parses /proc/meminfo accurately into MemoryMetrics', () => {
    const sample = [
      'MemTotal:       16384000 kB',
      'MemFree:         2048000 kB',
      'MemAvailable:    8192000 kB',
      'Buffers:          512000 kB',
      'Cached:          5632000 kB',
      'Active:          6144000 kB',
      'SwapTotal:       4096000 kB',
      'SwapFree:        3072000 kB',
      'KernelStack:       16384 kB',
    ].join('\n')

    const metrics = parseProcMeminfo(sample)
    expect(metrics).not.toBeNull()
    expect(metrics!.totalBytes).toBe(16384000 * 1024)
    expect(metrics!.freeBytes).toBe(8192000 * 1024)
    expect(metrics!.usedBytes).toBe(8192000 * 1024)
    expect(metrics!.usagePercent).toBe(50)
    expect(metrics!.swapTotalBytes).toBe(4096000 * 1024)
    expect(metrics!.swapUsedBytes).toBe(1024000 * 1024)
    expect(metrics!.pressure).toBe('nominal')
  })

  it('parses GNU ps output from Linux with spaces in args', () => {
    const sample = [
      'ada       1234 42.5  3.2 512000 /usr/bin/google-chrome --enable-features=Vulkan',
      'root         1  0.0  0.0  12288 /sbin/init splash',
      'ada       5678  1.2  0.8 128000 /usr/bin/bun run server.ts',
    ].join('\n')

    const procs = parseUnixPsOutput(sample, true, 10)
    expect(procs.length).toBe(2)
    expect(procs[0].name).toBe('google-chrome')
    expect(procs[0].pid).toBe(1234)
    expect(procs[0].cpuPercent).toBe(42.5)
    expect(procs[0].memoryMB).toBe(Math.round(512000 * 1024 / 1e6))
    expect(procs[1].name).toBe('bun')
  })
})

describe('Multi-platform browser roots', () => {
  it('covers modern macOS browsers including Dia, Vivaldi, Opera, and Zen', () => {
    const chrom = chromiumRoots('macos', { HOME: '/Users/chris' }).map(r => r.browser)
    expect(chrom).toContain('Chrome')
    expect(chrom).toContain('Arc')
    expect(chrom).toContain('Dia')
    expect(chrom).toContain('Vivaldi')
    expect(chrom).toContain('Opera')

    const gecko = firefoxRoots('macos', { HOME: '/Users/chris' })
    expect(gecko.map(r => r.browser)).toEqual(['Firefox', 'Zen'])
  })

  it('uses platform-correct Firefox cache paths on Linux and Windows (never ~/Library/Caches)', () => {
    const linuxFf = firefoxRoots('linux', { HOME: '/home/ada', XDG_CACHE_HOME: '/home/ada/.cache' })[0]
    expect(linuxFf.profilesDir).toBe('/home/ada/.mozilla/firefox')
    expect(linuxFf.cacheDir).toBe('/home/ada/.cache/mozilla/firefox')

    const winFf = firefoxRoots('windows', {
      USERPROFILE: 'C:\\Users\\ada',
      APPDATA: 'C:\\Users\\ada\\AppData\\Roaming',
      LOCALAPPDATA: 'C:\\Users\\ada\\AppData\\Local',
    })[0]
    expect(winFf.profilesDir).toBe('C:\\Users\\ada\\AppData\\Roaming\\Mozilla\\Firefox\\Profiles')
    expect(winFf.cacheDir).toBe('C:\\Users\\ada\\AppData\\Local\\Mozilla\\Firefox\\Profiles')
  })
})
