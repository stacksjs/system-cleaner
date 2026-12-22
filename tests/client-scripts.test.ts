import { describe, expect, it } from 'bun:test'
import * as path from 'node:path'

/**
 * The bundled client scripts, and the tags that load them.
 *
 * `resources/scripts/*.ts` is bundled into `public/*.js` by
 * `scripts/build-client-scripts.ts`. The output is generated and gitignored, so
 * the two ends are joined by filename and nothing else checks that the join
 * holds: rename a source and the layout keeps a `<script src>` pointing at a
 * file nobody writes any more. That is a 404 in a window with no address bar
 * and no visible console — the menubar simply stays AppKit's default, which is
 * exactly what it looked like when it was broken for other reasons.
 */

const SOURCES = new Bun.Glob('resources/scripts/*.ts')
const MARKUP = new Bun.Glob('resources/**/*.stx')

/**
 * Scripts allowed to call `window.craft` directly, and why.
 *
 * The rule below exists because hand-rolled bridge calls reimplement, badly,
 * things `@stacksjs/desktop` already does. An exemption is only honest where
 * that is not the situation — where the package cannot do the job at all.
 *
 * `tray`: the status item's *title* is the feature, and `createSystemTray`
 * returns an instance with no way to set it. What it does expose is also
 * wrong against this Craft runtime — it sends `setTitle({ title })` and
 * `setMenu({ items })` where the bridge takes a bare string and a bare array,
 * which renders `[object Object]` in the menu bar and drops the menu with
 * `parseMenuJSON: root is not array`. Both reproduced against craft-runtime
 * with `--log-level debug`. Craft's own `CraftTrayAPI` typing agrees with the
 * bridge, not with the package.
 *
 * Remove this entry once the package is fixed upstream and `tray.ts` can go
 * back through it.
 */
const BRIDGE_EXEMPT = new Set(['tray'])

async function sourceNames(): Promise<string[]> {
  const names: string[] = []
  for await (const file of SOURCES.scan('.'))
    // path.basename, not split('/'): Bun.Glob yields backslash-separated
    // paths on Windows, where splitting on a forward slash returns the
    // whole path and every name becomes `resources\scripts\foo`.
    names.push(path.basename(file).replace(/\.ts$/, ''))
  return names.sort()
}

/** Every `/foo.js` a template asks the browser to load. */
async function referencedScripts(): Promise<Map<string, string>> {
  const refs = new Map<string, string>()
  for await (const file of MARKUP.scan('.')) {
    const source = await Bun.file(file).text()
    for (const match of source.matchAll(/<script[^>]*\bsrc=['"]\/([\w-]+)\.js['"]/g))
      refs.set(match[1], file)
  }
  return refs
}

describe('bundled client scripts', () => {
  it('builds one public/*.js per source, and the build ran', async () => {
    for (const name of await sourceNames())
      expect(await Bun.file(`public/${name}.js`).exists()).toBe(true)
  })

  it('is what the templates actually load', async () => {
    const refs = await referencedScripts()
    for (const name of await sourceNames()) {
      // A source nothing loads is dead weight that still passes every other
      // check in this repo.
      expect(refs.has(name)).toBe(true)
    }
  })

  it('every referenced script exists in public/', async () => {
    for (const [name, template] of await referencedScripts()) {
      const exists = await Bun.file(`public/${name}.js`).exists()
      expect(exists, `${template} loads /${name}.js, which nothing produces`).toBe(true)
    }
  })

  it('bundles the desktop package rather than reaching for window.craft by hand', async () => {
    // The point of the bundling step. Hand-rolled bridge calls are how these
    // files came to reimplement standardMenus, the dialog fallbacks and the
    // clipboard gesture workaround the package already had — each with its own
    // bugs, none shared with the other apps that hit the same problems.
    for (const name of await sourceNames()) {
      const source = await Bun.file(`resources/scripts/${name}.ts`).text()

      if (BRIDGE_EXEMPT.has(name))
        continue

      // Hand-rolling a bridge call is the fault; not needing the bridge is
      // not. A script that only talks to the agent over HTTP has nothing to
      // import, and requiring the import anyway would mean adding a fake use
      // of the package to satisfy a test.
      expect(source, `${name} reaches for the bridge directly`).not.toMatch(/window\.craft\b/)

      // `window.nativeConfirm` is native-dialog.ts, which does use the package.
      const usesNative = /showMessageBox|showOpenDialog|clipboard|notifications|(?<!window\.)native(?:Confirm|Alert)/.test(source)
      if (usesNative)
        expect(source, `${name} uses native APIs without the package`).toContain('@stacksjs/desktop/browser')
    }
  })

  it('emits plain scripts, since the layout loads them without type=module', async () => {
    // An ESM output would need `type="module"` on every tag and would defer
    // past the point the SPA router records which scripts have run.
    for (const name of await sourceNames()) {
      const built = await Bun.file(`public/${name}.js`).text()
      expect(built).not.toMatch(/^\s*(export|import)\s/m)
    }
  })
})

/**
 * Every script in `public/` has to parse.
 *
 * `updates-xdata.js` shipped with `await` inside two non-async methods. That is
 * a *parse* error, not a runtime one, so the entire file failed to evaluate,
 * `updatesXData` was never defined, and the Updates page rendered its title
 * over an empty body. Nothing in this repo would have caught it: these files
 * are not typechecked, not linted as modules, and not imported by any test.
 * The console said `updatesXData is not defined`, which points at the x-data
 * attribute rather than at the twelve-lines-earlier `await`.
 */
describe('public scripts parse', () => {
  it('every public/*.js is syntactically valid JavaScript', async () => {
    for await (const file of new Bun.Glob('public/*.js').scan('.')) {
      const source = await Bun.file(file).text()
      expect(() => {
        // eslint-disable-next-line no-new-func
        return new Function(source)
      }, `${file} does not parse`).not.toThrow()
    }
  })
})
