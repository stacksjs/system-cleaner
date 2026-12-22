import { describe, expect, it, spyOn } from 'bun:test'
import os from 'node:os'
import process from 'node:process'
import { getSystemStatus, memoryUsage } from '../app/Support/Monitor/system-status'

describe('tray system status', () => {
  it('keeps memory accounting bounded and internally consistent', () => {
    expect(memoryUsage(16000, 4000)).toEqual({ totalBytes: 16000, availableBytes: 4000, usedBytes: 12000, usedPercent: 75 })
    expect(memoryUsage(16000, 20000).usedBytes).toBe(0)
    expect(memoryUsage(16000, -1).usedPercent).toBe(100)
    expect(memoryUsage(0, 0).usedPercent).toBe(0)
  })
  it('joins concurrent refreshes and returns kernel measurements', async () => {
    const started = Date.now()
    const first = getSystemStatus()
    expect(getSystemStatus()).toBe(first)
    const status = await first
    expect(status.sampledAt).toBeGreaterThanOrEqual(started)
    expect(status.cpu.percent).toBeGreaterThanOrEqual(0)
    expect(status.cpu.percent).toBeLessThanOrEqual(100)
    expect(status.cpu.cores).toBeGreaterThan(0)
    expect(status.memory.usedBytes + status.memory.availableBytes).toBe(status.memory.totalBytes)
    if (status.disk) expect(status.disk.usedBytes + status.disk.freeBytes).toBe(status.disk.totalBytes)
    expect(status.uptimeSeconds).toBeGreaterThan(0)
    const next = getSystemStatus()
    expect(next).not.toBe(first)
    await next
  })

  // macOS counts reclaimable file cache as "not free", so `os.freemem()` calls
  // a healthy Mac 99% full. The menu bar allowed for that and the overview did
  // not: they disagreed by 7 GB, and the health score lost points for it.
  it.skipIf(process.platform !== 'darwin')('gives the overview the same memory figure as the menu bar', async () => {
    const agent = process.env.SYSTEM_CLEANER_AGENT
    process.env.SYSTEM_CLEANER_AGENT = '1'
    const freemem = spyOn(os, 'freemem').mockReturnValue(0)
    try {
      const routes = new Map<string, (req: Request) => Promise<Response>>()
      const add = async (name: string, handler: (req: Request) => Promise<Response>) => { routes.set(name, handler) }
      const register = (await import('../routes/api')).default
      await register({ post: add, get: add } as never)
      const read = async (name: string) => await (await routes.get(name)!(new Request(`http://127.0.0.1/api${name}`, { method: 'POST', body: '{}' }))).json() as Record<string, any>
      const overview = await read('/dashboard-stats')
      const menuBar = await read('/system-status')
      expect(menuBar.memory.usedPercent).toBeLessThan(100)
      expect(Math.abs(overview.memPercent - menuBar.memory.usedPercent)).toBeLessThanOrEqual(5)
      expect(Number(overview.usedMemGB) / Number(overview.totalMemGB) * 100).toBeCloseTo(overview.memPercent, -1)
      expect(Number(overview.usedMemGB) + Number(overview.freeMemGB)).toBeCloseTo(Number(overview.totalMemGB), 0)
    }
    finally {
      freemem.mockRestore()
      if (agent === undefined) delete process.env.SYSTEM_CLEANER_AGENT
      else process.env.SYSTEM_CLEANER_AGENT = agent
    }
  }, 30_000)
})
