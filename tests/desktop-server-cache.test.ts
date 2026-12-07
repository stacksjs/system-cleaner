import { describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { startAgentServer } from '../app/Desktop/server'

describe('desktop agent static asset caching', () => {
  it('versions /_stx/generated.css in HTML and marks hashed assets immutable', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-cache-test-'))
    try {
      fs.mkdirSync(path.join(tmp, '_stx'), { recursive: true })
      fs.mkdirSync(path.join(tmp, 'app'), { recursive: true })
      fs.writeFileSync(path.join(tmp, '_stx', 'generated.css'), ':where(.i-f7-trash-fill){display:inline-block}')
      fs.writeFileSync(path.join(tmp, 'hub-metrics.stx-9187307dde5fbccf.js'), 'console.log(1)')
      fs.writeFileSync(
        path.join(tmp, 'app', 'clean.html'),
        '<!doctype html><html><head><link data-css="generated" rel="stylesheet" href="/_stx/generated.css"></head><body>ok</body></html>',
      )

      const server = await startAgentServer({ webRoot: tmp, port: 0 })
      try {
        const htmlRes = await fetch(`${server.url.origin}/app/clean`)
        expect(htmlRes.status).toBe(200)
        expect(htmlRes.headers.get('cache-control')).toBe('no-cache')
        expect(htmlRes.headers.get('x-content-type-options')).toBe('nosniff')
        expect(htmlRes.headers.get('referrer-policy')).toBe('no-referrer')
        const htmlEtag = htmlRes.headers.get('etag')
        expect(htmlEtag).toBeTruthy()
        const html = await htmlRes.text()
        const match = html.match(/href="(\/_stx\/generated\.css\?v=[a-f0-9]{12})"/)
        expect(match).not.toBeNull()

        const htmlNotModified = await fetch(`${server.url.origin}/app/clean`, {
          headers: { 'If-None-Match': htmlEtag! },
        })
        expect(htmlNotModified.status).toBe(304)
        expect(htmlNotModified.headers.get('x-content-type-options')).toBe('nosniff')

        const versionedCss = await fetch(`${server.url.origin}${match![1]}`)
        expect(versionedCss.status).toBe(200)
        expect(versionedCss.headers.get('cache-control')).toBe('private, max-age=31536000, immutable')
        expect(versionedCss.headers.get('x-content-type-options')).toBe('nosniff')

        const unversionedCss = await fetch(`${server.url.origin}/_stx/generated.css`)
        expect(unversionedCss.status).toBe(200)
        expect(unversionedCss.headers.get('cache-control')).toBe('no-cache')
        const cssEtag = unversionedCss.headers.get('etag')
        expect(cssEtag).toBeTruthy()
        const cssNotModified = await fetch(`${server.url.origin}/_stx/generated.css`, {
          headers: { 'If-None-Match': cssEtag! },
        })
        expect(cssNotModified.status).toBe(304)

        const wrongVersionCss = await fetch(`${server.url.origin}/_stx/generated.css?v=000000000000`)
        expect(wrongVersionCss.status).toBe(200)
        expect(wrongVersionCss.headers.get('cache-control')).toBe('no-cache')

        const hashedJs = await fetch(`${server.url.origin}/hub-metrics.stx-9187307dde5fbccf.js`)
        expect(hashedJs.status).toBe(200)
        expect(hashedJs.headers.get('cache-control')).toBe('private, max-age=31536000, immutable')
      }
      finally {
        server.stop(true)
      }
    }
    finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })
})
