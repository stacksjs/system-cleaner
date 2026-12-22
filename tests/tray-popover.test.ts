import { describe, expect, it } from 'bun:test'
import f7 from '@iconify-json/f7/icons.json'

describe('native macOS tray popover', () => {
  it('uses only valid Framework7 icons in the tray template', async () => {
    const view = await Bun.file('resources/views/app/tray.stx').text()
    const icons = [...new Set(view.match(/i-f7-[a-z0-9-]+/g) || [])]
    expect(icons.length).toBeGreaterThan(5)

    const missing = icons.filter((cls) => {
      const name = cls.replace(/^i-f7-/, '')
      return !(f7.icons as Record<string, unknown>)[name]
    })
    expect(missing).toEqual([])
  })

  it('keeps semantic button controls, stat hooks, and keyboard shortcuts in tray.stx', async () => {
    const view = await Bun.file('resources/views/app/tray.stx').text()
    expect(view).toContain("data-stat='disk-free'")
    expect(view).toContain("data-stat='memory-used'")
    expect(view).toContain("data-stat='cpu'")
    expect(view).toContain("aria-label='Refresh stats'")
    expect(view).toContain("aria-label='Settings'")
    expect(view).toContain("class='tray-open'")
    expect(view).toContain("event.key === 'Escape'")
    expect(view).toContain("key === 'r'")
    expect(view).toContain("key === ','")
    expect(view).toContain("key === 'o'")
    // Metric tiles should be real buttons rather than role="button" sections.
    expect(view).not.toContain("role='button'")
  })

  it('supports macOS vibrancy, reduced transparency, high contrast, and native accent in tray layout', async () => {
    const layout = await Bun.file('resources/layouts/tray.stx').text()
    expect(layout).toContain('data-craft-native-sidebar')
    expect(layout).toContain("data-reduce-transparency='true'")
    expect(layout).toContain("data-increase-contrast='true'")
    expect(layout).toContain("data-native-accent='true'")
    expect(layout).toContain('user-select: none')
    expect(layout).toContain('cursor: default')
    expect(layout).toContain('.tray-quick-badge')
  })

  it('surfaces live reclaimable space and pending update badges and subscribes to single-instance focus events', async () => {
    const view = await Bun.file('resources/views/app/tray.stx').text()
    expect(view).toContain('data-tray-reclaimable')
    expect(view).toContain('data-tray-updates')
    expect(view).toContain('trayOpenUpdates()')

    const script = await Bun.file('resources/scripts/tray.ts').text()
    expect(script).toContain('systemcleaner:tray-reclaimable')
    expect(script).toContain('systemcleaner:tray-updates')
    expect(script).toContain("new EventSource('/__focus')")
  })
})
