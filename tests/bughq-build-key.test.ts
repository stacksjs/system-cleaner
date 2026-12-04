import { afterEach, describe, expect, it } from 'bun:test'
import process from 'node:process'
import { bughqBuildKey } from '../app/Desktop/bughq-key'

// The shipped app has no environment of its own, so the launcher inlines the
// BugHQ ingest key at compile time. Without it every build reported
// `configured: false` and no report could ever be sent.
describe('BugHQ key baked into the launcher', () => {
  const saved = process.env.BUGHQ_KEY
  afterEach(() => {
    if (saved === undefined) delete process.env.BUGHQ_KEY
    else process.env.BUGHQ_KEY = saved
  })

  it('prefers the build environment, as CI provides it', () => {
    process.env.BUGHQ_KEY = 'bughq_from_ci'
    expect(bughqBuildKey()).toBe('bughq_from_ci')
  })

  it('never fails the build when no key can be read', () => {
    process.env.BUGHQ_KEY = ''
    expect(typeof bughqBuildKey()).toBe('string')
  })

  it('is imported as a compile-time macro and handed to the agent', async () => {
    const launcher = await Bun.file('app/Desktop/launcher.ts').text()
    expect(launcher).toContain("import { bughqBuildKey } from './bughq-key' with { type: 'macro' }")
    expect(launcher).toContain('BUGHQ_KEY: process.env.BUGHQ_KEY || bughqBuildKey()')
  })

  it('reaches every CI build of the desktop app', async () => {
    for (const workflow of ['desktop-dmg.yml', 'apple-app-store.yml', 'release.yml'])
      expect(await Bun.file(`.github/workflows/${workflow}`).text()).toContain('BUGHQ_KEY: ${{ secrets.BUGHQ_KEY }}')
  })
})
