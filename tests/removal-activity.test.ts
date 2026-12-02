import { describe, expect, it } from 'bun:test'
import { runInNewContext } from 'node:vm'

async function loadRemovalPanel() {
  const notices: Array<{ title: string, body: string, subtitle?: string }> = []
  const win: Record<string, unknown> = {
    notifyCleanup: async (title: string, body: string, subtitle?: string) => {
      notices.push({ title, body, subtitle })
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
  })
  return {
    notices,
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
