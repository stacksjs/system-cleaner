import { describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { splashArgs } from '../app/Desktop/bundle'
import { startAgentServer } from '../app/Desktop/server'
import { renderSplashHtml } from '../app/Desktop/splash'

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
    expect(script).toContain('/__splash-ready')
    expect(script).toContain('sc_splash=1')
  })
})
