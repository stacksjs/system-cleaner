/**
 * Multi-platform update manifest assembly and lookup (`update.json`).
 *
 * GitHub Releases publishes desktop bundles built on separate runners (macOS
 * DMG, Windows zip, Linux tarball). Assembling `update.json` once from the
 * staged release assets ensures every built platform appears in the manifest
 * with SHA-256 hashes matching `checksums.txt`, while never claiming an asset
 * that was not produced.
 *
 * See stacksjs/system-cleaner#31.
 */

import type { PlatformUpdate, UpdateManifest } from '@stacksjs/desktop'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { generateUpdateManifest, githubReleaseAssetUrl } from '@stacksjs/desktop'

export const DEFAULT_UPDATE_REPOSITORY = 'stacksjs/system-cleaner'

export interface ReleaseManifestOptions {
  /** GitHub `owner/repo` string. */
  repository?: string
  /** Semver version without leading `v`, e.g. `1.4.4`. */
  version: string
  /** Release tag, e.g. `v1.4.4`. Defaults to `v${version}`. */
  tag?: string
  /** Optional release notes string included in the manifest. */
  releaseNotes?: string
  /** Explicit map of platform keys (`darwin`, `win32`, `win32-x64`, ...) to artifact paths. */
  artifacts?: Partial<Record<string, string>>
  /** Directory containing staged release artifacts to auto-discover. */
  assetsDir?: string
}

const PLATFORM_ALIASES: Record<string, readonly string[]> = {
  darwin: ['macos'],
  win32: ['windows'],
  linux: [],
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function isRegularFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile()
  }
  catch {
    return false
  }
}

/**
 * Discover desktop installer/archive artifacts inside `assetsDir` for a given
 * release `version`.
 *
 * Emits canonical Craft platform keys (`darwin`, `win32`, `linux`) plus
 * architecture-qualified keys (`win32-x64`, `win32-arm64`, `darwin-arm64`,
 * `linux-x64`, `linux-arm64`) for every artifact that actually exists on disk.
 * Never fabricates entries for missing builds.
 */
export function discoverReleaseDesktopArtifacts(
  assetsDir: string,
  version: string,
  appName = 'SystemCleaner',
): Record<string, string> {
  if (!fs.existsSync(assetsDir))
    return {}

  const entries = fs.readdirSync(assetsDir).sort()
  const prefix = escapeRegExp(`${appName}-${version}`)
  const artifacts: Record<string, string> = {}

  const pick = (pattern: RegExp): string | null => {
    const match = entries.find(name => pattern.test(name) && isRegularFile(path.join(assetsDir, name)))
    return match ? path.join(assetsDir, match) : null
  }

  // macOS desktop installers
  const darwinGeneric = pick(new RegExp(`^${prefix}\\.(dmg|pkg)$`, 'i'))
  const darwinArm64 = pick(new RegExp(`^${prefix}-darwin-arm64\\.(dmg|pkg)$`, 'i'))
  const darwinX64 = pick(new RegExp(`^${prefix}-darwin-x64\\.(dmg|pkg)$`, 'i'))
  if (darwinGeneric)
    artifacts.darwin = darwinGeneric
  if (darwinArm64) {
    artifacts['darwin-arm64'] = darwinArm64
    if (!artifacts.darwin)
      artifacts.darwin = darwinArm64
  }
  if (darwinX64) {
    artifacts['darwin-x64'] = darwinX64
    if (!artifacts.darwin)
      artifacts.darwin = darwinX64
  }

  // Windows desktop archives/installers (prefer zip, then msi/exe)
  const winX64 = pick(new RegExp(`^${prefix}-windows-x64\\.zip$`, 'i'))
    ?? pick(new RegExp(`^${prefix}-windows-x64\\.(msi|exe)$`, 'i'))
  const winArm64 = pick(new RegExp(`^${prefix}-windows-arm64\\.zip$`, 'i'))
    ?? pick(new RegExp(`^${prefix}-windows-arm64\\.(msi|exe)$`, 'i'))
  if (winX64) {
    artifacts.win32 = winX64
    artifacts['win32-x64'] = winX64
  }
  if (winArm64) {
    artifacts['win32-arm64'] = winArm64
    if (!artifacts.win32)
      artifacts.win32 = winArm64
  }

  // Linux desktop archives/packages
  const linuxX64 = pick(new RegExp(`^${prefix}-linux-x64\\.tar\\.gz$`, 'i'))
    ?? pick(new RegExp(`^${prefix}-linux-x64\\.AppImage$`, 'i'))
  const linuxArm64 = pick(new RegExp(`^${prefix}-linux-arm64\\.tar\\.gz$`, 'i'))
    ?? pick(new RegExp(`^${prefix}-linux-arm64\\.AppImage$`, 'i'))
  if (linuxX64) {
    artifacts.linux = linuxX64
    artifacts['linux-x64'] = linuxX64
  }
  if (linuxArm64) {
    artifacts['linux-arm64'] = linuxArm64
    if (!artifacts.linux)
      artifacts.linux = linuxArm64
  }

  return artifacts
}

