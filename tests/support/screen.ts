/**
 * Runs an app screen's own logic outside a browser.
 *
 * The `x-data` object and the script block are taken from the template as
 * shipped, so a test exercises the code that ships rather than a copy of it.
 */

import { extraCopyBytes } from '../../resources/lib/duplicate-totals'
import * as pageHelpers from '../../resources/lib/page-helpers'

type State = Record<string, any>

/** What `/page-helpers.js` puts on the page, with requests going to the test's `fetch`. */
function helpers(request?: typeof fetch): State {
  const { postJson } = pageHelpers
  return { ...pageHelpers, extraCopyBytes, postJson: (endpoint: string, data?: unknown, options = {}) => postJson(endpoint, data, { request, ...options }) }
}

function between(source: string, start: string, end: string): string {
  const from = source.indexOf(start)
  if (from === -1) throw new Error(`No ${start} in the template`)
  return source.slice(from + start.length, source.indexOf(end, from + start.length))
}

export async function template(name: string): Promise<string> {
  return await Bun.file(new URL(`../../resources/views/app/${name}.stx`, import.meta.url)).text()
}

/** The screen's state, with `globals` standing in for what the page provides. */
export async function screenState(name: string, globals: State = {}): Promise<State> {
  const flattened = between(await template(name), 'x-data="', '">').split('\n').map(line => line.trim()).join(' ')
  const request = globals.fetch ?? (async () => Response.json({}))
  const scope: State = { window: {}, document: { querySelector: () => null }, fetch: request, ...helpers(request), ...globals }
  // eslint-disable-next-line no-new-func
  return new Function(...Object.keys(scope), `return (${flattened})`)(...Object.values(scope)) as State
}

/** Load the screen's script block against `state`; returns the page's window. */
export async function screenScript(name: string, state: State, page: State): Promise<State> {
  const source = await template(name)
  const script = between(source.slice(source.lastIndexOf('<script data-stx-scoped>')), '<script data-stx-scoped>', '</script>')
  page.addEventListener ??= () => {}
  const element = Object.assign(page.element ?? {}, {
    __stx_state: state,
    __stx_execute(statement: string) {
      // eslint-disable-next-line no-new-func
      new Function('state', 'window', `with (state) { ${statement.replace(/\b(pruneSelection|markCleaning\w*|clearCleaning\w*)\(/g, 'state.$1(')} }`)(state, page)
    },
  })
  const scope: State = { window: page, document: page.document ?? { querySelector: () => element, getElementById: () => element, addEventListener() {} }, fetch: page.fetch, ...helpers(page.fetch), trackRemoval: page.trackRemoval }
  // eslint-disable-next-line no-new-func
  new Function(...Object.keys(scope), script)(...Object.values(scope))
  return page
}
