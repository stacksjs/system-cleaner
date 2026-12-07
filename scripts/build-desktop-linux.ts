#!/usr/bin/env bun
/* eslint-disable ts/no-top-level-await, no-console */
/**
 * Assemble the Linux x64 desktop bundle.
 *
 * Layout (pinned by `app/Desktop/bundle.ts`):
 *
 *     SystemCleaner/
 *       SystemCleaner                slim Home + zig-js launcher (~5 MB)
 *       craft-runtime                the Craft WebKitGTK webview host
 *       SystemCleaner.desktop        FreeDesktop launcher entry
 *       icon.png                     application icon
 *       resources/launcher.bundle.js minified launcher + agent bundle
 *       resources/web/               prerendered UI
 *       resources/migrations/        SQLite schema migrations
 *
 * Packaged as `storage/framework/desktop-linux/SystemCleaner-<version>-linux-x64.tar.gz`.
 */

import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'
import { stageDesktopWeb } from './desktop-resources'
import { bundleForHomeApp } from './home-app-bundle'

const ROOT = process.cwd()
const APP_NAME = process.env.DESKTOP_APP_NAME || 'SystemCleaner'
const APP_VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version as string

const OUT_DIR = path.join(ROOT, 'storage/framework/desktop-linux')
const STAGE = path.join(OUT_DIR, APP_NAME)

function run(command: string, args: string[], options: { cwd?: string, env?: Record<string, string> } = {}): void {
  const proc = spawnSync(command, args, {
    cwd: options.cwd ?? ROOT,
    stdio: 'inherit',
    env: { ...process.env, ...options.env },
  })
  if (proc.status !== 0)
    throw new Error(`${command} ${args.join(' ')} ${proc.status === null ? 'could not be spawned' : `exited ${proc.status}`}`)
}

function craftVersion(): string {
  const depsFile = path.join(ROOT, 'deps.yaml')
  const declared = fs.readFileSync(depsFile, 'utf8').match(/craft-native\.org:\s*[\^~]?([\d.]+)/)
  if (!declared)
    throw new Error(`no craft-native.org dependency in ${depsFile}`)
  return `v${declared[1]}`
}

function findCraftBinary(dir: string): string | null {
  const entries = fs.readdirSync(dir, { withFileTypes: true })
  for (const name of ['craft', 'craft-runtime', 'craft-linux-x64']) {
    const candidate = path.join(dir, name)
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile())
      return candidate
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      const nested = findCraftBinary(full)
      if (nested) return nested
    }
  }
  return null
}

// ── 1. Shared build output ──────────────────────────────────────
const PREPARE = !process.argv.includes('--skip-prepare')

console.log(`[linux] building ${APP_NAME} ${APP_VERSION}`)

if (PREPARE) {
  run('bun', [path.join(ROOT, 'scripts/build-client-scripts.ts')])
  run('./buddy', ['build:views'])
  run('./buddy', ['migrate:regenerate', '--force'])
}
else {
  console.log('[linux] --skip-prepare: using the shared build output already on disk')
}

const web = path.join(ROOT, 'dist')
if (!fs.existsSync(path.join(web, 'app/large-files.html')))
  throw new Error(`no rendered app pages in ${web} - run \`./buddy build:views\` first, or drop --skip-prepare`)

const migrations = path.join(ROOT, 'database/migrations')
if (!fs.existsSync(migrations) || fs.readdirSync(migrations).length === 0)
  throw new Error(`no migrations in ${migrations} - run \`./buddy migrate:regenerate --force\` first, or drop --skip-prepare`)

// ── 2. Stage resources ──────────────────────────────────────────
fs.rmSync(STAGE, { recursive: true, force: true })
fs.mkdirSync(STAGE, { recursive: true })

const resources = path.join(STAGE, 'resources')
await stageDesktopWeb(web, path.join(resources, 'web'))
fs.cpSync(migrations, path.join(resources, 'migrations'), { recursive: true })

// ── 3. Launcher (slim home-app or Bun fallback) ─────────────────
const homeAppRuntime = process.env.DESKTOP_RUNTIME === 'bun'
  ? null
  : [process.env.HOME_APP_RUNTIME_LINUX_X64, process.env.HOME_APP_RUNTIME, process.env.ZIG_JS_RUNTIME]
      .find((candidate): candidate is string => Boolean(candidate && candidate.trim() && fs.existsSync(candidate)))
    ?? null

