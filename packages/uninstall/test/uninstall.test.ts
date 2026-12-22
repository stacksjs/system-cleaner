import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'

/**
 * The home folder is read once, when the module loads, so each case runs in a
 * process of its own with a throwaway one. Nothing here can see the real home.
 */
let home = ''
// The leftovers searched for are in a Mac's Library folder, by POSIX path.
const windows = process.platform === 'win32'

beforeAll(() => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sc-uninstall-')))
  for (const folder of [
    '.claude/projects', '.local/share/claude', '.local/state/claude', '.config/claude', '.codex', '.docker',
    'Library/Application Support/Claude', 'Library/Caches/com.anthropic.claudefordesktop',
    'Library/Caches/com.docker.docker',
    'Library/Caches/com.google.Chrome', 'Library/Caches/com.google.Chrome.helper',
    'Library/Caches/com.google.Chrome.canary', 'Library/Caches/com.google.Chrome.app.other',
    'Applications/Docker.app/Contents',
  ]) fs.mkdirSync(path.join(home, folder), { recursive: true })
})
afterAll(() => fs.rmSync(home, { recursive: true, force: true }))

function run(body: string): any {
  const proc = Bun.spawnSync([process.execPath, '-e', `
    const { discoverStartupItems, findRemnants, uninstallApp } = await import(${JSON.stringify(path.join(import.meta.dir, '../src/index.ts'))})
    const home = ${JSON.stringify(home)}
    const app = (name, bundleId) => ({ name, bundleId, path: home + '/Applications/' + name + '.app', sizeBytes: 0 })
    const short = list => list.map(entry => entry.path ?? entry).filter(p => p.startsWith(home)).map(p => p.replace(home + '/', '')).sort()
    console.log(JSON.stringify(await (async () => { ${body} })()))
  `], { env: { ...process.env, HOME: home, USERPROFILE: home }, stderr: 'pipe' })
  if (!proc.success) throw new Error(proc.stderr.toString())
  return JSON.parse(proc.stdout.toString().trim().split('\n').at(-1)!)
}

describe.skipIf(windows)('findRemnants', () => {
  it('does not take a command-line tool\'s folders for the app that shares its name', () => {
    expect(run(`return short(await findRemnants(app('Claude', 'com.anthropic.claudefordesktop')))`)).toEqual([
      'Library/Application Support/Claude',
      'Library/Caches/com.anthropic.claudefordesktop',
    ])
    expect(run(`return short(await findRemnants(app('Codex', 'com.openai.codex')))`)).toEqual([])
  })

  it('offers a reviewed home folder, marked as holding the user\'s data', () => {
    const found = run(`return await findRemnants(app('Docker', 'com.docker.docker'))`)
    expect(found.find((r: any) => r.path.endsWith('/.docker')).holdsUserData).toBe(true)
    expect(found.find((r: any) => r.path.includes('/Caches/')).holdsUserData).toBeUndefined()
  })

  it('leaves other apps alone when their id starts with this one\'s', () => {
    const chrome = `app('Google Chrome', 'com.google.Chrome')`
    // Canary is refused by its channel name, the other by being installed.
    expect(run(`return short(await findRemnants(${chrome}, { installedBundleIds: ['com.google.Chrome', 'com.google.Chrome.app.other'] }))`))
      .toEqual(['Library/Caches/com.google.Chrome', 'Library/Caches/com.google.Chrome.helper'])
    expect(run(`return short(await findRemnants(${chrome}))`)).not.toContain('Library/Caches/com.google.Chrome.canary')
  })
})

describe.skipIf(process.platform !== 'darwin')('discoverStartupItems', () => {
  it('takes launchd\'s word over the plist, which does not change when an agent is switched off', () => {
    const agents = path.join(home, 'Library/LaunchAgents')
    fs.mkdirSync(agents, { recursive: true })
    for (const [label, disabled] of [['test.off', false], ['test.on', true], ['test.unlisted', true]] as const)
      fs.writeFileSync(path.join(agents, `${label}.plist`), `<?xml version="1.0"?><plist version="1.0"><dict><key>Label</key><string>${label}</string><key>Disabled</key><${disabled}/></dict></plist>`)
    const found = run(`
      const items = await discoverStartupItems(async domain => new Map(domain === 'system' ? [['test.unlisted', false]] : [['test.off', true], ['test.on', false]]))
      return Object.fromEntries(items.filter(i => i.label.startsWith('test.')).map(i => [i.label, i.disabled]))`)
    expect(found).toEqual({ 'test.off': true, 'test.on': false, 'test.unlisted': true })
  })
})

describe('uninstallApp', () => {
  const docker = `app('Docker', 'com.docker.docker')`

  it('touches nothing else when the app itself cannot be removed', () => {
    const { tried, result } = run(`
      const tried = []
      const result = await uninstallApp(${docker}, { removePath: async p => { tried.push(p); return { success: false, error: 'denied' } } })
      return { tried: short(tried), result }`)
    expect(tried).toEqual(['Applications/Docker.app'])
    expect(result.success).toBe(false)
    expect(result.removedPaths).toEqual([])
  })

  it.skipIf(windows)('goes app first, to the Trash, and keeps user data unless told otherwise', () => {
    const body = (options: string) => `
      const calls = []
      await uninstallApp(${docker}, { ${options} removePath: async (p, mode) => { calls.push([p.replace(home + '/', ''), mode]); return { success: true } } })
      return calls.filter(([p]) => !p.startsWith('/'))`
    expect(run(body(''))).toEqual([['Applications/Docker.app', 'trash'], ['Library/Caches/com.docker.docker', 'trash']])
    expect(run(body('includeUserData: true, mode: "permanent",')).map((call: string[]) => call[0])).toContain('.docker')
  })
})
