import { describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  buildReleaseUpdateManifest,
  discoverReleaseDesktopArtifacts,
  normalizeUpdateManifest,
  resolvePlatformUpdate,
} from '../app/Support/Update/manifest'

function scratch(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sc-manifest-test-'))
}

function writeAsset(dir: string, name: string, body: string): string {
  const file = path.join(dir, name)
  fs.writeFileSync(file, body)
  return file
}

function sha256(body: string): string {
  return crypto.createHash('sha256').update(body).digest('hex')
}

describe('discoverReleaseDesktopArtifacts', () => {
  it('discovers macOS, Windows, and Linux desktop artifacts without picking CLI zips', () => {
    const dir = scratch()
    writeAsset(dir, 'SystemCleaner-1.4.4.dmg', 'mac-dmg')
    writeAsset(dir, 'SystemCleaner-1.4.4-windows-x64.zip', 'win-x64-zip')
    writeAsset(dir, 'SystemCleaner-1.4.4-windows-arm64.zip', 'win-arm64-zip')
    writeAsset(dir, 'SystemCleaner-1.4.4-linux-x64.tar.gz', 'linux-x64-tar')
    writeAsset(dir, 'system-cleaner-windows-x64.zip', 'cli-only-zip')
    writeAsset(dir, 'system-cleaner-darwin-arm64.zip', 'cli-only-mac')

    const found = discoverReleaseDesktopArtifacts(dir, '1.4.4')

    expect(Object.keys(found).sort()).toEqual([
      'darwin',
      'linux',
      'linux-x64',
      'win32',
      'win32-arm64',
      'win32-x64',
    ])
    expect(path.basename(found.darwin)).toBe('SystemCleaner-1.4.4.dmg')
    expect(path.basename(found.win32)).toBe('SystemCleaner-1.4.4-windows-x64.zip')
    expect(path.basename(found['win32-arm64'])).toBe('SystemCleaner-1.4.4-windows-arm64.zip')
    expect(path.basename(found.linux)).toBe('SystemCleaner-1.4.4-linux-x64.tar.gz')
  })

  it('omits darwin when no signed macOS DMG was built and still describes Windows', () => {
    const dir = scratch()
    writeAsset(dir, 'SystemCleaner-1.4.4-windows-x64.zip', 'win-only-zip')

    const found = discoverReleaseDesktopArtifacts(dir, '1.4.4')

    expect(found.darwin).toBeUndefined()
    expect(path.basename(found.win32)).toBe('SystemCleaner-1.4.4-windows-x64.zip')
    expect(path.basename(found['win32-x64'])).toBe('SystemCleaner-1.4.4-windows-x64.zip')
  })
})

describe('buildReleaseUpdateManifest', () => {
  it('emits accurate release URLs, byte sizes, and SHA-256 digests for every platform', () => {
    const dir = scratch()
    writeAsset(dir, 'SystemCleaner-1.5.0.dmg', 'macos-bytes')
    writeAsset(dir, 'SystemCleaner-1.5.0-windows-x64.zip', 'windows-bytes')
    writeAsset(dir, 'SystemCleaner-1.5.0-linux-x64.tar.gz', 'linux-bytes')

    const manifest = buildReleaseUpdateManifest({
      repository: 'stacksjs/system-cleaner',
      version: '1.5.0',
      assetsDir: dir,
    })

    expect(manifest.version).toBe('1.5.0')
    expect(manifest.platforms.darwin).toEqual({
      url: 'https://github.com/stacksjs/system-cleaner/releases/download/v1.5.0/SystemCleaner-1.5.0.dmg',
      size: Buffer.byteLength('macos-bytes'),
      sha256: sha256('macos-bytes'),
      delta: [],
    })
    expect(manifest.platforms.win32).toEqual({
      url: 'https://github.com/stacksjs/system-cleaner/releases/download/v1.5.0/SystemCleaner-1.5.0-windows-x64.zip',
      size: Buffer.byteLength('windows-bytes'),
      sha256: sha256('windows-bytes'),
      delta: [],
    })
    expect(manifest.platforms['win32-x64']).toEqual(manifest.platforms.win32)
    expect(manifest.platforms.linux.sha256).toBe(sha256('linux-bytes'))
  })

  it('generates update.json through the release CLI script', () => {
    const dir = scratch()
    writeAsset(dir, 'SystemCleaner-1.5.1.dmg', 'dmg-payload')
    writeAsset(dir, 'SystemCleaner-1.5.1-windows-x64.zip', 'win-payload')
    const out = path.join(dir, 'update.json')

    const result = spawnSync(process.execPath, [
      path.resolve('scripts/generate-update-manifest.ts'),
      '--dir',
      dir,
      '--tag',
      'v1.5.1',
      '--out',
      out,
    ], { encoding: 'utf8' })

    expect(result.status).toBe(0)
    const parsed = JSON.parse(fs.readFileSync(out, 'utf8'))
    expect(parsed.version).toBe('1.5.1')
    expect(parsed.platforms.darwin.sha256).toBe(sha256('dmg-payload'))
    expect(parsed.platforms.win32.sha256).toBe(sha256('win-payload'))
    expect(parsed.platforms['win32-x64'].sha256).toBe(sha256('win-payload'))
  })
})

describe('resolvePlatformUpdate and normalizeUpdateManifest', () => {
  it('prefers architecture-specific entries over generic platform keys', () => {
    const manifest = {
      version: '1.5.0',
      releaseDate: '2026-12-25T00:00:00.000Z',
      platforms: {
        darwin: { url: 'https://example.com/mac.dmg', size: 10, sha256: 'aaa' },
        win32: { url: 'https://example.com/win-x64.zip', size: 20, sha256: 'bbb' },
        'win32-x64': { url: 'https://example.com/win-x64.zip', size: 20, sha256: 'bbb' },
        'win32-arm64': { url: 'https://example.com/win-arm64.zip', size: 22, sha256: 'ccc' },
      },
    }

    expect(resolvePlatformUpdate(manifest, 'win32', 'arm64')?.sha256).toBe('ccc')
    expect(resolvePlatformUpdate(manifest, 'win32', 'x64')?.sha256).toBe('bbb')
    expect(resolvePlatformUpdate(manifest, 'darwin', 'arm64')?.sha256).toBe('aaa')
    expect(resolvePlatformUpdate(manifest, 'linux', 'x64')).toBeNull()

    const normalized = normalizeUpdateManifest(manifest, 'win32', 'arm64')
    expect(normalized.platforms.win32.sha256).toBe('ccc')
  })

  it('falls back to legacy windows/macos aliases when canonical keys are absent', () => {
    const manifest = {
      version: '1.5.0',
      releaseDate: '2026-12-25T00:00:00.000Z',
      platforms: {
        windows: { url: 'https://example.com/legacy-win.zip', size: 12, sha256: 'ddd' },
      },
    }

    expect(resolvePlatformUpdate(manifest, 'win32', 'x64')?.sha256).toBe('ddd')
    expect(normalizeUpdateManifest(manifest, 'win32', 'x64').platforms.win32.sha256).toBe('ddd')
  })
})
