#!/usr/bin/env bun
/* eslint-disable ts/no-top-level-await */
// Visual smoke test — captures screenshots of every page and reports any
// pageerror or console.error events. Use as a quick regression check before
// shipping changes to the chrome / panels.
//
// Requires `puppeteer` installed locally (npm/bun) — falls back to a clear
// error if it isn't.

import * as fs from 'node:fs'

const BASE = process.env.BASE_URL ?? 'http://localhost:3456'
const COLOR_SCHEME = process.env.COLOR_SCHEME === 'dark' ? 'dark' : 'light'
const PAGE_FILTER = new Set((process.env.PAGE_FILTER ?? '').split(',').map(value => value.trim()).filter(Boolean))
const FULL_PAGE = process.env.FULL_PAGE === '1'
// SET picks a named shot list. `showcase` regenerates the marketing site's
// section photos and `app-store` the Mac App Store set, each at the size and
// 2x scale those pages were first shot at:
//   SET=showcase bun scripts/shoot.ts
//   SET=app-store bun scripts/shoot.ts
const SETS: Record<string, { out: string, width: number, height: number, scale: number, pages: { path: string, name: string }[] }> = {
  'showcase': {
    out: './public/images/showcase',
    width: 1400,
    height: 900,
    scale: 2,
    pages: [
      { path: '/app', name: 'overview' },
      { path: '/app/clean', name: 'cleanup' },
      { path: '/app/storage', name: 'storage' },
      { path: '/app/performance', name: 'performance' },
      { path: '/app/apps', name: 'apps' },
      { path: '/app/protection', name: 'protection' },
    ],
  },
  'app-store': {
    out: './resources/app-store/screenshots',
    width: 1440,
    height: 900,
    scale: 2,
    pages: [
      { path: '/app', name: '1-overview' },
      { path: '/app/storage', name: '2-storage' },
      { path: '/app/disk', name: '3-disk' },
      { path: '/app/cleanup', name: '4-cleanup' },
      { path: '/app/applications', name: '5-applications' },
    ],
  },
}
const SET = process.env.SET ? SETS[process.env.SET] : undefined
if (process.env.SET && !SET) {
  console.error(`[shoot] unknown SET "${process.env.SET}". Known: ${Object.keys(SETS).join(', ')}`)
  process.exit(1)
}
const OUT = process.env.OUT_DIR ?? SET?.out ?? './.screenshots'
const VIEWPORT_WIDTH = Number(process.env.VIEWPORT_WIDTH ?? SET?.width ?? 1400)
const VIEWPORT_HEIGHT = Number(process.env.VIEWPORT_HEIGHT ?? SET?.height ?? 900)
const DEVICE_SCALE = Number(process.env.DEVICE_SCALE ?? SET?.scale ?? 1)
// Sets ship as JPEG, which is what the pages and App Store Connect take.
const FORMAT: 'png' | 'jpeg' = SET ? 'jpeg' : 'png'
const PAGES = SET ? SET.pages : [
  { path: '/', name: 'home' },
  { path: '/features', name: 'features' },
  { path: '/features/quick-clean', name: 'feature-detail' },
  { path: '/use-cases', name: 'use-cases' },
  { path: '/use-cases/developers', name: 'use-case-detail' },
  { path: '/privacy', name: 'privacy' },
  { path: '/app', name: 'dashboard' },
  { path: '/app/disk', name: 'disk' },
  { path: '/app/cleanup', name: 'cleanup' },
  { path: '/app/applications', name: 'applications' },
  { path: '/app/processes', name: 'processes' },
  { path: '/app/startup', name: 'startup' },
  { path: '/app/extensions', name: 'extensions' },
  { path: '/app/updates', name: 'updates' },
]
const SELECTED = PAGES.filter(page => PAGE_FILTER.size === 0 || PAGE_FILTER.has(page.name))

let puppeteer: any
try {
  puppeteer = (await import('puppeteer')).default
}
catch {
  console.error('[shoot] puppeteer not installed. Run: bun add -d puppeteer')
  process.exit(1)
}

fs.mkdirSync(OUT, { recursive: true })

