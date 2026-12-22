import { describe, expect, it } from 'bun:test'
import { Window } from 'very-happy-dom'

/**
 * The keyboard layer in `resources/scripts/native-interactions.ts`, driven
 * through the built bundle and the real sheet markup from the app layout.
 *
 * Two failures this pins down. ⌘⌫ pressed with the palette or the shortcuts
 * sheet open used to reach the delete button on the screen behind it. And the
 * arrow keys used to be taken from anywhere on the page, so a long list could
 * not be scrolled, while the row they moved to never had focus and VoiceOver
 * stayed silent.
 */

const ROWS = `
  <button id="outside">Rescan</button>
  <button id="delete" data-native-delete-action>Delete</button>
  <input id="search" type="search">
  <table><tbody>
    <tr id="r1" data-native-path="/tmp/1"><td><input type="checkbox" id="c1"><button id="b1">Reveal</button></td></tr>
    <tr id="r2" data-native-path="/tmp/2"><td><input type="checkbox" id="c2"><button id="b2">Reveal</button></td></tr>
    <tr id="r3" data-native-path="/tmp/3"><td><input type="checkbox" id="c3"><button id="b3">Reveal</button></td></tr>
  </tbody></table>`

async function load() {
  const layout = await Bun.file('resources/layouts/app.stx').text()
  const sheets = layout.slice(layout.indexOf(`<div class='native-sheet-backdrop' data-native-palette-backdrop`), layout.indexOf('@else', layout.indexOf('data-native-shortcuts-grid></div>')))

  const win = new Window({ url: 'http://localhost/app/large-files' }) as any
  const doc = win.document
  doc.body.innerHTML = `<div class="app-body"><div class="app-column" id="behind"><main>${ROWS}</main></div>${sheets}</div>`
  win.craft = { window: {} }

  // very-happy-dom's elements are not instances of the window's own classes.
  const isElement = { [Symbol.hasInstance]: (value: any) => value?.nodeType === 1 }
  const proto = Object.getPrototypeOf(doc.getElementById('r1'))
  if (typeof proto.scrollIntoView !== 'function') proto.scrollIntoView = () => {}
  // Its `closest` also misses comma-separated selector lists.
  proto.closest = function (selector: string) {
    const parts = selector.split(',').map(part => part.trim())
    for (let el = this; el?.nodeType === 1; el = el.parentNode) {
      if (parts.some(part => el.matches(part))) return el
    }
    return null
  }

  const source = await Bun.file('public/native-interactions.js').text()
  // eslint-disable-next-line no-new-func
  new Function('window', 'document', 'navigator', 'location', 'history', 'localStorage', 'Element', 'HTMLElement', 'HTMLInputElement', 'CustomEvent', 'Event', 'fetch', 'BroadcastChannel', source)(
    win, doc, { userAgent: 'test' }, win.location, { back() {}, forward() {} }, { getItem: () => null, setItem() {} },
    isElement, isElement, { [Symbol.hasInstance]: (value: any) => value?.tagName === 'INPUT' },
    win.CustomEvent, win.Event, async () => Response.json({}),
    class {
      postMessage() {}
      close() {}
      addEventListener() {}
    },
  )

  const byId = (id: string) => doc.getElementById(id)
  /** Press a key on whatever has focus; false when the default was prevented. */
  const press = (key: string, init: Record<string, unknown> = {}): boolean =>
    (doc.activeElement ?? doc.body).dispatchEvent(new win.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }))
  const deleted: string[] = []
  byId('delete').addEventListener('click', () => deleted.push('delete'))

  return {
    win,
    doc,
    byId,
    press,
    deleted,
    focused: () => doc.activeElement?.id,
    palette: doc.querySelector('[data-native-palette-backdrop]'),
    input: doc.querySelector('[data-native-palette-input]'),
    list: doc.querySelector('[data-native-palette-list]'),
    shortcuts: doc.querySelector('[data-native-shortcuts-backdrop]'),
    done: doc.querySelector('[data-native-shortcuts-close]'),
    grid: doc.querySelector('[data-native-shortcuts-grid]'),
  }
}

