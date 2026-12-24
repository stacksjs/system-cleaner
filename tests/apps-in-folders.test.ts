import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { applicationBundles, listApplicationEntries } from '../packages/core/src'

let dir = ''
beforeAll(() => { dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sc-apps-'))) })
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

const make = (...parts: string[]) => fs.mkdirSync(path.join(dir, ...parts), { recursive: true })

describe('installed apps', () => {
  it('finds the ones a suite keeps in its own folder', () => {
    make('Apps/One.app/Contents')
    make('Apps/Adobe Suite/Two.app/Contents/Helper.app')
    make('Apps/Chrome Apps.localized/Web.app')
    const root = path.join(dir, 'Apps')
    expect(applicationBundles([root]).toSorted()).toEqual([path.join(root, 'Adobe Suite/Two.app'), path.join(root, 'One.app')])
    expect(listApplicationEntries([root]).map(app => app.name).toSorted()).toEqual(['One', 'Two'])
  })
})
