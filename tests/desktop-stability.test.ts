import { Database } from 'bun:sqlite'
import { describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { ensureSchema, startAgentServer } from '../app/Desktop/server'
import { createAgentSupervisor } from '../app/Support/Runtime/agent-supervisor'
import type { SupervisedAgent } from '../app/Support/Runtime/agent-supervisor'

function fakeAgent() {
  let resolve!: (code: number) => void
  const signals: string[] = []
  const agent: SupervisedAgent = {
    exited: new Promise<number>((done) => { resolve = done }),
    kill(signal = 'SIGTERM') {
      signals.push(signal)
    },
  }
  return {
    agent,
    signals,
    crash(code = 1) { resolve(code) },
  }
}

describe('createAgentSupervisor', () => {
  it('restarts the agent on the same port after an unexpected crash and updates current()', async () => {
    const spawned: Array<{ requestedPort: number, ctrl: ReturnType<typeof fakeAgent> }> = []
    const restarts: Array<{ attempt: number, exitCode: number, port: number }> = []
    const delays: number[] = []

    const supervisor = createAgentSupervisor({
      spawn(port) {
        const ctrl = fakeAgent()
        spawned.push({ requestedPort: port, ctrl })
        return ctrl.agent
      },
      async waitReady(_agent, requestedPort) {
        return requestedPort === 0 ? 45123 : requestedPort
      },
      sleep: async (ms) => { delays.push(ms) },
      onRestart: (attempt, exitCode, port) => { restarts.push({ attempt, exitCode, port }) },
    })

    const started = await supervisor.start(0)
    expect(started.port).toBe(45123)
    expect(supervisor.current()).toBe(spawned[0].ctrl.agent)

    // Simulate an unexpected crash of the first agent.
    spawned[0].ctrl.crash(137)
    await Bun.sleep(20)

    expect(spawned).toHaveLength(2)
    expect(spawned[1].requestedPort).toBe(45123)
    expect(restarts).toEqual([{ attempt: 1, exitCode: 137, port: 45123 }])
    expect(delays).toEqual([300])
    expect(supervisor.current()).toBe(spawned[1].ctrl.agent)

    supervisor.stop()
    spawned[1].ctrl.crash(0)
    await Bun.sleep(20)
    // Stopped supervisor must not spawn again.
    expect(spawned).toHaveLength(2)
  })

  it('stops restarting after hitting the restart budget within the window', async () => {
    const spawned: Array<ReturnType<typeof fakeAgent>> = []
    let gaveUpCode: number | null = null
    let tick = 10_000

    const supervisor = createAgentSupervisor({
      maxRestarts: 2,
      windowMs: 60_000,
      baseBackoffMs: 100,
      sleep: async () => {},
      now: () => tick,
      spawn() {
        const ctrl = fakeAgent()
        spawned.push(ctrl)
        return ctrl.agent
      },
      waitReady: async (_agent, port) => port || 49111,
      onGiveUp: (code) => { gaveUpCode = code },
    })

    await supervisor.start(0)
    expect(spawned).toHaveLength(1)

    tick += 1000
    spawned[0].crash(1)
    await Bun.sleep(20)
    expect(spawned).toHaveLength(2)

    tick += 1000
    spawned[1].crash(2)
    await Bun.sleep(20)
    expect(spawned).toHaveLength(3)

    tick += 1000
    spawned[2].crash(3)
    await Bun.sleep(20)
    // Budget exhausted: no 4th spawn, onGiveUp fired with exit code 3.
    expect(spawned).toHaveLength(3)
    expect(gaveUpCode).toBe(3)
  })
})

describe('ensureSchema corruption recovery', () => {
  it('quarantines a corrupt SQLite file and rebuilds a clean database', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-sqlite-recover-'))
    try {
      const dbPath = path.join(dir, 'system-cleaner.sqlite')
      const migrationsDir = path.join(dir, 'migrations')
      fs.mkdirSync(migrationsDir, { recursive: true })
      fs.writeFileSync(
        path.join(migrationsDir, '001-init.sql'),
        'CREATE TABLE IF NOT EXISTS "app_preferences" ("id" INTEGER PRIMARY KEY, "record_history" INTEGER DEFAULT 1);',
      )

      // Write garbage bytes that fail SQLITE_NOTADB.
      fs.writeFileSync(dbPath, Buffer.from('this is definitely not a valid sqlite database file!!!'))

      ensureSchema(dbPath, migrationsDir)

      const entries = fs.readdirSync(dir)
      expect(entries.some(name => name.startsWith('system-cleaner.sqlite.corrupt-'))).toBe(true)

      const db = new Database(dbPath)
      try {
        const cols = db.query('PRAGMA table_info("app_preferences")').all() as Array<{ name: string }>
        expect(cols.some(c => c.name === 'record_history')).toBe(true)
        expect(cols.some(c => c.name === 'share_bug_reports')).toBe(true)
      }
      finally {
        db.close()
      }
    }
    finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('startAgentServer resilience', () => {
  it('returns clean 404/403 JSON responses and stays healthy after errors', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-server-resilience-'))
    const server = await startAgentServer({ webRoot: tmp, port: 0 })
    try {
      const unknown = await fetch(`${server.url.origin}/api/does-not-exist`, { method: 'POST' })
      expect(unknown.status).toBe(404)
      expect(await unknown.json()).toEqual({ success: false, error: 'Unknown endpoint' })

      const crossOrigin = await fetch(`${server.url.origin}/api/platform`, {
        method: 'POST',
        headers: { Origin: 'https://evil.example' },
      })
      expect(crossOrigin.status).toBe(403)

      const health = await fetch(`${server.url.origin}/__health`)
      expect(health.status).toBe(200)
      expect(await health.text()).toBe('ok')
    }
    finally {
      server.stop(true)
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })
})