describe('command palette and shortcuts sheet', () => {
  it('sends ⌘⌫ to the screen only while no sheet is open', async () => {
    const { win, byId, press, deleted, palette, shortcuts } = await load()
    // Disk Usage listens on the window, past anything the document stops.
    const seen: string[] = []
    win.addEventListener('keydown', (event: KeyboardEvent) => seen.push(event.key))

    byId('outside').focus()
    press('Backspace', { metaKey: true })
    expect(deleted).toEqual(['delete'])

    seen.length = 0
    for (const [open, sheet] of [['/', shortcuts], ['k', palette]] as const) {
      press(open, { metaKey: true })
      expect(sheet.hidden).toBe(false)
      seen.length = 0
      press('Backspace', { metaKey: true })
      press('Backspace', { metaKey: true, shiftKey: true })
      press('a', { metaKey: true })
      expect(deleted).toEqual(['delete'])
      expect(seen).toEqual([])
      press('Escape')
      expect(sheet.hidden).toBe(true)
    }

    press('Backspace', { metaKey: true })
    expect(deleted).toEqual(['delete', 'delete'])
  })

  it('makes the screen behind inert and gives focus back on close', async () => {
    const { byId, press, focused, doc, input, palette } = await load()
    byId('b2').focus()
    press('k', { metaKey: true })
    expect(palette.getAttribute('role')).toBe('dialog')
    expect(palette.getAttribute('aria-modal')).toBe('true')
    expect(palette.hasAttribute('inert')).toBe(false)
    expect(byId('behind').hasAttribute('inert')).toBe(true)
    expect(doc.activeElement).toBe(input)

    press('Escape')
    expect(byId('behind').hasAttribute('inert')).toBe(false)
    expect(focused()).toBe('b2')
  })

  it('returns focus to the original control after switching between the sheets', async () => {
    const { byId, press, focused, palette, shortcuts } = await load()
    byId('b2').focus()
    press('k', { metaKey: true })
    press('/', { metaKey: true })
    expect([palette.hidden, shortcuts.hidden]).toEqual([true, false])
    press('/', { metaKey: true })
    expect(shortcuts.hidden).toBe(true)
    expect(byId('behind').hasAttribute('inert')).toBe(false)
    expect(focused()).toBe('b2')
  })

  it('keeps Tab inside the open sheet', async () => {
    const { byId, press, doc, input, done, grid } = await load()
    byId('outside').focus()
    press('k', { metaKey: true })
    expect(press('Tab')).toBe(false)
    expect(doc.activeElement).toBe(input)
    press('Escape')

    press('/', { metaKey: true })
    expect(doc.activeElement).toBe(done)
    press('Tab')
    expect(doc.activeElement).toBe(grid)
    press('Tab')
    expect(doc.activeElement).toBe(done)
    press('Tab', { shiftKey: true })
    expect(doc.activeElement).toBe(grid)
  })

  it('is a combobox whose active descendant follows the arrows', async () => {
    const { win, doc, byId, press, input, list } = await load()
    byId('outside').focus()
    press('k', { metaKey: true })
    const active = () => doc.getElementById(input.getAttribute('aria-activedescendant'))
    expect(input.getAttribute('role')).toBe('combobox')
    expect(input.getAttribute('aria-expanded')).toBe('true')
    expect(input.getAttribute('aria-controls')).toBe(list.id)
    expect(list.getAttribute('role')).toBe('listbox')
    expect(active()).toBe(list.children[0])

    press('ArrowDown')
    expect(active()).toBe(list.children[1])
    expect(active().getAttribute('aria-selected')).toBe('true')
    expect(list.querySelectorAll('[aria-selected="true"]')).toHaveLength(1)
    expect(doc.activeElement).toBe(input)

    input.value = 'zzzz-no-match'
    input.dispatchEvent(new win.Event('input', { bubbles: true }))
    expect(active().getAttribute('aria-disabled')).toBe('true')
    expect(active().textContent).toContain('No matching')

    press('Escape')
    expect(input.getAttribute('aria-expanded')).toBe('false')
    expect(input.hasAttribute('aria-activedescendant')).toBe(false)
  })
})