const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] })

let totalErrors = 0

for (const { path, name } of SELECTED) {
  // Isolate every route so long-lived timers or sockets from one app panel
  // cannot hold the following navigation open.
  const page = await browser.newPage()
  await page.setViewport({ width: VIEWPORT_WIDTH, height: VIEWPORT_HEIGHT, deviceScaleFactor: DEVICE_SCALE })
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: COLOR_SCHEME }])
  await page.setCacheEnabled(false)
  if (SET) {
    // Marketing and store shots must not carry the shooter's account: leave
    // the toolbar's profile chip on its "This Mac" placeholder.
    await page.setRequestInterception(true)
    page.on('request', (request: any) => {
      if (request.url().endsWith('/api/user-profile'))
        request.respond({ status: 200, contentType: 'application/json', body: '{"success":false}' })
      else
        request.continue()
    })
  }
  const errors: string[] = []
  const onError = (e: Error) => errors.push(`pageerror: ${e.message}`)
  const onConsole = (m: { type: () => string, text: () => string }) => {
    if (m.type() === 'error') errors.push(`console.error: ${m.text().slice(0, 240)}`)
  }
  page.on('pageerror', onError)
  page.on('console', onConsole)

  const url = BASE + path
  const t0 = Date.now()
  try {
    // Long-lived app requests (process streams, update scans) are expected and
    // must not turn visual QA into a network-idle timeout.
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15_000 })
    await page.addStyleTag({ content: 'html{scroll-behavior:auto!important}*,*::before,*::after{animation:none!important;transition:none!important}' })
  }
  catch (e: any) {
    console.log(`[${path.padEnd(12)}] NAV ERROR: ${e.message}`)
    page.off('pageerror', onError)
    page.off('console', onConsole)
    await page.close()
    continue
  }
  // A set waits longer so every card has its numbers, not a placeholder.
  await Bun.sleep(Number(process.env.SETTLE_MS ?? (SET ? 6000 : 1500)))

  if (FULL_PAGE) {
    await page.evaluate(async () => {
      const step = Math.max(480, Math.floor(window.innerHeight * 0.8))
      for (let y = 0; y < document.documentElement.scrollHeight; y += step) {
        window.scrollTo(0, y)
        await new Promise(resolve => setTimeout(resolve, 90))
      }
      for (const image of document.images) {
        image.scrollIntoView({ block: 'center' })
        await new Promise(resolve => setTimeout(resolve, 180))
      }
      window.scrollTo(0, 0)
    })
    await page.evaluate(async () => {
      const decoded = Promise.all([...document.images].map((image) => {
        if (image.complete) return Promise.resolve()
        return new Promise<void>((resolve) => {
          image.addEventListener('load', () => resolve(), { once: true })
          image.addEventListener('error', () => resolve(), { once: true })
        })
      }))
      await Promise.race([decoded, new Promise(resolve => setTimeout(resolve, 2000))])
    })
    await Bun.sleep(350)
  }

  const file = `${OUT}/${name}.${FORMAT === 'jpeg' ? 'jpg' : 'png'}`
  await page.screenshot({ path: file, fullPage: FULL_PAGE, type: FORMAT, ...(FORMAT === 'jpeg' ? { quality: 88 } : {}) })

  const meta = await page.evaluate(() => ({
    scopes: document.querySelectorAll('[data-stx-scope]').length,
    cloaked: document.querySelectorAll('[x-cloak]').length,
    sample: document.body?.innerText?.slice(0, 80) ?? '',
  }))

  const elapsed = Date.now() - t0
  const status = errors.length === 0 ? 'OK' : 'ERR'
  console.log(`[${path.padEnd(12)}] ${status}  ${elapsed}ms  scopes=${meta.scopes} cloaked=${meta.cloaked}  → ${file}`)
  if (errors.length) {
    totalErrors += errors.length
    for (const e of errors) console.log(`  · ${e}`)
  }
  page.off('pageerror', onError)
  page.off('console', onConsole)
  await page.close()
}

await browser.close()
process.exit(totalErrors === 0 ? 0 : 1)