const launcherOut = path.join(STAGE, APP_NAME)
if (homeAppRuntime) {
  console.log(`[linux] bundling launcher with slim Home runtime (${path.basename(homeAppRuntime)})`)
  const bundleSource = await bundleForHomeApp(path.join(ROOT, 'app/Desktop/launcher.ts'), launcherOut)
  fs.writeFileSync(path.join(resources, 'launcher.bundle.js'), bundleSource)
  fs.copyFileSync(homeAppRuntime, launcherOut)
  fs.chmodSync(launcherOut, 0o755)
  const runtimeSize = fs.statSync(launcherOut).size
  console.log(`[linux] staged ${APP_NAME} (${(runtimeSize / 1e6).toFixed(2)} MB) + launcher.bundle.js (${(Buffer.byteLength(bundleSource) / 1024).toFixed(1)} KB)`)
}
else {
  console.log('[linux] compiling the launcher (Bun fallback)')
  run('bun', [
    'build',
    path.join(ROOT, 'app/Desktop/launcher.ts'),
    '--compile',
    '--target=bun-linux-x64',
    '--outfile',
    launcherOut,
  ])
  fs.chmodSync(launcherOut, 0o755)
}

// ── 4. Craft runtime ────────────────────────────────────────────
const version = craftVersion()
const url = `https://github.com/craft-native/craft/releases/download/${version}/craft-linux-x64.zip`

console.log(`[linux] fetching the Craft runtime ${version}`)
const download = path.join(os.tmpdir(), `craft-linux-${version}.zip`)
if (!fs.existsSync(download)) {
  const response = await fetch(url)
  if (!response.ok)
    throw new Error(`could not download ${url}: HTTP ${response.status}`)
  fs.writeFileSync(download, Buffer.from(await response.arrayBuffer()))
}

const extracted = path.join(os.tmpdir(), `craft-linux-${version}-extracted`)
fs.rmSync(extracted, { recursive: true, force: true })
fs.mkdirSync(extracted, { recursive: true })
run('unzip', ['-o', '-q', download, '-d', extracted])

const craftSrc = findCraftBinary(extracted)
if (!craftSrc)
  throw new Error(`the Craft ${version} Linux archive did not contain a craft binary`)

const craftDst = path.join(STAGE, 'craft-runtime')
fs.copyFileSync(craftSrc, craftDst)
fs.chmodSync(craftDst, 0o755)

// ── 5. FreeDesktop .desktop entry + icon ────────────────────────
const iconSrc = path.join(ROOT, 'public/favicon-192x192.png')
if (fs.existsSync(iconSrc))
  fs.copyFileSync(iconSrc, path.join(STAGE, 'icon.png'))

fs.writeFileSync(
  path.join(STAGE, `${APP_NAME}.desktop`),
  [
    '[Desktop Entry]',
    'Type=Application',
    `Name=${APP_NAME}`,
    'Comment=Reclaim disk space and keep your machine tidy',
    `Exec=${APP_NAME}`,
    'Icon=icon.png',
    'Terminal=false',
    'Categories=Utility;System;',
    '',
  ].join('\n'),
)

// ── 6. Validate layout & package tar.gz ─────────────────────────
const { bundleLayout } = await import('../app/Desktop/bundle')
const SYNTHETIC_ROOT = '/stage'
const layout = bundleLayout(`${SYNTHETIC_ROOT}/${APP_NAME}`, 'linux')

function staged(posixPath: string): string {
  const relative = posixPath.slice(SYNTHETIC_ROOT.length + 1).split('/')
  return path.join(STAGE, ...relative)
}

for (const [label, target] of [
  ['launcher', launcherOut],
  ['Craft runtime', staged(layout.craftBinary)],
  ['web payload', staged(layout.webRoot)],
  ['migrations', staged(layout.migrationsDir)],
] as const) {
  if (!fs.existsSync(target))
    throw new Error(`${label} missing from the staged bundle: ${target}`)
}

const archive = path.join(OUT_DIR, `${APP_NAME}-${APP_VERSION}-linux-x64.tar.gz`)
fs.rmSync(archive, { force: true })
console.log('[linux] packaging')
run('tar', ['-czf', path.resolve(archive), '-C', path.dirname(STAGE), path.basename(STAGE)])

const { size } = fs.statSync(archive)
console.log(`[linux] ${path.relative(ROOT, archive)} (${(size / 1e6).toFixed(1)} MB)`)
