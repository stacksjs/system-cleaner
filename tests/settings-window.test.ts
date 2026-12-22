import { describe, expect, it } from 'bun:test'
import { runInNewContext } from 'node:vm'
import { Window } from 'very-happy-dom'
import { SECTIONS, SIDEBAR_SHORTCUTS } from '../resources/lib/sections'

/**
 * The Settings window is three files that have to agree with each other, and
 * nothing at build time makes them.
 *
 *   - `resources/components/SettingsSidebar.stx` declares the rows.
 *   - `resources/views/app/settings.stx` declares the panes.
 *   - `resources/scripts/settings-window.ts` wires the controls.
 *
 * A row whose pane does not exist selects nothing: the click lands, every pane
 * is hidden, and the window shows an empty column under a title that did not
 * change. A pane no row points at can never be reached at all. A switch nobody
 * handles moves under the cursor and forgets. All three look fine in review,
 * because each file is correct on its own.
 */

const SIDEBAR = 'resources/components/SettingsSidebar.stx'
const VIEW = 'resources/views/app/settings.stx'
const SCRIPT = 'resources/scripts/settings-window.ts'
const OPENER = 'resources/lib/app-windows.ts'
const LAYOUT = 'resources/layouts/settings.stx'

async function read(file: string): Promise<string> {
  return Bun.file(file).text()
}

/** Every value of an attribute, in source order. */
function attributeValues(source: string, attribute: string): string[] {
  const found: string[] = []
  // Both quote styles: the templates use single quotes, the script's selectors
  // use double.
  for (const match of source.matchAll(new RegExp(`${attribute}=['"]([^'"]+)['"]`, 'g')))
    found.push(match[1])
  return found
}