/**
 * Build a multi-platform `update.json` manifest whose download URLs point at
 * the release tag and whose sizes and SHA-256 digests are computed from the
 * actual artifact bytes on disk.
 */
export function buildReleaseUpdateManifest(options: ReleaseManifestOptions): UpdateManifest {
  const repository = options.repository ?? DEFAULT_UPDATE_REPOSITORY
  const version = options.version.replace(/^v/, '')
  const tag = options.tag ?? `v${version}`

  const discovered = options.assetsDir
    ? discoverReleaseDesktopArtifacts(options.assetsDir, version)
    : {}
  const merged: Record<string, string> = { ...discovered }

  if (options.artifacts) {
    for (const [key, value] of Object.entries(options.artifacts)) {
      if (value)
        merged[key] = value
    }
  }

  const platforms: Record<string, { path: string, url: string }> = {}
  for (const key of Object.keys(merged).sort()) {
    const filePath = merged[key]
    if (!filePath || !isRegularFile(filePath))
      continue
    const fileName = path.basename(filePath)
    platforms[key] = {
      path: filePath,
      url: githubReleaseAssetUrl(repository, tag, fileName),
    }
  }

  return generateUpdateManifest({
    version,
    releaseNotes: options.releaseNotes,
    platforms,
  })
}

/**
 * Pick the manifest entry for the running OS and CPU architecture.
 *
 * Precedence:
 *  1. Exact `${platform}-${arch}` match (e.g. `win32-arm64`, `win32-x64`, `darwin-arm64`)
 *  2. Canonical Craft platform key (`win32`, `darwin`, `linux`)
 *  3. Legacy platform aliases (`windows`, `macos`)
 */
export function resolvePlatformUpdate(
  manifest: UpdateManifest | null | undefined,
  platform: string = process.platform,
  arch: string = process.arch,
): PlatformUpdate | null {
  const platforms = manifest?.platforms
  if (!platforms || typeof platforms !== 'object')
    return null

  const candidates = [
    arch ? `${platform}-${arch}` : '',
    platform,
    ...(PLATFORM_ALIASES[platform] ?? []),
  ].filter(Boolean)

  for (const key of candidates) {
    const entry = platforms[key]
    if (entry && typeof entry.url === 'string' && typeof entry.sha256 === 'string')
      return entry
  }

  return null
}

/**
 * Normalize a fetched `update.json` payload for Craft's `AutoUpdater`, which
 * indexes `manifest.platforms[this.getPlatform()]` (`darwin`, `win32`, `linux`).
 *
 * Mapping the best `(platform, arch)` entry onto `platforms[platform]` lets
 * `win32-arm64` / `win32-x64` or legacy `windows` entries work seamlessly
 * through Craft without changing the upstream updater.
 */
export function normalizeUpdateManifest(
  input: unknown,
  platform: string = process.platform,
  arch: string = process.arch,
): UpdateManifest {
  if (!input || typeof input !== 'object')
    throw new Error('Invalid update manifest: expected a JSON object.')

  const manifest = input as UpdateManifest
  const resolved = resolvePlatformUpdate(manifest, platform, arch)
  if (!resolved)
    return manifest

  return {
    ...manifest,
    platforms: {
      ...manifest.platforms,
      [platform]: resolved,
    },
  }
}
