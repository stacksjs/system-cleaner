import { afterEach, describe, expect, it } from 'bun:test'
import { ScanSessions } from '../resources/lib/scan-sessions'
import type { ScanSession } from '../app/Workers/scan-jobs'

const clients: ScanSessions[] = []
afterEach(() => clients.splice(0).forEach(client => client.dispose()))

describe('ScanSessions stability', () => {
  it('isolates throwing listeners so other subscribers still receive updates', async () => {
    const session: ScanSession = {
      id: 'scan-iso',
      kind: 'tree',
      status: 'completed',
      parameters: {},
      createdAt: Date.now(),
      startedAt: Date.now(),
      finishedAt: Date.now(),
      progress: { scanned: 10, path: '/tmp', measuredBytes: 100 },
      result: { success: true },
    }
    const client = new ScanSessions((async () => Response.json({ success: true, scans: [session] })) as typeof fetch)
    clients.push(client)

    let received = false
    client.subscribe('tree', () => { throw new Error('broken view listener') })
    client.subscribe('tree', (s) => {
      if (s.id === 'scan-iso') received = true
    })

    await client.refresh()
    expect(received).toBe(true)
  })

  it('surfaces a clean error instead of SyntaxError on non-JSON responses', async () => {
    const client = new ScanSessions((async () => new Response('<html>502</html>', { status: 200 })) as typeof fetch)
    clients.push(client)

    let caught = ''
    try {
      await client.refresh()
    }
    catch (err) {
      caught = err instanceof Error ? err.message : String(err)
    }
    expect(caught).toContain('Invalid response from /api/scan-state')
  })

  it('tolerates scan-state responses missing a scans array', async () => {
    const client = new ScanSessions((async () => Response.json({ success: true })) as typeof fetch)
    clients.push(client)
    await expect(client.refresh()).resolves.toBeUndefined()
  })
})
