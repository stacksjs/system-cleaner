#!/usr/bin/env bun
/* eslint-disable no-console, ts/no-top-level-await */
/**
 * Render the app icon and everything derived from it.
 *
 *     bun scripts/render-app-icon.ts
 *
 * 1. `resources/assets/images/app-icon.svg` (the editable source) becomes
 *    `public/images/app-icon.png`, 1024x1024 with transparent corners.
 *    Headless Chrome does the rasterising: `qlmanage` paints a white
 *    background behind the rounded square, which a Dock icon cannot have.
 * 2. `buddy generate:app-icons` derives the macOS iconset, the favicons and
 *    the web manifest from that PNG, as config/images.ts declares.
 * 3. `iconutil` packs the iconset into `AppIcon.icns`, which the Mac App
 *    Store build reads (config/desktop.ts).
 *
 * Set PUPPETEER_EXECUTABLE_PATH when Puppeteer's own Chrome is not installed.
 */

import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'

if (process.platform !== 'darwin') {
  console.error('[app-icon] needs sips and iconutil, so only macOS can run it')
  process.exit(1)
}

const root = path.join(import.meta.dir, '..')
const SVG = path.join(root, 'resources/assets/images/app-icon.svg')
const PNG = path.join(root, 'public/images/app-icon.png')
const ICONSET = path.join(root, 'resources/assets/images/AppIcon.appiconset')
const ICNS = path.join(root, 'resources/assets/images/AppIcon.icns')

function run(command: string, args: string[], options: { cwd?: string } = {}): void {
  const done = spawnSync(command, args, { cwd: options.cwd ?? root, stdio: ['ignore', 'pipe', 'pipe'] })
  if (done.status !== 0)
    throw new Error(`${command} ${args.join(' ')} failed: ${`${done.stdout}${done.stderr}`.trim()}`)
}

const puppeteer = (await import('puppeteer')).default
const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] })
try {
  const page = await browser.newPage()
  await page.setViewport({ width: 1024, height: 1024, deviceScaleFactor: 1 })
  const svg = fs.readFileSync(SVG, 'utf8')
  await page.setContent(`<!doctype html><html><body style="margin:0;background:transparent">${svg}</body></html>`)
  await page.screenshot({ path: PNG, omitBackground: true, clip: { x: 0, y: 0, width: 1024, height: 1024 } })
}
finally {
  await browser.close()
}
console.log(`[app-icon] rendered ${path.relative(root, PNG)}`)

run('./buddy', ['generate:app-icons'])
console.log('[app-icon] generated the iconset, favicons and manifest')

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'app-icon-'))
try {
  const iconset = path.join(work, 'AppIcon.iconset')
  fs.mkdirSync(iconset)
  for (const size of [16, 32, 128, 256, 512]) {
    fs.copyFileSync(path.join(ICONSET, `AppIcon-${size}.png`), path.join(iconset, `icon_${size}x${size}.png`))
    fs.copyFileSync(path.join(ICONSET, `AppIcon-${size}@2x.png`), path.join(iconset, `icon_${size}x${size}@2x.png`))
  }
  run('iconutil', ['-c', 'icns', iconset, '-o', ICNS])
}
finally {
  fs.rmSync(work, { recursive: true, force: true })
}
console.log(`[app-icon] packed ${path.relative(root, ICNS)}`)
