import { expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as path from 'node:path'

/**
 * A patch names the exact version it was written for. Upgrade the package and
 * Bun leaves the patch out without failing, so what it fixed quietly comes back:
 * that is how a release build once lost the signature notifications depend on.
 *
 * After an upgrade, either carry the patch over or delete it if it is no longer
 * needed.
 */
const root = path.join(import.meta.dir, '..')
const read = (file: string) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'))
const patches = Object.entries<string>(read('package.json').patchedDependencies ?? {})

it.each(patches)('%s is the version installed', (dependency, patch) => {
  const at = dependency.lastIndexOf('@')
  expect(read(`node_modules/${dependency.slice(0, at)}/package.json`).version).toBe(dependency.slice(at + 1))
  expect(fs.existsSync(path.join(root, patch))).toBe(true)
})

it('signs the Craft runtime as the app, so macOS accepts its notifications', () => {
  const source = fs.readFileSync(path.join(root, 'node_modules/@stacksjs/actions/dist/build/dmg.js'), 'utf8')
  expect(source).toContain('target===join(macosDir,"craft-runtime")?bundleId')
})
