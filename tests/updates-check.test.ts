import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'
import { appsNotInHomebrew, getCachedUpdates, getUpdatesSummary, invalidateUpdatesCaches, runUpdatesCheck } from '../routes/updates-check'
import { withToolFolders } from '../app/Support/Runtime/tool-path'

/**
 * What the update check says about a source that did not answer. Homebrew that
 * could not be found used to read as Homebrew with nothing to update.
 *
 * The real tools are never run: PATH holds only stand-ins for them.
 */
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'updates-check-'))
const realPath = process.env.PATH

function tool(name: string, script: string): void {
  fs.writeFileSync(path.join(folder, name), `#!/bin/sh\n${script}\n`, { mode: 0o755 })
}
function useTools(tools: Record<string, string>): void {
  for (const name of ['brew', 'pantry', 'mas', 'softwareupdate']) fs.rmSync(path.join(folder, name), { force: true })
  tool('softwareupdate', 'echo "No new software available."')
  for (const [name, script] of Object.entries(tools)) tool(name, script)
  invalidateUpdatesCaches()
}
const useToolsWithoutForgetting = (tools: Record<string, string>) => Object.entries(tools).forEach(([name, script]) => tool(name, script))

const OUTDATED = JSON.stringify({ formulae: [], casks: [{ name: 'firefox', installed_versions: ['1.0'], current_version: '2.0' }] })
const BREW = `case "$1" in outdated) echo '${OUTDATED}';; list) echo firefox;; info) echo '{"casks":[]}';; esac`

beforeAll(() => { process.env.PATH = `${folder}:/usr/bin:/bin:/usr/sbin:/sbin` })
afterEach(() => invalidateUpdatesCaches())
afterAll(() => {
  process.env.PATH = realPath
  fs.rmSync(folder, { recursive: true, force: true })
})

describe.skipIf(process.platform !== 'darwin')('update sources', () => {
  it('says a tool is missing instead of up to date', async () => {
    useTools({})
    const check = await runUpdatesCheck(false, true, 'quick')
    expect(check.sources).toEqual({ system: 'ok', brew: 'missing', pantry: 'missing', apps: 'unchecked' })
    expect(check.pantryChecked).toBe(false)
  })

  it('says a check failed when the tool did', async () => {
    useTools({ brew: 'exit 1', pantry: 'exit 1', softwareupdate: 'exit 1' })
    const check = await runUpdatesCheck(false, true, 'quick')
    expect(check.sources).toMatchObject({ system: 'failed', brew: 'failed', pantry: 'failed' })
    const summary = await getUpdatesSummary()
    expect(summary).toMatchObject({ total: 0, complete: false })
  })

  it('tells an answer of nothing to check from an up-to-date one', async () => {
    useTools({ brew: BREW, pantry: 'echo "No dependencies found"' })
    const check = await runUpdatesCheck(false, true, 'quick')
    expect(check.sources).toMatchObject({ brew: 'ok', pantry: 'empty' })
    expect(check.brewCasks).toEqual([{ name: 'firefox', current: '1.0', latest: '2.0' }])
  })

  it('asks Homebrew again on a refresh, once for both passes', async () => {
    const calls = path.join(folder, 'calls')
    fs.rmSync(calls, { force: true })
    useTools({ brew: `[ "$1" = outdated ] && echo x >> ${calls}\nsleep 0.2\n${BREW}` })
    const asked = () => fs.readFileSync(calls, 'utf8').trim().split('\n').length
    await Promise.all([runUpdatesCheck(false, true, 'quick'), runUpdatesCheck(false, true, 'full')])
    expect(asked()).toBe(1)
    await runUpdatesCheck(false, false, 'quick')
    expect(asked()).toBe(1)
    await runUpdatesCheck(false, true, 'quick')
    expect(asked()).toBe(2)
  })

  it('hands over what it already knows without asking anyone', async () => {
    useTools({ brew: BREW, pantry: 'echo "No dependencies found"' })
    await runUpdatesCheck(false, true, 'full')
    useToolsWithoutForgetting({ brew: 'exit 1' })
    const known = await getCachedUpdates()
    expect(known.cached).toBe(true)
    expect(known.sources).toMatchObject({ brew: 'ok', apps: 'ok' })
  })

  it('counts a missing tool as answered, so the rest can still be up to date', async () => {
    useTools({})
    await runUpdatesCheck(false, true, 'full')
    const summary = await getUpdatesSummary()
    expect(summary.sources.brew).toBe('missing')
    expect(summary.complete).toBe(true)
  })
})

it('counts an app installed as a cask once', () => {
  const apps = [{ name: 'Firefox', caskToken: 'firefox' }, { name: 'Zed', caskToken: 'zed' }, { name: 'Pages', caskToken: null }]
  expect(appsNotInHomebrew(apps, [{ name: 'firefox' }]).map(app => app.name)).toEqual(['Zed', 'Pages'])
})

describe('the agent\'s PATH', () => {
  const finder = '/usr/bin:/bin:/usr/sbin:/sbin'
  it('finds Homebrew and Pantry when the app was opened from Finder', () => {
    const folders = withToolFolders(finder, '/Users/me', 'darwin').split(':')
    expect(folders).toContain('/opt/homebrew/bin')
    expect(folders).toContain('/usr/local/bin')
    expect(folders).toContain('/Users/me/.local/share/pantry/global/bin')
  })
  it('never lets those folders come before the system\'s own', () => {
    expect(withToolFolders(finder, '/Users/me', 'darwin').startsWith(`${finder}:`)).toBe(true)
  })
  it('keeps the order someone already chose', () => {
    expect(withToolFolders('/opt/homebrew/bin:/usr/bin', '/Users/me', 'darwin').split(':').filter(f => f === '/opt/homebrew/bin')).toHaveLength(1)
  })
})
