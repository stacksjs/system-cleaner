import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { startAgentServer } from '../app/Desktop/server'
import { newSessionValues } from '../app/Support/Runtime/agent-session'

const session = newSessionValues()
let webRoot = ''
let server: Awaited<ReturnType<typeof startAgentServer>>
let open: Awaited<ReturnType<typeof startAgentServer>>

beforeAll(async () => {
  webRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-session-'))
  fs.mkdirSync(path.join(webRoot, 'app'))
  fs.writeFileSync(path.join(webRoot, 'app/index.html'), '<!doctype html><p>ok')
  server = await startAgentServer({ webRoot, session })
  open = await startAgentServer({ webRoot })
})
afterAll(() => {
  void server.stop(true)
  void open.stop(true)
  fs.rmSync(webRoot, { recursive: true, force: true })
})

const get = (at: string, headers: Record<string, string> = {}) => fetch(`${server.url.origin}${at}`, { headers, redirect: 'manual' })
const api = (headers: Record<string, string> = {}) => fetch(`${server.url.origin}/api/platform`, { method: 'POST', headers })

describe('the local agent', () => {
  it('answers only to its own loopback names, even when the origin matches', async () => {
    // What a page on a rebound domain sends: its own name, consistently.
    const port = open.url.port
    const rebound = { Host: `evil.test:${port}`, Origin: `http://evil.test:${port}` }
    expect((await fetch(`${open.url.origin}/api/platform`, { method: 'POST', headers: rebound })).status).toBe(403)
    expect((await fetch(`${open.url.origin}/app`, { headers: rebound })).status).toBe(403)
    expect((await fetch(`${open.url.origin}/api/platform`, { method: 'POST', headers: { Host: `localhost:${port}` } })).status).toBe(200)
  })

  it('refuses callers that did not come through the window', async () => {
    expect((await api()).status).toBe(401)
    expect((await api({ Cookie: `system_cleaner_${server.url.port}=guess` })).status).toBe(401)
    expect((await get('/__health')).status).toBe(200)
  })

  it('trades the code in the address for a cookie, once', async () => {
    expect((await get('/app/tray?session=wrong')).status).toBe(403)

    const first = await get(`/app/tray?session=${session.code}&updated=1`)
    expect(first.status).toBe(302)
    expect(first.headers.get('location')).toBe('/app/tray?updated=1')
    const cookie = first.headers.get('set-cookie')!
    expect(cookie).toContain('HttpOnly')
    expect(cookie).toContain('SameSite=Strict')
    expect(cookie).not.toContain(session.code)
    expect((await api({ Cookie: `other=1; ${cookie.split(';')[0]}` })).status).toBe(200)

    // Someone who read the address in the process list gets nothing for it.
    const second = await get(`/app/tray?session=${session.code}`)
    expect(second.status).toBe(403)
    expect(second.headers.get('set-cookie')).toBeNull()

    // The window itself can reload the same address.
    const reload = await get(`/?session=${session.code}`, { Cookie: cookie.split(';')[0] })
    expect(reload.status).toBe(302)
    expect(reload.headers.get('location')).toBe('/app')
  })

  it('sends pages with a policy that keeps them local and unframed', async () => {
    const page = await get('/app')
    const policy = page.headers.get('content-security-policy')!
    for (const rule of [`default-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`])
      expect(policy).toContain(rule)
    expect(page.headers.get('x-frame-options')).toBe('DENY')
  })
})

describe('the signed app', () => {
  it('does not let other software load code into it', async () => {
    // It holds Full Disk Access, which injected code would share.
    const entitlements = await Bun.file(new URL('../app/Desktop/Entitlements.plist', import.meta.url)).text()
    expect(entitlements).toContain('com.apple.security.cs.allow-jit')
    expect(entitlements).not.toContain('disable-library-validation')
    expect(entitlements).not.toContain('allow-dyld-environment-variables')
  })
})
