import { describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { splashArgs } from '../app/Desktop/bundle'
import { startAgentServer } from '../app/Desktop/server'
import { renderSplashHtml } from '../app/Desktop/splash'
import { createStartupWarmup } from '../app/Support/Runtime/startup-warmup'
import { ScanJobs } from '../app/Workers/scan-jobs'

describe('desktop splash screen', () => {
  const all = () => true
  const none = () => false

  it('builds a native frameless macOS splash command with vibrancy and hidden dock icon', () => {
    const args = splashArgs('darwin', {
      htmlFile: '/tmp/splash.html',
      html: '<html></html>',
      title: 'SystemCleaner',
      width: 420,
      height: 284,
      cornerRadius: 20,
    }, all)

    expect(args).not.toBeNull()
    expect(args).toContain('--html-file')
    expect(args).toContain('/tmp/splash.html')
    expect(args).toContain('--frameless')
    expect(args).toContain('--no-resize')
    expect(args).toContain('--always-on-top')
    expect(args).toContain('--no-devtools')
    expect(args).toContain('--hide-dock-icon')
    expect(args).toContain('--corner-radius')
    expect(args).toContain('20')
    expect(args).toContain('--web-window-material')
  })

  it('keeps macOS-only splash flags off Windows and Linux', () => {
    for (const platform of ['win32', 'linux'] as const) {
      const args = splashArgs(platform, {
        htmlFile: platform === 'win32' ? 'C:\\temp\\splash.html' : '/tmp/splash.html',
        title: 'SystemCleaner',
      }, all)

      expect(args, platform).not.toBeNull()
      expect(args, platform).toContain('--frameless')
      expect(args, platform).toContain('--no-resize')
      expect(args, platform).toContain('--always-on-top')
      expect(args, platform).not.toContain('--hide-dock-icon')
      expect(args, platform).not.toContain('--corner-radius')
      expect(args, platform).not.toContain('--web-window-material')
    }
  })

  it('falls back to inline --html when --html-file is absent and returns null without --frameless', () => {
    const inlineArgs = splashArgs('darwin', {
      htmlFile: '/tmp/splash.html',
      html: '<!doctype html><body>Splash</body>',
      title: 'SystemCleaner',
    }, flag => flag !== '--html-file')

    expect(inlineArgs).not.toBeNull()
    expect(inlineArgs).toContain('--html')
    expect(inlineArgs).not.toContain('--html-file')

    expect(splashArgs('darwin', {
      htmlFile: '/tmp/splash.html',
      html: '<html></html>',
      title: 'SystemCleaner',
    }, none)).toBeNull()
  })

  it('renders a self-contained light/dark splash document with zero external assets', () => {
    const macHtml = renderSplashHtml({
      appName: 'SystemCleaner',
      version: '1.3.0',
      platform: 'darwin',
      vibrant: true,
    })

    expect(macHtml).toContain('SystemCleaner')
    expect(macHtml).toContain('Version 1.3.0')
    expect(macHtml).toContain('macOS Maintenance & Disk Intelligence')
    expect(macHtml).toContain('Everything stays on this Mac')
    expect(macHtml).toContain('prefers-color-scheme: dark')
    expect(macHtml).toContain('prefers-reduced-motion: reduce')
    expect(macHtml).toContain('data-vibrant="true"')
    expect(macHtml).toContain('pulse-ring')
    expect(macHtml).toContain('icon-slice')
    expect(macHtml).toContain('splash-bar-shimmer')
    expect(macHtml).not.toMatch(/https?:\/\//)
    expect(macHtml).not.toContain('<link ')

    const winHtml = renderSplashHtml({
      appName: 'System<Cleaner>',
      version: '1.3.0',
      platform: 'win32',
    })
    expect(winHtml).toContain('System&lt;Cleaner&gt;')
    expect(winHtml).toContain('Everything stays on this device')
    expect(winHtml).not.toContain('data-vibrant="true"')
  })

  it('coordinates /__splash-ready and sets the one-shot App Store splash cookie on session redirect', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-splash-server-'))
    try {
      fs.mkdirSync(path.join(tmp, 'app'), { recursive: true })
      fs.writeFileSync(path.join(tmp, 'app.html'), '<!doctype html><body>ok</body>')

      const server = await startAgentServer({ webRoot: tmp, port: 0 })
      try {
        const before = await fetch(`${server.url.origin}/__splash-ready`)
        expect(before.status).toBe(200)
        expect(await before.json()).toEqual({ ready: false })

        const blocked = await fetch(`${server.url.origin}/__splash-ready`, {
          method: 'POST',
          headers: { Origin: 'https://evil.example' },
        })
        expect(blocked.status).toBe(403)
        expect(await (await fetch(`${server.url.origin}/__splash-ready`)).json()).toEqual({ ready: false })

        const readyPost = await fetch(`${server.url.origin}/__splash-ready`, {
          method: 'POST',
          headers: { Origin: server.url.origin },
        })
        expect(readyPost.status).toBe(204)
        expect(await (await fetch(`${server.url.origin}/__splash-ready`)).json()).toEqual({ ready: true })

        const redirect = await fetch(`${server.url.origin}/?session=tok-1`, { redirect: 'manual' })
        expect(redirect.status).toBe(302)
        expect(redirect.headers.get('location')).toBe(`${server.url.origin}/app`)
        expect(redirect.headers.get('set-cookie')).toContain('sc_splash=1')
      }
      finally {
        server.stop(true)
      }
    }
    finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('wires the in-window splash component and pre-paint script in the app layout', async () => {
    const layout = await Bun.file('resources/layouts/app.stx').text()
    const component = await Bun.file('resources/components/AppSplash.stx').text()
    const script = await Bun.file('resources/scripts/splash.ts').text()

    expect(layout).toContain('<script src="/splash.js"></script>')
    expect(layout).toContain('<AppSplash />')
    expect(layout.indexOf('<script src="/splash.js"></script>')).toBeLessThan(layout.indexOf('</head>'))
    expect(component).toContain('<BrandMark')
    expect(component).toContain('data-app-splash-overlay')
    expect(component).toContain('data-app-splash-bar')
    expect(component).toContain('app-splash-ring')
    expect(layout).toContain('app-splash-slice')
    expect(layout).toContain('app-splash-bar-shimmer')
    expect(script).toContain('/__splash-ready')
    expect(script).toContain('/__warmup')
    expect(script).toContain('sc_splash=1')
  })

  it('embeds loopback /__warmup polling only when given a valid warmupPort', () => {
    const liveHtml = renderSplashHtml({
      appName: 'SystemCleaner',
      version: '1.3.0',
      platform: 'darwin',
      warmupPort: 45123,
    })
    expect(liveHtml).toContain('id="splash-bar"')
    expect(liveHtml).toContain('is-determinate')
    expect(liveHtml).toContain('http://127.0.0.1:45123/__warmup')

    for (const invalidPort of [0, 80, 70000, Number.NaN]) {
      const staticHtml = renderSplashHtml({
        appName: 'SystemCleaner',
        platform: 'darwin',
        warmupPort: invalidPort,
      })
      expect(staticHtml).not.toMatch(/https?:\/\//)
    }
  })

  it('tracks essential prefetch stages, background file indexing counts, and failure isolation', async () => {
    let releaseSystem!: () => void
    let releaseIndex!: () => void
    let indexed = 0

    const warmup = createStartupWarmup(
      [
        {
          id: 'system',
          label: 'Reading system health & storage…',
          phase: 'essential',
          run: () => new Promise<void>((resolve) => { releaseSystem = resolve }),
        },
        {
          id: 'flaky',
          label: 'Indexing apps & startup items…',
          phase: 'essential',
          run: async () => { throw new Error('simulated failure') },
        },
        {
          id: 'disk-index',
          label: 'Indexing home folder files…',
          phase: 'background',
          run: () => new Promise<void>((resolve) => { releaseIndex = resolve }),
        },
      ],
      {
        backgroundDelayMs: 5,
        readIndexedFiles: () => indexed,
      },
    )

    const initial = warmup.snapshot()
    expect(initial.percent).toBe(8)
    expect(initial.essentialDone).toBe(false)
    expect(initial.done).toBe(false)
    expect(initial.label).toBe('Starting local engine…')

    const run = warmup.start()
    expect(warmup.start()).toBe(run)
    await Bun.sleep(20)

    const mid = warmup.snapshot()
    expect(mid.essentialDone).toBe(false)
    expect(mid.percent).toBeGreaterThanOrEqual(40)
    expect(mid.label).toBe('Reading system health & storage…')
    expect(mid.tasks.find(t => t.id === 'flaky')?.status).toBe('failed')

    indexed = 1420
    releaseSystem()
    await Bun.sleep(20)

    const indexing = warmup.snapshot()
    expect(indexing.essentialDone).toBe(true)
    expect(indexing.done).toBe(false)
    expect(indexing.percent).toBeGreaterThanOrEqual(90)
    expect(indexing.indexedFiles).toBe(1420)
    expect(indexing.label).toBe('Indexing files… (1,420 items)')

    releaseIndex()
    await run

    const finished = warmup.snapshot()
    expect(finished.essentialDone).toBe(true)
    expect(finished.done).toBe(true)
    expect(finished.percent).toBe(100)
    expect(finished.label).toBe('Workspace ready')
  })

  it('serves live warmup progress on /__warmup and restricts file:// CORS to Origin: null', async () => {
    let release!: () => void
    const warmup = createStartupWarmup([
      {
        id: 'system',
        label: 'Reading system health & storage…',
        phase: 'essential',
        run: () => new Promise<void>((resolve) => { release = resolve }),
      },
    ])

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-warmup-server-'))
    try {
      const server = await startAgentServer({ webRoot: tmp, port: 0, warmup })
      try {
        const running = warmup.start()
        const fileRes = await fetch(`${server.url.origin}/__warmup`, {
          headers: { Origin: 'null' },
        })
        expect(fileRes.status).toBe(200)
        expect(fileRes.headers.get('access-control-allow-origin')).toBe('null')
        expect(fileRes.headers.get('cross-origin-resource-policy')).toBe('cross-origin')
        const beforeBody = await fileRes.json() as { essentialDone: boolean, label: string, percent: number }
        expect(beforeBody.essentialDone).toBe(false)
        expect(beforeBody.label).toBe('Reading system health & storage…')
        expect(beforeBody.percent).toBeGreaterThanOrEqual(16)

        const webRes = await fetch(`${server.url.origin}/__warmup`, {
          headers: { Origin: 'https://evil.example' },
        })
        expect(webRes.status).toBe(200)
        expect(webRes.headers.get('access-control-allow-origin')).toBeNull()

        release()
        await running

        const doneBody = await (await fetch(`${server.url.origin}/__warmup`)).json() as { essentialDone: boolean, done: boolean, percent: number }
        expect(doneBody.essentialDone).toBe(true)
        expect(doneBody.done).toBe(true)
        expect(doneBody.percent).toBe(100)
      }
      finally {
        server.stop(true)
      }
    }
    finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('preempts low-priority startup file indexing without cancelling user-initiated scans', async () => {
    const jobs = new ScanJobs<string>((_req, signal) => new Promise((resolve) => {
      const done = () => resolve({ success: true, cancelled: signal.aborted })
      if (signal.aborted) {
        done()
        return
      }
      signal.addEventListener('abort', done, { once: true })
    }))

    const startupRun = jobs.start('tree', 'home-index', { path: '', startupIndex: true, backgroundRefresh: true })
    await Bun.sleep(10)
    expect(jobs.status('tree')).toBe('running')

    await jobs.cancelStartupScans()
    const startupResult = await startupRun
    expect(startupResult.cancelled).toBe(true)
    expect(jobs.status('tree')).toBe('cancelled')

    // User-initiated scans (no startupIndex flag) must remain untouched.
    const userRun = jobs.start('large-files', 'user-scan', { path: 'Downloads' })
    await Bun.sleep(10)
    expect(jobs.status('large-files')).toBe('running')

    await jobs.cancelStartupScans()
    expect(jobs.status('large-files')).toBe('running')

    await jobs.cancelAll()
    await userRun
  })
})
