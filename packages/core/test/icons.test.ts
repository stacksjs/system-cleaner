import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { resolveAppIconFile, resolveAppIconFileAsync } from '../src/icons'
import { makeTmpDir } from './_tmp'

let TMP: string
let cleanupTmp: () => void

function makeBundle(name: string, plistBody: string | null, resources: string[]): string {
  const appDir = path.join(TMP, name)
  const contents = path.join(appDir, 'Contents')
  const resDir = path.join(contents, 'Resources')
  fs.mkdirSync(resDir, { recursive: true })
  if (plistBody !== null)
    fs.writeFileSync(path.join(contents, 'Info.plist'), plistBody)
  for (const file of resources)
    fs.writeFileSync(path.join(resDir, file), 'fake-icns')
  return appDir
}

beforeAll(() => {
  const r = makeTmpDir('icons')
  TMP = r.dir
  cleanupTmp = r.cleanup
})

afterAll(() => {
  cleanupTmp()
})

describe('resolveAppIconFileAsync', () => {
  it('resolves CFBundleIconFile with or without the .icns suffix', async () => {
    const app = makeBundle(
      'Declared.app',
      `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>CFBundleIconFile</key>
  <string>CustomIcon</string>
</dict></plist>`,
      ['CustomIcon.icns', 'Other.icns'],
    )
    const expected = path.join(app, 'Contents/Resources/CustomIcon.icns')
    expect(resolveAppIconFile(app)).toBe(expected)
    expect(await resolveAppIconFileAsync(app)).toBe(expected)
  })

  it('prevents path traversal in CFBundleIconFile and falls back to Resources/', async () => {
    const app = makeBundle(
      'Traversal.app',
      `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>CFBundleIconFile</key>
  <string>../../../etc/passwd</string>
</dict></plist>`,
      ['Document.icns', 'AppIcon.icns'],
    )
    const expected = path.join(app, 'Contents/Resources/AppIcon.icns')
    expect(await resolveAppIconFileAsync(app)).toBe(expected)
  })

  it('returns null when a bundle has no .icns files', async () => {
    const app = makeBundle('NoIcons.app', null, ['readme.txt'])
    expect(await resolveAppIconFileAsync(app)).toBeNull()
  })
})
