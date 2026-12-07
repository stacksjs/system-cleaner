#!/usr/bin/env bun
/* eslint-disable ts/no-top-level-await */
// Compiles the `system-cleaner` CLI into standalone binaries and zips each one
// for the GitHub release across macOS arm64, Linux x64, and Windows x64.
//
// When a `home-app` runtime binary is available (`HOME_APP_RUNTIME` /
// `HOME_APP_RUNTIME_<TARGET>`), each CLI is built as a tiny ~5 MB standalone
// Home + zig-js executable (~2.5 MB zipped) instead of a ~60-100 MB Bun binary.

import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import process from 'node:process'
import { bundleForHomeApp, writeStandaloneHomeApp } from './home-app-bundle'

function hostMatchesTarget(target: string): boolean {
  if (target.includes('darwin')) return process.platform === 'darwin'
  if (target.includes('linux')) return process.platform === 'linux'
  if (target.includes('windows')) return process.platform === 'win32'
  return false
}

function resolveHomeAppRuntime(target: string): string | null {
  if (process.env.CLI_RUNTIME === 'bun')
    return null

  const targetEnvKey = target.includes('darwin')
    ? 'HOME_APP_RUNTIME_DARWIN_ARM64'
    : target.includes('linux')
      ? 'HOME_APP_RUNTIME_LINUX_X64'
      : target.includes('windows')
        ? 'HOME_APP_RUNTIME_WINDOWS_X64'
        : ''

  const candidates = [
    targetEnvKey ? process.env[targetEnvKey] : undefined,
    ...(hostMatchesTarget(target)
      ? [
          process.env.HOME_APP_RUNTIME,
          process.env.ZIG_JS_RUNTIME,
          Bun.which('home-app'),
          process.env.HOME ? path.join(process.env.HOME, 'Code/Home/lang/zig-out/bin/home-app') : undefined,
        ]
      : []),
  ].filter((c): c is string => Boolean(c && c.trim()))

  for (const candidate of candidates) {
    if (fs.existsSync(candidate))
      return candidate
  }
  return null
}

const RELEASE_TARGETS = [
  { target: 'bun-darwin-arm64', name: 'system-cleaner-darwin-arm64' },
  { target: 'bun-linux-x64', name: 'system-cleaner-linux-x64' },
  { target: 'bun-windows-x64', name: 'system-cleaner-windows-x64' },
] as const

const PREVIEW_TARGETS = [] as const

const all: readonly { target: string, name: string }[]
  = process.argv.includes('--preview') ? [...RELEASE_TARGETS, ...PREVIEW_TARGETS] : RELEASE_TARGETS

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
  if (result.status !== 0)
    throw new Error(`${cmd} ${args.join(' ')} exited with ${result.status ?? `${result.error?.message ?? 'spawn failed'}`}`)
}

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
  const binary = path.join(OUT_DIR, target.includes('windows') ? `${name}.exe` : name)
  const archive = `${path.join(OUT_DIR, name)}.zip`

  console.warn(`[binaries] building ${name}`)
  const homeAppRuntime = resolveHomeAppRuntime(target)
  if (homeAppRuntime) {
    const bundleSource = await bundleForHomeApp(ENTRY, binary)
    writeStandaloneHomeApp(homeAppRuntime, bundleSource, binary)
    console.warn(`[binaries] compiled with ${path.basename(homeAppRuntime)} (${(Buffer.byteLength(bundleSource) / 1024).toFixed(1)} KB JS bundle)`)
  }
  else {
    run('bun', ['build', ENTRY, '--compile', `--target=${target}`, '--outfile', binary])
  }

  fs.rmSync(archive, { force: true })
  archiveFlat(binary, archive)
  if (!process.argv.includes('--keep'))
    fs.rmSync(binary, { force: true })

  const { size } = fs.statSync(archive)
  console.warn(`[binaries] ${path.basename(archive)} (${(size / 1e6).toFixed(1)} MB)`)
  built++
}

console.warn(`[binaries] ${built} archive(s) written to packages/cli/bin`)
