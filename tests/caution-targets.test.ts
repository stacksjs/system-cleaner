import { describe, expect, it } from 'bun:test'
import * as path from 'node:path'
import process from 'node:process'
import { CLEAN_TARGETS } from '@system-cleaner/clean'
import { HOME } from '@system-cleaner/core'
import { unattendedTargetIds } from '../app/Support/Cleanup/schedule'
import { buildWindowsTargets } from '../packages/clean/src/categories-windows'

/**
 * `safe` means "an app rebuilds this", and both Select All Safe and the
 * schedule take it at its word: they delete permanently, without a second look.
 * Each of these holds something nothing rebuilds.
 */
const NEVER_SAFE = [
  'docker-data', 'huggingface-cache', 'ios-backups', 'mail-attachments', 'mail-downloads', 'trash', 'xcode-archives', 'xcode-simulators',
]

describe.if(process.platform === 'darwin')('what counts as safe', () => {
  const targets = CLEAN_TARGETS

  it.each(NEVER_SAFE)('%s needs a deliberate choice', (id) => {
    expect(targets.find(target => target.id === id)?.risk).toBe('caution')
  })

  it('no safe target contains credentials or saved settings', () => {
    const precious = [
      '.gem/credentials', '.pub-cache/credentials.json', '.cache/huggingface/token',
      'Library/Application Support/MobileSync/Backup', 'Library/Developer/Xcode/Archives',
    ].map(relative => path.join(HOME, relative))
    const offenders = targets
      .filter(target => target.risk !== 'caution')
      .filter(target => precious.some(item => item === target.path || item.startsWith(`${target.path}${path.sep}`)))
    expect(offenders.map(target => target.id)).toEqual([])
  })

  it('a schedule saved before a target became caution no longer cleans it', () => {
    const safe = CLEAN_TARGETS.find(target => target.risk !== 'caution')!.id
    const caution = CLEAN_TARGETS.find(target => target.risk === 'caution')!.id
    expect(unattendedTargetIds([safe, caution, 'made-up'])).toEqual([safe])
  })
})

describe('Windows tools that keep caches beside settings', () => {
  const env = { LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local', APPDATA: 'C:\\Users\\me\\AppData\\Roaming', USERPROFILE: 'C:\\Users\\me' }
  const targets = buildWindowsTargets(env, dir => dir.endsWith('JetBrains') ? ['IntelliJIdea2026.2'] : dir.endsWith('VisualStudio') ? ['18.0_ab12'] : [])
  const paths = targets.map(target => target.path)

  it('names the cache folders inside each installed version', () => {
    expect(paths).toContain('C:\\Users\\me\\AppData\\Local\\JetBrains\\IntelliJIdea2026.2\\caches')
    expect(paths).toContain('C:\\Users\\me\\AppData\\Local\\Microsoft\\VisualStudio\\18.0_ab12\\ComponentModelCache')
  })

  it('never names the version, vendor or data folder itself', () => {
    for (const folder of ['Local\\JetBrains', 'JetBrains\\IntelliJIdea2026.2', 'Microsoft\\VisualStudio', 'VisualStudio\\18.0_ab12', 'Zoom\\data'])
      expect(paths.filter(target => target.endsWith(folder))).toEqual([])
  })
})
