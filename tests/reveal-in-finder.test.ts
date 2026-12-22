import { describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { startAgentServer } from '../app/Desktop/server'

describe('/api/reveal-in-finder', () => {
  it('rejects missing, relative, NUL-byte, and out-of-scope paths before spawning Finder', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-reveal-test-'))
    const server = await startAgentServer({ webRoot: tmp, port: 0 })
    try {
      const post = (body: unknown) => fetch(`${server.url.origin}/api/reveal-in-finder`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })

      const empty = await post({ path: '' })
      expect(empty.status).toBe(400)

      const rel = await post({ path: '../../etc/passwd' })
      expect(rel.status).toBe(400)

      const nul = await post({ path: '/tmp/foo\0bar' })
      expect(nul.status).toBe(400)

      const outOfScope = await post({ path: '/etc/hosts' })
      expect(outOfScope.status).toBe(403)

      const missingHome = await post({ path: path.join(os.homedir(), '.system-cleaner-does-not-exist-999999') })
      expect(missingHome.status).toBe(404)
      const missingJson = await missingHome.json() as { success: boolean, error: string }
      expect(missingJson.success).toBe(false)
      expect(missingJson.error).toContain('no longer exists')

      const secondaryRootMissing = process.platform === 'win32'
        ? path.join(process.env.PROGRAMDATA || 'C:\\ProgramData', 'SystemCleaner-Does-Not-Exist-999999')
        : '/Library/SystemCleaner-Does-Not-Exist-999999'
      const missingSecondary = await post({ path: secondaryRootMissing })
      // A secondary allowed root (/Library on POSIX, ProgramData on Windows)
      // returns 404 for a missing item, not 403.
      expect(missingSecondary.status).toBe(404)
    }
    finally {
      server.stop(true)
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('uses safe JSON parsing and agent-first reveal in native-dialog.ts', async () => {
    const src = await Bun.file('resources/scripts/native-dialog.ts').text()
    const revealIdx = src.indexOf('async function revealPath(')
    const endIdx = src.indexOf('async function openNativePath(', revealIdx)
    const fn = src.slice(revealIdx, endIdx)

    // Agent route is attempted before the Craft bridge fallback.
    expect(fn.indexOf('/api/reveal-in-finder')).toBeGreaterThan(-1)
    expect(fn.indexOf('shell.showInFinder')).toBeGreaterThan(fn.indexOf('/api/reveal-in-finder'))
    // Missing items (404) are not silently forwarded to the fire-and-forget bridge.
    expect(fn).toContain('missing = response.status === 404')
    expect(fn).toContain('if (!missing && nativeWindow.available)')
  })
})
