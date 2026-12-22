import { describe, expect, it } from 'bun:test'
import { Window } from 'very-happy-dom'
import { formatSize } from '../resources/lib/page-helpers'

/**
 * Disk Usage's inspector carries the delete buttons, so what it names must not
 * change on the way to them. Pointing previews; only a click selects.
 */
const file = (path: string, sizeBytes: number) => ({ name: path.split('/').pop(), path, sizeBytes, isDirectory: false, children: [] })
const folder = (path: string, children: any[]) => ({ name: path.split('/').pop(), path, isDirectory: true, children, sizeBytes: children.reduce((n, c) => n + c.sizeBytes, 0) })

async function load() {
  const win = new Window({ url: 'http://localhost/app/disk' }) as any
  const doc = win.document
  doc.body.innerHTML = '<div class="disk-layout" data-stx-scope="disk"><div id="segments-group"></div></div>'
  const layout = doc.querySelector('.disk-layout')

  // Every field the panel patches has to exist before `with` can assign it.
  const state: Record<string, any> = new Proxy({ diskView: 'storage', protectedPaths: [] }, { has: (_t, key) => key !== 'window' && key !== Symbol.unscopables })
  layout.__stx_execute = (statement: string) => {
    // eslint-disable-next-line no-new-func
    new Function('state', 'window', `with (state) { ${statement} }`)(state, win)
  }
  win.stx = { _scopes: { disk: state } }
  win.formatSize = formatSize
  win.renderDiskChart = (group: any, segments: any[]) => {
    group.innerHTML = segments.map(segment => `<i class="segment" data-idx="${segment.idx}"></i>`).join('')
  }
  const tree = folder('/r', [folder('/r/big', [file('/r/big/inner', 60)]), file('/r/small', 40)])
  win.scanSessions = {
    subscribe(_kind: string, render: (session: any) => void) {
      render({ id: 's1', status: 'completed', parameters: { path: '/r' }, progress: { scanned: 3, path: '' }, result: { success: true, tree } })
      return () => {}
    },
  }

  const source = await Bun.file('public/disk-panel.js').text()
  // eslint-disable-next-line no-new-func
  new Function('window', 'document', 'fetch', 'setInterval', source)(win, doc, async () => Response.json({ success: true, paths: [], removed: [], revision: 0 }), () => 0)
  win.diskPanelMount()

  const segment = (path: string) => {
    const index = state.topItems.find((item: any) => item.fullPath === path).idx
    return doc.querySelector(`.segment[data-idx="${index}"]`)
  }
  const fire = (target: any, type: string) => target.dispatchEvent(new win.MouseEvent(type, { bubbles: true }))
  return { state, segment, fire, layout }
}

describe('Disk Usage inspector', () => {
  it('keeps the selected item while the pointer crosses others', async () => {
    const { state, segment, fire, layout } = await load()
    expect(state.hovered).toBeNull()

    fire(segment('/r/small'), 'click')
    expect(state.hovered.fullPath).toBe('/r/small')

    fire(segment('/r/big'), 'mouseover')
    expect(state.preview.fullPath).toBe('/r/big')
    expect(state.hovered.fullPath).toBe('/r/small')

    layout.dispatchEvent(new (layout.ownerDocument.defaultView as any).MouseEvent('mouseleave'))
    expect(state.preview).toBeNull()
    expect(state.hovered.fullPath).toBe('/r/small')
  })

  it('describes an opened folder by where it was picked from', async () => {
    const { state, segment, fire } = await load()
    fire(segment('/r/big'), 'click')
    expect(state.rootName).toBe('big')
    expect(state.hovered).toMatchObject({ fullPath: '/r/big', within: 'r', percent: '60.0', openable: false })
  })
})
