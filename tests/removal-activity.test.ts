import { describe, expect, it } from 'bun:test'
import { runInNewContext } from 'node:vm'

interface ShareReply { success: boolean, configured?: boolean, skipped?: boolean, queued?: boolean, issueId?: string, error?: string }

async function loadRemovalPanel(options: { configured?: boolean, share?: ShareReply } = {}) {
  const notices: Array<{ title: string, body: string, subtitle?: string }> = []
  const shared: Array<Record<string, unknown>> = []
  const copied: string[] = []
  const win: Record<string, unknown> = {
    notifyCleanup: async (title: string, body: string, subtitle?: string) => {
      notices.push({ title, body, subtitle })
    },
  }
  if (options.share) {
    // As the agent answers: an automatic report is skipped until the user
    // opts in, so only the reports the card asks for reach the mock.
    win.shareBugHQReport = async (payload: Record<string, unknown>) => {
      if (payload.consent === 'auto') return { success: false, skipped: true }
      shared.push(payload)
      return options.share
    }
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
    fetch: async () => new Response(JSON.stringify({ success: true, configured: options.configured ?? true })),
    navigator: { clipboard: { writeText: async (text: string) => { copied.push(text) } } },
  })
  return {
    notices,
    shared,
    copied,
    trackRemoval: win.trackRemoval as (
      options: { title: string, finished: string, target: string, verb?: string, trash?: boolean, total?: number },
      run: (advance: (done: number, meta?: { current?: string, freedBytes?: number }) => void) => Promise<Record<string, unknown>>,
    ) => Promise<Record<string, unknown>>,
    removalActivityPanel: win.removalActivityPanel as () => {
      entries: Array<Record<string, unknown>>
      init: () => void
      stop: () => void
      description: (entry: Record<string, unknown>) => string
      progressText: (entry: Record<string, unknown>) => string
      headline: (entry: Record<string, unknown>) => string
      askToShare: (id: number) => Promise<void>
      share: (id: number, always: boolean) => Promise<void>
      cancelShare: (id: number) => void
      copyDetails: (id: number) => Promise<void>
      issuePath: (issue: string) => string
      issueReason: (issue: string) => string
    },
  }
}

describe('removal activity and notifications', () => {
  it('tracks live item progress, freed bytes, and sends a native notification on completion', async () => {
    const { notices, trackRemoval, removalActivityPanel } = await loadRemovalPanel()
    const panel = removalActivityPanel()
    panel.init()

    let observedDescription = ''
    let observedProgress = ''

    await trackRemoval({
      title: 'Cleaning selected categories…',
      finished: 'Selected categories cleaned',
      target: 'Quick Clean',
      verb: 'cleaned',
      total: 4,
    }, async (advance) => {
      advance(3, { current: 'Xcode DerivedData', freedBytes: 1_500_000_000 })
      const running = panel.entries[0]
      observedDescription = panel.description(running)
      observedProgress = panel.progressText(running)
      return { succeeded: ['a', 'b', 'c', 'd'], freedBytes: 2_000_000_000 }
    })

    panel.stop()

    expect(observedDescription).toContain('Xcode DerivedData')
    expect(observedDescription).toContain('1.5 GB freed so far')
    expect(observedProgress).toContain('3 of 4 cleaned (75%)')
    expect(notices).toEqual([{
      title: 'Selected categories cleaned',
      body: '4 cleaned · 2 GB freed',
      subtitle: 'Quick Clean',
    }])
  })

  it('notifies when a removal fails so errors are never silent', async () => {
    const { notices, trackRemoval } = await loadRemovalPanel()

    await trackRemoval({
      title: 'Emptying the Trash…',
      finished: 'Trash emptied',
      target: 'Trash',
    }, async () => ({ success: false, error: 'Permission denied' }))

    expect(notices).toHaveLength(1)
    expect(notices[0].title).toBe('Removal couldn’t finish')
    expect(notices[0].body).toContain('Permission denied')
  })
})

describe('distinct destructive button styles', () => {
  it('gives Empty Trash a distinct color from Clean Selected in Quick Clean', async () => {
    const html = await Bun.file('resources/components/CleanupPanel.stx').text()
    const cleanBtn = html.match(/<button[^\n]*onclick='doCleanSelected\(\)'[^\n]*>/)?.[0] ?? ''
    const trashBtn = html.match(/<button[^\n]*onclick='doEmptyTrash\(\)'[^\n]*>/)?.[0] ?? ''
    expect(cleanBtn).toContain('btn-danger')
    expect(trashBtn).toContain('btn-warning')
    expect(trashBtn).not.toContain('btn-danger')
  })

  it('distinguishes recoverable Move to Trash from permanent Delete Permanently', async () => {
    for (const file of [
      'resources/components/LargeFilesPanel.stx',
      'resources/components/DuplicatesPanel.stx',
      'resources/components/UninstallPanel.stx',
    ]) {
      const html = await Bun.file(file).text()
      const trashBtns = html.match(/<button[^>]*@click="remove(?:Orphans)?\('trash'\)"[^>]*>/g) ?? []
      const permBtns = html.match(/<button[^>]*@click="remove(?:Orphans)?\('permanent'\)"[^>]*>/g) ?? []
      expect(trashBtns.length).toBeGreaterThan(0)
      expect(permBtns.length).toBeGreaterThan(0)
      for (const btn of trashBtns) {
        expect(btn).toContain('btn-warning')
        expect(btn).not.toContain('btn-danger')
      }
      for (const btn of permBtns) {
        expect(btn).toContain('btn-danger')
      }
    }
  })
})

