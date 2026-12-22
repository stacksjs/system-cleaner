import { describe, expect, it } from 'bun:test'
import process from 'node:process'
import { getAllProcesses, overviewOf, parseUnixPsOutput } from '../src/processes'

/**
 * `ps` as macOS prints it for `user=,pid=,pcpu=,pmem=,rss=,comm=`: one path
 * per line, with the spaces that belong to it.
 */
const MAC_PS = [
  'ada               1522   9.7  1.4 256752 /Users/ada/Applications/GitHub Desktop.app/Contents/Frameworks/GitHub Desktop Helper (Renderer).app/Contents/MacOS/GitHub Desktop Helper (Renderer)',
  'ada               1523   4.0  1.4 247001 /Library/Application Support/Some Vendor/Update Agent',
  'ada               1524   1.0  1.4 100000 -zsh',
  'root               301   0.0  0.0   2000 /System/Library/CoreServices/quiet',
  '_windowserver      388   3.0  0.9 160000 /System/Library/PrivateFrameworks/SkyLight.framework/Resources/WindowServer',
].join('\n')

describe('parseUnixPsOutput on macOS paths', () => {
  const procs = parseUnixPsOutput(MAC_PS, true, undefined, 'executable')

  it('keeps the whole name of a helper, spaces included', () => {
    expect(procs.map(p => p.name)).toEqual(['GitHub Desktop Helper (Renderer)', 'Update Agent', 'WindowServer', 'zsh'])
    expect(procs[0].fullCommand).toEndWith('/MacOS/GitHub Desktop Helper (Renderer)')
  })

  it('measures memory from the resident size, not a rounded percentage', () => {
    // Both are 1.4% of memory, and used to read as the same number.
    expect(procs[0].memoryMB).toBe(263)
    expect(procs[1].memoryMB).toBe(253)
    expect(procs[0].memoryPercent).toBe(1.4)
  })

  it('does not cut a deep bundle path short', () => {
    const deep = `/Applications/${'Very Long Name '.repeat(20)}.app/Contents/MacOS/tool`
    const [proc] = parseUnixPsOutput(`ada 9 5.0 1.0 1000 ${deep}`, false, undefined, 'executable')
    expect(proc.fullCommand).toBe(deep)
  })
})

describe('overviewOf', () => {
  it('totals the CPU of everything running, not only the rows it lists', () => {
    const ps = Array.from({ length: 50 }, (_, i) => `ada ${i + 1} ${i < 3 ? '10.0' : '0.5'} 1.0 1000 /bin/p${i}`)
    const { top, totalCpuPercent } = overviewOf(parseUnixPsOutput(ps.join('\n'), false), 20)
    expect(top).toHaveLength(20)
    expect(top.slice(0, 3).map(p => p.cpuPercent)).toEqual([10, 10, 10])
    expect(totalCpuPercent).toBeCloseTo(53.5)
  })

  it('leaves quiet processes off the list and the Windows idle time out of the total', () => {
    const all = parseUnixPsOutput('ada 1 0.0 0.1 10 /bin/quiet\nada 2 0.0 0.9 10 /usr/libexec/helper\nada 3 2.0 0.1 10 /bin/busy', false)
    const { top, totalCpuPercent } = overviewOf([...all, { ...all[0], name: 'System Idle Process', cpuPercent: 700 }], 1)
    expect(totalCpuPercent).toBe(2)
    expect(overviewOf(all, 20).top.map(p => p.name)).toEqual(['busy'])
    expect(top).toHaveLength(1)
  })
})

describe.skipIf(process.platform !== 'darwin')('getAllProcesses', () => {
  it('describes a process by the path it was started from', async () => {
    // Not this process: one found through PATH reports the bare name it was typed as.
    const child = Bun.spawn([process.execPath, '-e', 'await Bun.stdin.text()'], { stdin: 'pipe', stdout: 'ignore', stderr: 'ignore' })
    try {
      const found = (await getAllProcesses()).find(p => p.pid === child.pid)
      expect(found).toBeDefined()
      expect(found!.fullCommand).toContain('bun')
      expect(found!.fullCommand).toStartWith('/')
      expect(found!.memoryMB).toBeGreaterThan(0)
    }
    finally {
      child.kill()
      await child.exited
    }
  })
})
