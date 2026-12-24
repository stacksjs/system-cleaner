import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { newestVersion, resolveExtensionText } from '../packages/clean/src'

let dir = ''
beforeAll(() => { dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sc-extension-'))) })
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

const make = (...parts: string[]) => fs.mkdirSync(path.join(dir, ...parts), { recursive: true })

describe('extension details', () => {
  it('reads the newest version, not the last one alphabetically', () => {
    expect(newestVersion(['1.10_0', '1.9_0', '1.2_0'])).toBe('1.10_0')
    expect(newestVersion([])).toBeUndefined()
  })

  it('names an extension in its own default language', () => {
    make('ext/_locales/de')
    fs.writeFileSync(path.join(dir, 'ext/_locales/de/messages.json'), JSON.stringify({ AppName: { message: 'Übersetzer' } }))
    expect(resolveExtensionText('__MSG_appname__', path.join(dir, 'ext'), 'de')).toBe('Übersetzer')
    expect(resolveExtensionText('__MSG_missing__', path.join(dir, 'ext'), 'de')).toBe('__MSG_missing__')
  })
})