describe('a cleanup that finishes with issues', () => {
  const quickClean = { title: 'Cleaning selected categories…', finished: 'Selected categories cleaned', target: 'Quick Clean', verb: 'cleaned', total: 77 }
  const partial = async () => ({
    succeeded: Array.from({ length: 71 }, (_, i) => i),
    failed: [
      { path: '/Users/someone/Library/Caches/com.apple.Safari', error: 'Operation not permitted' },
      { path: '/Users/someone/Library/Logs/DiagnosticReports', error: 'Resource busy' },
    ],
    freedBytes: 12_800_000_000,
  })

  async function finished(options: Parameters<typeof loadRemovalPanel>[0] = {}) {
    const loaded = await loadRemovalPanel(options)
    const panel = loaded.removalActivityPanel()
    panel.init()
    await loaded.trackRemoval(quickClean, partial)
    return { ...loaded, panel, entry: () => panel.entries[0] as Record<string, any> }
  }

  it('leads with what was freed and counts what was left, instead of a bare warning', async () => {
    const { panel, entry } = await finished()
    expect(entry().state).toBe('partial')
    expect(panel.headline(entry())).toBe('Quick Clean freed 12.8 GB')
    expect(panel.description(entry())).toBe('2 items were left in place. The list below says why.')
    expect(entry().stats).toEqual([
      { text: '12.8 GB freed', tone: 'good' },
      { text: '71 cleaned', tone: 'muted' },
      { text: '2 couldn’t be removed', tone: 'warn' },
    ])
  })

  it('shows each item as a home-relative path and its reason', async () => {
    const { panel, entry } = await finished()
    const issue = entry().issues[0]
    expect(panel.issuePath(issue)).toBe('~/Library/Caches/com.apple.Safari')
    expect(panel.issueReason(issue)).toBe('Operation not permitted')
  })

  it('copies the details without the username', async () => {
    const { panel, entry, copied } = await finished()
    await panel.copyDetails(entry().id)
    expect(copied[0]).toContain('- ~/Library/Logs/DiagnosticReports · Resource busy')
    expect(copied[0]).not.toContain('someone')
    expect(entry().copyState).toBe('copied')
  })

  it('asks for consent inside the card, then confirms the report was sent', async () => {
    const { panel, entry, shared } = await finished({ share: { success: true, configured: true, issueId: 'abcdef123456' } })
    await panel.askToShare(entry().id)
    expect(entry().reportState).toBe('confirming')
    await panel.share(entry().id, false)
    expect(shared).toHaveLength(1)
    expect(shared[0].consent).toBe('once')
    expect(entry().reportState).toBe('sent')
    expect(entry().reportMessage).toBe('Report sent. Thank you. Reference abcdef12.')
  })

  it('says why a report failed and offers a retry', async () => {
    const { panel, entry } = await finished({ share: { success: false, configured: true, error: 'HTTP 403' } })
    await panel.askToShare(entry().id)
    await panel.share(entry().id, false)
    expect(entry().reportState).toBe('error')
    expect(entry().reportMessage).toBe('Couldn’t send the report: HTTP 403')
  })

  it('tells the user when the report is saved for later', async () => {
    const { panel, entry } = await finished({ share: { success: true, configured: true, queued: true } })
    await panel.share(entry().id, true)
    expect(entry().reportMessage).toBe('Report saved. It will be sent when you’re back online.')
  })

  it('does not offer a report a build without a BugHQ key could never send', async () => {
    const { panel, entry, shared } = await finished({ configured: false, share: { success: false, configured: false } })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(entry().reportState).toBe('unavailable')
    expect(entry().reportMessage).toBe('')
    await panel.askToShare(entry().id)
    expect(entry().reportState).toBe('unavailable')
    expect(entry().reportMessage).toContain('Copy the details instead')
    expect(shared).toHaveLength(0)
  })

  it('lets the user back out of the consent prompt', async () => {
    const { panel, entry } = await finished({ share: { success: true } })
    await panel.askToShare(entry().id)
    panel.cancelShare(entry().id)
    expect(entry().reportState).toBe('idle')
  })
})