describe('arrow keys in a file list', () => {
  it('leave the page alone unless focus is already in the list', async () => {
    const { byId, press, doc } = await load()
    expect(press('ArrowDown'), 'nothing focused: the page scrolls').toBe(true)
    byId('outside').focus()
    expect(press('ArrowDown')).toBe(true)
    byId('search').focus()
    expect(press('ArrowDown')).toBe(true)
    expect(doc.querySelector('[data-native-focused]')).toBeNull()
  })

  it('move real focus from row to row, with one Tab stop in the list', async () => {
    const { byId, press, focused, doc } = await load()
    const stops = () => ['r1', 'r2', 'r3'].filter(id => byId(id).getAttribute('tabindex') === '0')

    byId('outside').focus()
    press('Tab')
    expect(stops(), 'Tab finds the first row').toEqual(['r1'])

    byId('r1').focus()
    expect(press('ArrowDown')).toBe(false)
    expect(focused()).toBe('r2')
    expect(stops()).toEqual(['r2'])
    expect(doc.querySelectorAll('[data-native-focused]')).toHaveLength(1)
    expect(byId('r2').hasAttribute('data-native-focused')).toBe(true)

    press('ArrowUp')
    expect(focused()).toBe('r1')
    byId('outside').focus()
    expect(doc.querySelector('[data-native-focused]'), 'the highlight leaves with focus').toBeNull()
  })

  it('step from a control inside a row, and Enter there is left to the control', async () => {
    const { byId, press, focused } = await load()
    byId('b1').focus()
    expect(press('Enter')).toBe(true)
    byId('c1').focus()
    press('ArrowDown')
    expect(focused()).toBe('r2')
    let clicks = 0
    byId('c2').addEventListener('click', () => clicks++)
    expect(press('Enter')).toBe(false)
    expect(clicks).toBe(1)
  })
})

describe('similar images keyboard handling', () => {
  it('handles Enter and Space on the figure itself, never on Reveal inside it', async () => {
    const source = await Bun.file('resources/components/SimilarImagesPanel.stx').text()
    const figure = source.match(/<figure class='si-shot'[\s\S]*?:title='file\.path'>/)?.[0] ?? ''
    const handlers = Array.from(figure.matchAll(/@keydown([.\w]*)='([^']*)'/g), m => ({ modifiers: m[1].split('.').filter(Boolean), code: m[2] }))
    expect(handlers.map(h => h.modifiers.find(m => m === 'enter' || m === 'space')).sort()).toEqual(['enter', 'space'])
    for (const handler of handlers) {
      expect(handler.modifiers, 'a key on Reveal bubbles up to the figure').toContain('self')
      expect(handler.code).toContain('toggle(group, file)')
    }

    const space = handlers.find(h => h.modifiers.includes('space'))!
    const run = (keeper: boolean) => {
      const calls: string[] = []
      // eslint-disable-next-line no-new-func
      new Function('isKeeper', 'toggle', '$event', 'group', 'file', space.code)(() => keeper, () => calls.push('toggle'), { preventDefault: () => calls.push('prevent') }, {}, {})
      return calls
    }
    expect(run(false)).toEqual(['prevent', 'toggle'])
    expect(run(true), 'Space on the kept photo stays with Quick Look').toEqual([])
  })
})

describe('names and states for assistive technology', () => {
  const screens = new Bun.Glob('resources/{components,views}/**/*.stx')

  /** Opening tags of one element, attribute values with `>` in them included. */
  function openingTags(source: string, name: string): Array<{ tag: string, index: number }> {
    return Array.from(source.matchAll(new RegExp(`<${name}\\b(?:"[^"]*"|'[^']*'|[^'">])*>`, 'g')), m => ({ tag: m[0], index: m.index }))
  }

  it('labels every checkbox, and names the row on the ones inside a loop', async () => {
    const offenders: string[] = []
    let checked = 0
    for await (const file of screens.scan('.')) {
      const source = await Bun.file(file).text()
      for (const { tag, index } of openingTags(source, 'input')) {
        if (!/type=['"]checkbox['"]/.test(tag)) continue
        checked++
        const before = source.slice(0, index)
        const inLabel = before.lastIndexOf('<label') > before.lastIndexOf('</label>')
        const inTableBody = before.lastIndexOf('<tbody') > before.lastIndexOf('</tbody>')
        // The application bundle is the one fixed row, so its label is fixed.
        const named = inTableBody && !tag.includes('Select the application bundle')
          ? /\s:aria-label=/.test(tag)
          : inLabel || /\s:?aria-label=/.test(tag)
        if (!named) offenders.push(`${file}: ${tag.replace(/\s+/g, ' ').slice(0, 120)}`)
      }
    }
    expect(offenders).toEqual([])
    expect(checked).toBeGreaterThan(20)
  })

  it('states on every filter button whether it is the active one', async () => {
    const offenders: string[] = []
    let checked = 0
    for await (const file of screens.scan('.')) {
      const source = await Bun.file(file).text()
      for (const { tag } of openingTags(source, 'button')) {
        if (!/:class=(["']).*?(?:btn-active|\bactive\b)/.test(tag)) continue
        checked++
        if (!/\s:aria-(?:pressed|selected|checked|current)=/.test(tag)) offenders.push(`${file}: ${tag.slice(0, 120)}`)
      }
    }
    expect(offenders).toEqual([])
    expect(checked).toBeGreaterThan(20)
  })
})