describe('the Settings window', () => {
  it('has a pane for every sidebar row, and a row for every pane', async () => {
    const sidebar = await read(SIDEBAR)
    const view = await read(VIEW)

    // The rows are declared in a server block as `{ id: 'general', … }`, and
    // the alert row points at one by `data-pane-link` in the markup.
    const rowIds = new Set<string>()
    for (const match of sidebar.matchAll(/\{ id: '([a-z-]+)'/g))
      rowIds.add(match[1])
    for (const value of attributeValues(sidebar, 'data-pane-link')) {
      // The `@foreach` writes `data-pane-link='{{ item.id }}'`; the ids it
      // interpolates are the ones already collected above.
      if (!value.includes('{{'))
        rowIds.add(value)
    }

    const paneIds = new Set(attributeValues(view, 'data-pane'))

    expect(rowIds.size).toBeGreaterThan(0)
    expect([...rowIds].filter(id => !paneIds.has(id))).toEqual([])
    expect([...paneIds].filter(id => !rowIds.has(id))).toEqual([])
  })

  it('gives every pane a title for the toolbar', async () => {
    const view = await read(VIEW)

    const untitled: string[] = []
    for (const match of view.matchAll(/data-pane='([a-z-]+)'([^>]*)>/g)) {
      if (!match[2].includes('data-pane-title='))
        untitled.push(match[1])
    }

    // Without one the toolbar falls back to the pane's id, which is a
    // lowercase slug where a person expects a name.
    expect(untitled).toEqual([])
  })

  it('handles every switch and select the panes declare', async () => {
    const view = await read(VIEW)
    // The plain-boolean defaults live in the module the rest of the app reads
    // them from, so they count as handled from there.
    const script = `${await read(SCRIPT)}\n${await read('resources/lib/preferences.ts')}`

    // Either as a branch of its own (`id === 'scheduleEnabled'`) or as a key of
    // `PREF_DEFAULTS`, which is the plain-boolean case.
    const handled = (id: string) => script.includes(`'${id}'`) || new RegExp(`^\\s{2}${id}:`, 'm').test(script)

    const unhandled = attributeValues(view, 'data-switch')
      // `analytics` is deliberately inert — the row exists to say there is no
      // analytics, and the control is disabled in the markup.
      .filter(id => id !== 'analytics')
      .filter(id => !handled(id))

    expect(unhandled).toEqual([])

    const unhandledSelects = attributeValues(view, 'data-select')
      .filter(id => !script.includes(`'${id}'`))

    expect(unhandledSelects).toEqual([])
  })

  it('reaches an endpoint for every button that claims to do something', async () => {
    const view = await read(VIEW)
    const script = await read(SCRIPT)

    const unhandled = attributeValues(view, 'data-action')
      .filter(action => !script.includes(`'${action}'`))

    expect(unhandled).toEqual([])
  })

  it('asks for a material behind the whole view, not behind a leading strip', async () => {
    const opener = await read(OPENER)

    // Craft's sidebar-span material is pinned to `NSAppearanceNameVibrantLight`
    // and washed with a fixed light tint, so a Settings window that asked for
    // it would keep a pale sidebar in dark mode. The window span carries no
    // colour, which leaves both surfaces to the page's own tokens.
    expect(opener).toContain('webWindowMaterial: true')
    expect(opener).not.toContain('webSidebarMaterial:')
  })

  it('opens on the store the main window writes to', async () => {
    const opener = await read(OPENER)

    // Craft's default is an ephemeral website data store *per window*. Without
    // this the Settings window's preferences land somewhere only it can read
    // and are gone at the next launch — and nothing reports it, because
    // nothing failed.
    expect(opener).toContain('persistentStorage: true')
  })

  it('draws its own history row, so Craft does not draw a second one', async () => {
    const opener = await read(OPENER)
    const layout = await read(LAYOUT)

    // Craft puts a sidebar toggle and two history arrows beside the window
    // buttons on any window with a web material. This one has its own pair in
    // the detail pane's toolbar, and two pairs in one window mean two
    // different things by the same glyph.
    expect(opener).toContain('chromeControls: false')
    expect(layout).toContain('data-history-back')
  })

  it('opens under a name, so a second Cmd+, does not open a second window', async () => {
    const opener = await read(OPENER)

    // Craft keys "is this window already open?" on the name. Without one the
    // runtime has nothing to match against and every Cmd+, builds another
    // Settings window behind the last.
    expect(opener).toContain('name: SETTINGS_WINDOW')
    expect(opener).toMatch(/const SETTINGS_WINDOW = '[a-z-]+'/)
  })

  it('displays General before scripts run and starts update discovery only on first visit', async () => {
    const view = await read(VIEW)
    expect(view).toMatch(/data-pane='general'[^>]*data-active/)
    expect(view).toContain('updatesXData(true)')

    const events = new EventTarget()
    const calls: string[] = []
    const globals = {
      window: {},
      document: {
        addEventListener: events.addEventListener.bind(events),
      },
    }
    runInNewContext(await read('public/updates-xdata.js'), globals)
    const factory = (globals.window as { updatesXData: (lazy: boolean) => { init: () => void } }).updatesXData
    const state = Object.assign(factory(true), {
      loadUpdates: () => calls.push('updates'),
    })
    state.init()
    expect(calls).toEqual([])
    events.dispatchEvent(new Event('systemcleaner:settings-software-update'))
    events.dispatchEvent(new Event('systemcleaner:settings-software-update'))
    expect(calls).toEqual(['updates'])
  })

  it('assigns a command number to every sidebar link in visual order', async () => {
    const sidebar = await read('resources/components/AppRail.stx')
    expect(sidebar.indexOf('data-open-settings')).toBeLessThan(sidebar.indexOf('class="rail-disk"'))
    expect(SIDEBAR_SHORTCUTS.map(({ href }) => href)).toEqual([
      ...SECTIONS.map(({ href }) => href), '/app/activity', '/app/settings', '/app/disk',
    ])
    expect(SIDEBAR_SHORTCUTS.map(({ key }) => key)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9'])
  })

  it('never reintroduces the modal it replaced', async () => {
    // The sheet is gone from `layouts/app.stx`; a stray reference to it would
    // be a component that no longer exists, which STX renders as nothing at
    // all rather than as an error.
    const appLayout = await read('resources/layouts/app.stx')
    expect(appLayout).not.toContain('<SettingsPanel')
    expect(appLayout).not.toContain('settings-scrim')
  })

  it('matches macOS System Settings chrome, controls, full-text search, and button styling', async () => {
    const layout = await read(LAYOUT)
    const sidebar = await read(SIDEBAR)
    const view = await read(VIEW)
    const script = await read(SCRIPT)

    // macOS System Settings proportions & scroll-reactive toolbar hairline.
    expect(layout).toContain('width: 226px;')
    expect(layout).toContain('height: max(52px, var(--chrome-band));')
    expect(layout).toContain('.set-detail-pane[data-scrolled] .set-toolbar')
    expect(layout).toContain('.set-card-row + .set-card-row::before')

    // Clean sidebar without marketing blurb, with account shortcut and setting search results.
    expect(sidebar).not.toContain('set-notice')
    expect(sidebar).toContain("data-account data-pane-link='about'")
    expect(sidebar).toContain('data-search-results')

    // Miniature Light/Dark/Auto desktop previews, macOS pop-up buttons, About hero, and no broken button class.
    expect(view).toContain("class='set-appearance-picker'")
    expect(view).toContain("class='set-select-wrap'")
    expect(view).toContain('i-f7-chevron-up-chevron-down')
    expect(view).toContain("class='set-about-hero'")
    expect(view).toContain('<BrandMark')
    expect(view).not.toContain("class='set-button'")

    // Full-text setting search with highlight and macOS Back/Forward shortcuts.
    expect(script).toContain('buildSettingIndex')
    expect(script).toContain('revealSetting')
    expect(script).toContain("event.key === '['")
    expect(script).toContain("event.key === ']'")
  })
})

type Reply = Record<string, unknown> | undefined

/** The real script against the real panes, with the agent answering from `replies`. */
async function openSettings(replies: Record<string, Reply | ((body: any) => Reply)>, stored: Record<string, string> = {}, startsAtLogin = false) {
  const win = new Window({ url: 'http://localhost/app/settings' }) as any
  const doc = win.document
  const markup = await read(VIEW)
  doc.body.innerHTML = markup.slice(markup.indexOf('<section'), markup.lastIndexOf('</section>') + 10)

  const calls: Array<{ path: string, body: any }> = []
  const store = new Map(Object.entries(stored))
  const login = { enabled: startsAtLogin, stuck: false }
  win.craft = {
    autoLaunch: {
      isEnabled: async () => login.enabled,
      disable: async () => {
        if (!login.stuck) login.enabled = false
        return !login.stuck
      },
    },
  }
  win.nativeConfirm = async () => true
  win.nativeChooseFolder = async () => '/Users/me/Photos'

  const built = await Bun.build({ entrypoints: [SCRIPT], target: 'browser', format: 'iife' })
  const isElement = { [Symbol.hasInstance]: (value: any) => value?.nodeType === 1 }
  const isSelect = { [Symbol.hasInstance]: (value: any) => value?.tagName === 'SELECT' }
  const scope: Record<string, unknown> = {
    window: win,
    document: doc,
    location: { search: '' },
    Element: isElement,
    HTMLElement: isElement,
    HTMLSelectElement: isSelect,
    BroadcastChannel: undefined,
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    requestAnimationFrame: (run: () => void) => run(),
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    },
    fetch: async (url: string, init: { body: string }) => {
      const path = url.replace('/api', '')
      const body = JSON.parse(init.body || '{}')
      calls.push({ path, body })
      const reply = replies[path]
      const answer = typeof reply === 'function' ? reply(body) : reply
      if (!answer) throw new Error('offline')
      return Response.json(answer)
    },
  }
  win.setInterval = () => 0
  win.requestIdleCallback = () => 0
  // eslint-disable-next-line no-new-func
  new Function(...Object.keys(scope), await built.outputs[0].text())(...Object.values(scope))

  return {
    doc,
    calls,
    store,
    login,
    text: (id: string) => doc.querySelector(`[data-value='${id}']`).textContent as string,
    press: async (selector: string) => {
      doc.querySelector(selector).dispatchEvent(new win.MouseEvent('click', { bubbles: true }))
      await Bun.sleep(20)
    },
  }
}

const SAVED_SCHEDULE = {
  success: true,
  spec: { enabled: true, frequency: 'daily', hour: 5, minute: 30, weekday: 2, day: 1 },
  targetIds: ['npm-cache'],
  includePrivacy: true,
  emptyTrash: true,
  installed: true,
}

describe('Restore default settings', () => {
  const stored = {
    'systemcleaner-appearance': JSON.stringify({ colorMode: 'dark' }),
    'systemcleaner-preferences': JSON.stringify({ confirmDeletes: false, menuBarStat: 'cpu' }),
  }

  it('resets the theme, the login item and the schedule along with the switches', async () => {
    const page = await openSettings({
      '/schedule': SAVED_SCHEDULE,
      '/schedule-save': body => ({ success: true, ...body, installed: false }),
      '/app-preferences-save': body => ({ success: true, ...body }),
    }, stored, true)
    await page.press(`[data-action='resetPrefs']`)

    expect(page.login.enabled).toBe(false)
    expect(JSON.parse(page.store.get('systemcleaner-appearance')!).colorMode).toBe('system')
    expect(JSON.parse(page.store.get('systemcleaner-preferences')!)).toEqual({})
    // The time and the folders belong to the Schedule screen, so they are sent back as they were.
    expect(page.calls.find(call => call.path === '/schedule-save')?.body).toEqual({
      spec: { enabled: false, frequency: 'weekly', hour: 5, minute: 30, weekday: 2, day: 1 },
      targetIds: ['npm-cache'],
      includePrivacy: false,
      emptyTrash: false,
    })
    expect(page.calls.find(call => call.path === '/app-preferences-save')?.body).toEqual({ recordHistory: true, shareBugReports: false, historyDays: 0 })
    expect(page.text('resetError')).toBe('')
  })

  it('says which settings could not be put back, and why', async () => {
    const page = await openSettings({
      '/schedule': SAVED_SCHEDULE,
      '/schedule-save': { success: false, error: 'launchd refused.' },
      '/app-preferences-save': body => ({ success: true, ...body }),
    }, stored, true)
    page.login.stuck = true
    await page.press(`[data-action='resetPrefs']`)

    expect(page.text('resetError')).toContain('launchd refused.')
    expect(page.text('resetError')).toContain('Open at login could not be turned off')
  })

  it('does not save a schedule that is already at its defaults', async () => {
    const page = await openSettings({
      '/schedule': { success: true, spec: { enabled: false, frequency: 'weekly' }, targetIds: [], installed: false },
      '/app-preferences-save': body => ({ success: true, ...body }),
    })
    await page.press(`[data-action='resetPrefs']`)
    expect(page.calls.some(call => call.path === '/schedule-save')).toBe(false)
    expect(page.text('resetError')).toBe('')
  })
})

describe('protected folders in Settings', () => {
  const opened = { 'systemcleaner-settings-pane': 'cleaning' }

  it('does not show a list that failed to load as an empty one', async () => {
    const page = await openSettings({ '/protected-paths': { success: false, error: 'The database is locked.' } }, opened)
    await Bun.sleep(20)
    expect(page.text('protectedCount')).toBe('-')
    expect(page.text('protectedError')).toContain('The database is locked.')
  })

  it('shows the reason when a folder cannot be added or removed', async () => {
    const page = await openSettings({
      '/protected-paths': { success: true, paths: [{ path: '/Users/me/Work' }] },
      '/protect-path': { success: false, error: 'Path must be absolute' },
    }, opened)
    await Bun.sleep(20)
    expect(page.text('protectedCount')).toBe('1')

    await page.press(`[data-action='addProtectedPath']`)
    expect(page.text('protectedError')).toBe('/Users/me/Photos is not protected. Path must be absolute')

    // No answer at all, as when the agent has stopped.
    await page.press('.set-protected-item button:last-child')
    expect(page.text('protectedError')).toBe('/Users/me/Work is still protected. Try again.')
    expect(page.text('protectedCount')).toBe('1')
  })
})

describe('a switch that could not be saved', () => {
  it('goes back and says why, for activity history', async () => {
    const page = await openSettings({
      '/app-preferences': { success: true, recordHistory: true, shareBugReports: false, historyDays: 0 },
      '/app-preferences-save': { success: false, error: 'database is locked' },
    })
    await page.press(`[data-switch='recordHistory']`)
    expect(page.text('preferencesError')).toContain('database is locked')
    expect(page.doc.querySelector(`[data-switch='recordHistory']`).getAttribute('aria-checked')).toBe('true')
  })

  it('goes back and says why, for the login item', async () => {
    const page = await openSettings({}, {}, true)
    await page.press(`[data-pane-target='general'], [data-switch='autoCheckUpdates']`)
    page.login.stuck = true
    await page.press(`[data-switch='openAtLogin']`)
    expect(page.text('loginError')).toContain('could not be turned off')
    page.login.stuck = false
    await page.press(`[data-switch='openAtLogin']`)
    expect(page.text('loginError')).toBe('')
  })
})
