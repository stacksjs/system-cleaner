import { afterEach, describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { startAgentServer } from '../app/Desktop/server'
import {
  acquireInstanceLock,
  coordinateSingleInstance,
  isProcessAlive,
  parseParentPid,
  startParentWatchdog,
} from '../app/Support/Runtime/instance-lock'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-instance-lock-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('single-instance lock and parent watchdog', () => {
  it('acquires a fresh lock, blocks a second live PID, and releases only for its owner', () => {
    const dir = makeTempDir()
    const lockFile = path.join(dir, 'launcher.lock')

    const first = acquireInstanceLock(lockFile, 1111, pid => pid === 1111)
    expect(first.acquired).toBe(true)
    expect(fs.existsSync(lockFile)).toBe(true)

    const second = acquireInstanceLock(lockFile, 2222, pid => pid === 1111)
    expect(second.acquired).toBe(false)
    expect(second.existingPid).toBe(1111)

    // Releasing the non-owner handle must leave the live owner's lock intact.
    second.release()
    expect(fs.existsSync(lockFile)).toBe(true)

    first.release()
    expect(fs.existsSync(lockFile)).toBe(false)
  })

  it('recovers automatically from a stale or corrupt lockfile left after a crash', () => {
    const dir = makeTempDir()
    const lockFile = path.join(dir, 'launcher.lock')
    fs.writeFileSync(lockFile, JSON.stringify({ pid: 999_999, startedAt: 0 }), 'utf8')

    const recovered = acquireInstanceLock(lockFile, 3333, () => false)
    expect(recovered.acquired).toBe(true)
    expect(JSON.parse(fs.readFileSync(lockFile, 'utf8')).pid).toBe(3333)
    recovered.release()

    fs.writeFileSync(lockFile, 'not-valid-json', 'utf8')
    const corruptRecovered = acquireInstanceLock(lockFile, 4444, () => true)
    expect(corruptRecovered.acquired).toBe(true)
    corruptRecovered.release()
  })

  it('hands off focus via /__focus when an existing instance is alive and healthy', async () => {
    const dir = makeTempDir()
    const lockFile = path.join(dir, 'launcher.lock')
    const owner = acquireInstanceLock(lockFile, 1111, pid => pid === 1111)
    expect(owner.acquired).toBe(true)

    const pinged: string[] = []
    const outcome = await coordinateSingleInstance({
      lockFile,
      port: 43210,
      pid: 2222,
      relaunchGraceMs: 40,
      pollIntervalMs: 10,
      isAlive: pid => pid === 1111,
      fetchImpl: async (url, init) => {
        pinged.push(`${init?.method ?? 'GET'} ${url}`)
        return new Response(JSON.stringify({ success: true, seq: 1 }), { status: 200 })
      },
    })

    expect(outcome).toEqual({ action: 'handed-off', existingPid: 1111 })
    expect(pinged).toEqual(['POST http://127.0.0.1:43210/__focus'])
    owner.release()
  })

  it('takes over cleanly when the prior instance exits during the relaunch grace window', async () => {
    const dir = makeTempDir()
    const lockFile = path.join(dir, 'launcher.lock')
    const owner = acquireInstanceLock(lockFile, 1111, () => true)
    expect(owner.acquired).toBe(true)

    let oldAlive = true
    setTimeout(() => {
      oldAlive = false
      owner.release()
    }, 35)

    const outcome = await coordinateSingleInstance({
      lockFile,
      port: 43210,
      pid: 2222,
      relaunchGraceMs: 250,
      pollIntervalMs: 10,
      isAlive: pid => pid === 1111 && oldAlive,
      fetchImpl: async () => new Response('unreachable', { status: 503 }),
    })

    expect(outcome.action).toBe('launch')
    if (outcome.action === 'launch')
      outcome.lock.release()
  })

  it('parses parent PIDs strictly and triggers the orphan watchdog once the parent disappears', async () => {
    expect(parseParentPid(undefined)).toBeNull()
    expect(parseParentPid('0')).toBeNull()
    expect(parseParentPid('1')).toBeNull()
    expect(parseParentPid('123abc')).toBeNull()
    expect(parseParentPid('4567')).toBe(4567)
    expect(isProcessAlive(process.pid)).toBe(true)
    expect(isProcessAlive(0)).toBe(false)
    expect(isProcessAlive(-1)).toBe(false)

    let alive = true
    let orphanCount = 0
    const stop = startParentWatchdog(4567, () => {
      orphanCount += 1
    }, {
      intervalMs: 20,
      isAlive: () => alive,
    })

    await Bun.sleep(45)
    expect(orphanCount).toBe(0)

    alive = false
    await Bun.sleep(60)
    expect(orphanCount).toBe(1)
    stop()
  })

  it('serves same-origin /__focus handoffs and notifies SSE subscribers on the agent server', async () => {
    const webRoot = makeTempDir()
    fs.writeFileSync(path.join(webRoot, 'index.html'), '<h1>ok</h1>', 'utf8')
    const server = await startAgentServer({ webRoot, port: 0 })

    try {
      const rejected = await fetch(`${server.url.origin}/__focus`, {
        method: 'POST',
        headers: { Origin: 'https://evil.example' },
      })
      expect(rejected.status).toBe(403)

      const controller = new AbortController()
      const sseRes = await fetch(`${server.url.origin}/__focus`, {
        headers: { Accept: 'text/event-stream' },
        signal: controller.signal,
      })
      expect(sseRes.ok).toBe(true)
      const reader = sseRes.body!.getReader()
      const decoder = new TextDecoder()

      const firstChunk = await reader.read()
      expect(decoder.decode(firstChunk.value)).toContain(': connected')

      const focusRes = await fetch(`${server.url.origin}/__focus`, { method: 'POST' })
      expect(focusRes.ok).toBe(true)
      const body = await focusRes.json() as { success: boolean, seq: number, listeners: number }
      expect(body.success).toBe(true)
      expect(body.seq).toBe(1)
      expect(body.listeners).toBe(1)

      const eventChunk = await reader.read()
      expect(decoder.decode(eventChunk.value)).toContain('event: focus\ndata: 1')

      controller.abort()
    }
    finally {
      await server.stop(true)
    }
  })
})
