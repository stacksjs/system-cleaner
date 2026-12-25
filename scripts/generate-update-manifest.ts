#!/usr/bin/env bun
/* eslint-disable ts/no-top-level-await, no-console */
/**
 * Assemble a multi-platform `update.json` manifest from the staged desktop
 * release artifacts (macOS DMG, Windows zip, Linux tarball).
 *
 * Run in `.github/workflows/release.yml` once all platform builders finish so
 * `update.json` describes every artifact actually attached to the release with
 * SHA-256 digests matching `checksums.txt`.
 *
 * Usage:
 *   bun scripts/generate-update-manifest.ts --dir release-assets --tag v1.4.4 --out release-assets/update.json
 */

import * as fs from 'node:fs'
import * as path from 'node:path'
import process from 'node:process'
import { buildReleaseUpdateManifest, DEFAULT_UPDATE_REPOSITORY } from '../app/Support/Update/manifest'

function readFlag(args: string[], name: string): string | undefined {
  const index = args.indexOf(name)
  if (index === -1 || index + 1 >= args.length)
    return undefined
  return args[index + 1]
}

const args = process.argv.slice(2)
const assetsDir = path.resolve(readFlag(args, '--dir') ?? 'release-assets')
const outFile = path.resolve(readFlag(args, '--out') ?? path.join(assetsDir, 'update.json'))
const repository = readFlag(args, '--repo') ?? process.env.GITHUB_REPOSITORY ?? DEFAULT_UPDATE_REPOSITORY
const rawTag = readFlag(args, '--tag') ?? process.env.RELEASE_TAG ?? process.env.GITHUB_REF_NAME
const pkgVersion = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8')).version as string
const version = (readFlag(args, '--version') ?? (rawTag ? rawTag.replace(/^v/, '') : pkgVersion)).replace(/^v/, '')
const tag = rawTag || `v${version}`
const releaseNotes = readFlag(args, '--notes')

const manifest = buildReleaseUpdateManifest({
  repository,
  version,
  tag,
  releaseNotes,
  assetsDir,
})

const keys = Object.keys(manifest.platforms)
if (keys.length === 0) {
  console.error(`[update-manifest] No desktop artifacts found in ${assetsDir} for version ${version}.`)
  process.exit(1)
}

fs.mkdirSync(path.dirname(outFile), { recursive: true })
fs.writeFileSync(outFile, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')

console.log(`[update-manifest] Wrote ${outFile} for ${tag} (${keys.length} platform entries):`)
for (const key of keys) {
  const entry = manifest.platforms[key]
  console.log(`  - ${key}: ${path.basename(entry.url)} (${entry.size} bytes, sha256=${entry.sha256.slice(0, 12)}...)`)
}
