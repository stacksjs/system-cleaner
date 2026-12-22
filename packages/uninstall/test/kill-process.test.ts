import { describe, expect, it } from 'bun:test'
import process from 'node:process'
import { killProcess } from '../src/remove'

const ended = (child: { exited: Promise<number> }) => Promise.race([child.exited.then(() => true), Bun.sleep(100).then(() => false)])

describe.skipIf(process.platform === 'win32')('killProcess', () => {
  it('stops one that ignores a polite request', async () => {
    const child = Bun.spawn(['/bin/sh', '-c', 'trap "" TERM; echo up; while :; do sleep 0.1; done'], { stdout: 'pipe' })
    try {
      await child.stdout.getReader().read()
      expect(await killProcess(child.pid)).toEqual({ success: true })
      expect(await ended(child)).toBe(true)
    }
    finally { child.kill('SIGKILL') }
  })

  it('leaves alone a process that is not the one named', async () => {
    const child = Bun.spawn(['/bin/sleep', '20'])
    try {
      const refused = await killProcess(child.pid, 'Safari')
      expect(refused.success).toBe(false)
      expect(refused.error).toContain('Safari has already quit')
      expect(await ended(child)).toBe(false)
      expect(await killProcess(child.pid, 'sleep')).toEqual({ success: true })
    }
    finally { child.kill('SIGKILL') }
  })
})
