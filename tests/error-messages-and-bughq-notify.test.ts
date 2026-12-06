import { describe, expect, it } from 'bun:test'
import { runInNewContext } from 'node:vm'
import { formatReadableError } from '../resources/lib/error-messages'

describe('readable error formatting', () => {
  it('turns minified runtime errors into plain English while keeping scrubbed technical details', () => {
    const res = formatReadableError("j.stdout.setEncoding is not a function. (In 'j.stdout.setEncoding(\"utf8\")', 'j.stdout.setEncoding' is undefined)")
    expect(res.isInternalBug).toBe(true)
    expect(res.readable).not.toContain('setEncoding')
    expect(res.readable).toContain('unexpected internal error')
    expect(res.technical).toContain('setEncoding')
  })

  it('scrubs local usernames and explains permission errors cleanly', () => {
    const res = formatReadableError('EPERM: operation not permitted, opendir /Users/chris/Library/Safari')
    expect(res.readable).toContain('Full Disk Access')
    expect(res.technical).not.toContain('/Users/chris')
    expect(res.technical).toContain('~/Library/Safari')
  })

  it('preserves already-clear app guidance untouched', () => {
    const msg = 'Choose your home folder first. Until then SystemCleaner can only see its own App Store container.'
    const res = formatReadableError(msg)
    expect(res.readable).toBe(msg)
  })
})

describe('error notification BugHQ button', () => {
  it('auto-sends when opted in, and offers a one-click Notify BugHQ button when auto-sending is off', async () => {
    const shared: Array<Record<string, unknown>> = []
    let allowAuto = false
    const win: Record<string, unknown> = {
      notifyCleanup: async () => {},
      shareBugHQReport: async (payload: Record<string, unknown>) => {
        if (payload.consent === 'auto' && !allowAuto)
          return { success: false, skipped: true }
        shared.push(payload)
        return { success: true, configured: true, issueId: 'bug-12345678' }
      },
    }
    runInNewContext(await Bun.file('public/removal-activity.js').text(), {
      window: win,
      EventTarget,
      Event,
      Intl,
      Date,
      setInterval,
      clearInterval,
      setTimeout,
      fetch: async () => new Response(JSON.stringify({ success: true, configured: true })),
      navigator: { clipboard: { writeText: async () => {} } },
    })

    const panel = (win.removalActivityPanel as () => {
      entries: Array<Record<string, unknown>>
      init: () => void
      stop: () => void
      canAskToShare: (entry: Record<string, unknown>) => boolean
      notifyBugHQ: (id: number) => Promise<void>
      headline: (entry: Record<string, unknown>) => string
      description: (entry: Record<string, unknown>) => string
    })()
    panel.init()

    const reportErrorNotice = win.reportErrorNotice as (input: {
      title?: string
      message: string
      technical?: string
      category?: string
    }) => number | null

    const id = reportErrorNotice({
      title: 'Disk scan failed',
      message: "j.stdout.setEncoding is not a function",
      technical: "j.stdout.setEncoding is not a function",
      category: 'Disk Usage',
    })
    expect(id).not.toBeNull()
    await Bun.sleep(10)

    // Auto-send was skipped because opt-in is off, so the Notify BugHQ button is shown.
    expect(shared).toHaveLength(0)
    const entry = panel.entries.find(e => e.id === id)!
    expect(panel.headline(entry)).toBe('Disk scan failed')
    expect(panel.description(entry)).not.toContain('setEncoding')
    expect(panel.canAskToShare(entry)).toBe(true)

    // Clicking Notify BugHQ sends immediately with consent: 'once'.
    await panel.notifyBugHQ(id!)
    expect(shared).toHaveLength(1)
    expect(shared[0].consent).toBe('once')
    const updated = panel.entries.find(e => e.id === id)!
    expect(updated.reportState).toBe('sent')
    expect(String(updated.reportMessage)).toContain('Report sent')

    // When auto-reporting IS enabled, errors send automatically.
    allowAuto = true
    const id2 = reportErrorNotice({
      title: 'Quick Clean failed',
      message: 'HTTP 500 Internal Server Error',
      technical: 'HTTP 500 Internal Server Error',
      category: 'Quick Clean',
    })
    await Bun.sleep(10)
    expect(shared).toHaveLength(2)
    expect(shared[1].consent).toBe('auto')
    const entry2 = panel.entries.find(e => e.id === id2)!
    expect(entry2.reportState).toBe('sent')
    expect(String(entry2.reportMessage)).toContain('automatically')

    panel.stop()
  })

  it('renders a Notify BugHQ button in RemovalActivity and DiskPanel templates', async () => {
    const removal = await Bun.file('resources/components/RemovalActivity.stx').text()
    const disk = await Bun.file('resources/components/DiskPanel.stx').text()
    expect(removal).toContain('notifyBugHQ(entry.id)')
    expect(removal).toContain('Notify BugHQ')
    expect(disk).toContain('Notify BugHQ')
  })
})
