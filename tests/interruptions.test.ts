import { describe, expect, it } from 'bun:test'
import { runInNewContext } from 'node:vm'
import { needsConfirmation, scheduledRunAction, shouldNotifyAway } from '../resources/lib/interruptions'

describe('Confirm before deleting', () => {
  it('asks before a move to the Trash while the switch is on', () => {
    expect(needsConfirmation({ recoverable: true }, true)).toBe(true)
  })

  it('skips the question for a move to the Trash once it is off', () => {
    expect(needsConfirmation({ recoverable: true }, false)).toBe(false)
  })

  it('always asks before anything that cannot be put back', () => {
    expect(needsConfirmation({ recoverable: false }, false)).toBe(true)
    expect(needsConfirmation({}, false)).toBe(true)
  })
})

describe('When a long scan finishes', () => {
  const long = { elapsedMs: 45_000, focused: false }

  it('speaks after a long scan the user looked away from', () => {
    expect(shouldNotifyAway({ enabled: true, ...long })).toBe(true)
  })

  it('stays quiet once the switch is off', () => {
    expect(shouldNotifyAway({ enabled: false, ...long })).toBe(false)
  })

  it('stays quiet for a short scan or a window in front', () => {
    expect(shouldNotifyAway({ enabled: true, elapsedMs: 4_000, focused: false })).toBe(false)
    expect(shouldNotifyAway({ enabled: true, elapsedMs: 45_000, focused: true })).toBe(false)
    expect(shouldNotifyAway({ enabled: true, elapsedMs: 4_000, minMs: 2_000, focused: false })).toBe(true)
  })
})

describe('When a cleanup finishes', () => {
  it.each([true, false])('routes native notices with tray mode %s', async (nativeTray) => {
    const relayed: unknown[] = []
    const displayed: unknown[] = []
    let permissionRequests = 0
    const browser = {
      craft: {
        window: {},
        notifications: {
          requestPermission: async () => { permissionRequests++; return true },
          show: async (notice: unknown) => { displayed.push(notice) },
        },
      },
      notifyCleanup: async (_title: string, _body: string) => {},
    }

    runInNewContext(await Bun.file('public/native-dialog.js').text(), {
      window: browser,
      crypto,
      setTimeout,
      clearTimeout,
      fetch: async () => Response.json({ nativeTray }),
      BroadcastChannel: class {
        private listeners: Array<(event: { data: unknown }) => void> = []
        constructor(readonly name: string) {}
        addEventListener(_type: string, listener: (event: { data: unknown }) => void) {
          this.listeners.push(listener)
        }
        postMessage(message: Record<string, unknown>) {
          relayed.push({ channel: this.name, message })
          if (nativeTray && typeof message.replyId === 'string') {
            queueMicrotask(() => {
              for (const listener of this.listeners)
                listener({ data: { action: 'notice-ack', replyId: message.replyId, delivered: true } })
            })
          }
        }
        close() {}
      },
    })

    await browser.notifyCleanup('Cleanup finished', 'One file moved')

    const notice = { title: 'Cleanup finished', body: 'One file moved' }
    expect(relayed).toEqual(nativeTray
      ? [{ channel: 'systemcleaner-tray', message: expect.objectContaining({ action: 'cleanup-notice', replyId: expect.any(String), ...notice }) }]
      : [])
    expect(permissionRequests).toBe(nativeTray ? 0 : 1)
    expect(displayed).toEqual(nativeTray ? [] : [expect.objectContaining({ ...notice, id: expect.any(String) })])
  })

  it('falls back to direct delivery when tray does not acknowledge a relayed notice', async () => {
    const displayed: unknown[] = []
    let permissionRequests = 0
    const browser = {
      craft: {
        window: {},
        notifications: {
          requestPermission: async () => { permissionRequests++; return true },
          show: async (notice: unknown) => { displayed.push(notice) },
        },
      },
      notifyCleanup: async (_title: string, _body: string) => {},
    }

    runInNewContext(await Bun.file('public/native-dialog.js').text(), {
      window: browser,
      crypto,
      setTimeout,
      clearTimeout,
      fetch: async () => Response.json({ nativeTray: true }),
      BroadcastChannel: class {
        addEventListener() {}
        postMessage() {}
        close() {}
      },
    })

    await browser.notifyCleanup('Cleanup finished', 'Fallback delivered')

    expect(permissionRequests).toBe(1)
    expect(displayed).toEqual([expect.objectContaining({ title: 'Cleanup finished', body: 'Fallback delivered', id: expect.any(String) })])
  })

  it('falls back to /api/notify when Craft notifications are denied or absent', async () => {
    const calls: Array<{ url: string, body?: string }> = []
    const browser = {
      craft: {
        window: {},
        notifications: {
          requestPermission: async () => false,
          show: async () => {},
        },
      },
      notifyCleanup: async (_title: string, _body: string) => {},
    }

    runInNewContext(await Bun.file('public/native-dialog.js').text(), {
      window: browser,
      crypto,
      fetch: async (url: string, init?: { body?: string }) => {
        calls.push({ url, body: init?.body })
        if (url === '/api/platform') return Response.json({ nativeTray: false })
        return Response.json({ success: true, delivered: true })
      },
      BroadcastChannel: class {
        postMessage() {}
        close() {}
      },
    })

    await browser.notifyCleanup('Trash emptied', '2.4 GB freed')

    const notifyCall = calls.find(c => c.url === '/api/notify')
    expect(notifyCall).toBeDefined()
    expect(JSON.parse(notifyCall!.body || '{}')).toEqual({ title: 'Trash emptied', body: '2.4 GB freed' })
  })
})

describe('When scheduled cleaning runs', () => {
  const run = '2026-11-17T03:00:04.000Z'
  const earlier = '2026-11-10T03:00:02.000Z'

  it('announces a run nobody has seen, while the switch is on', () => {
    expect(scheduledRunAction({ enabled: true, lastRunAt: run, seenRunAt: earlier })).toBe('announce')
    expect(scheduledRunAction({ enabled: true, lastRunAt: run, seenRunAt: '' })).toBe('announce')
  })

  it('notes the run without a word once the switch is off', () => {
    expect(scheduledRunAction({ enabled: false, lastRunAt: run, seenRunAt: earlier })).toBe('remember')
  })

  it('announces each run once', () => {
    expect(scheduledRunAction({ enabled: true, lastRunAt: run, seenRunAt: run })).toBe('ignore')
  })

  it('takes a baseline on the first look instead of announcing old news', () => {
    expect(scheduledRunAction({ enabled: true, lastRunAt: earlier, seenRunAt: null })).toBe('remember')
    expect(scheduledRunAction({ enabled: true, lastRunAt: null, seenRunAt: null })).toBe('remember')
  })

  it('has nothing to say before the schedule has ever run', () => {
    expect(scheduledRunAction({ enabled: true, lastRunAt: null, seenRunAt: '' })).toBe('ignore')
  })
})
