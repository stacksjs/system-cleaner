import type { BatteryMetrics, CpuMetrics, DiskIoMetrics, MemoryMetrics } from '../src/types'
import { describe, expect, it } from 'bun:test'
import { calculateHealthScore, scoreLoad } from '../src/health'

/**
 * The score went up as the machine got busier: 70% CPU cost 15 points and 72%
 * cost 2, with the same step back at 80% memory and 90% disk. Whole percents
 * from 0 to 100 cover every reading the app can produce.
 */

const PERCENTS = Array.from({ length: 101 }, (_, i) => i)
const IDLE = { cpuPercent: 0, memoryPercent: 0, diskPercent: 0 }

function expectNeverRises(scores: number[], name: string): void {
  for (let i = 1; i < scores.length; i++)
    expect(scores[i], `${name} at step ${i}`).toBeLessThanOrEqual(scores[i - 1])
  expect(scores.at(-1)!, `${name} has to cost something`).toBeLessThan(scores[0])
}

describe('scoreLoad', () => {
  it.each(['cpuPercent', 'memoryPercent', 'diskPercent'] as const)('never rises as %s does', (reading) => {
    expectNeverRises(PERCENTS.map(p => scoreLoad({ ...IDLE, [reading]: p }).score), reading)
    // And from a machine that is already struggling, where bands overlap.
    const busy = { cpuPercent: 75, memoryPercent: 85, diskPercent: 92 }
    expectNeverRises(PERCENTS.map(p => scoreLoad({ ...busy, [reading]: p }).score), reading)
  })

  it('never rises as startup items do', () => {
    expectNeverRises(PERCENTS.map(startupItemCount => scoreLoad({ ...IDLE, startupItemCount }).score), 'startup')
  })

  it('keeps the weights: idle is 100, and each reading has its own ceiling', () => {
    expect(scoreLoad(IDLE).score).toBe(100)
    expect(scoreLoad({ cpuPercent: 100, memoryPercent: 100, diskPercent: 100, startupItemCount: 500 }))
      .toEqual({ score: 20, penalties: { cpu: 30, memory: 25, disk: 20, startup: 5 } })
    expect(scoreLoad({ cpuPercent: 70, memoryPercent: 80, diskPercent: 90 }).penalties)
      .toEqual({ cpu: 15, memory: 12, disk: 10, startup: 0 })
  })

  it('does not turn a failed reading into a penalty or a NaN score', () => {
    expect(scoreLoad({ cpuPercent: Number.NaN, memoryPercent: -5, diskPercent: 40 }).score).toBe(100)
    expect(scoreLoad({ ...IDLE, cpuPercent: 250 }).penalties.cpu).toBe(30)
  })
})

describe('calculateHealthScore', () => {
  function score(over: { cpu?: number, memory?: number, disk?: number[], temperature?: number }) {
    const cpu = { usagePercent: over.cpu ?? 0, loadAvg5: 0, logicalCores: 8, temperature: over.temperature } as CpuMetrics
    const memory = { usagePercent: over.memory ?? 0, pressure: 'nominal', swapUsedBytes: 0 } as MemoryMetrics
    const partitions = (over.disk ?? [0]).map((usedPercent, i) => ({ mountPoint: `/disk${i}`, usedPercent, freeBytes: 5e9, readBytesPerSec: 0, writeBytesPerSec: 0 }))
    return calculateHealthScore(cpu, memory, { partitions } as unknown as DiskIoMetrics, null as BatteryMetrics | null)
  }

  it('never rises with CPU, memory, disk or temperature', () => {
    expectNeverRises(PERCENTS.map(cpu => score({ cpu }).score), 'cpu')
    expectNeverRises(PERCENTS.map(memory => score({ memory }).score), 'memory')
    expectNeverRises(PERCENTS.map(disk => score({ disk: [disk] }).score), 'disk')
    expectNeverRises(PERCENTS.map(temperature => score({ temperature }).score), 'temperature')
  })

  it('agrees with the shared function and explains itself', () => {
    const health = score({ cpu: 72, memory: 85, disk: [40, 95, 60] })
    expect(health.score).toBe(scoreLoad({ cpuPercent: 72, memoryPercent: 85, diskPercent: 95 }).score)
    expect(health.factors.map(f => f.name)).toEqual(['CPU', 'Memory', 'Disk'])
    // The fullest disk, not the first one listed.
    expect(health.factors[2].description).toBe('/disk1 at 95%, 5.0 GB free')
    expect(health.factors.reduce((sum, f) => sum + f.impact, 0)).toBe(100 - health.score)
  })
})
