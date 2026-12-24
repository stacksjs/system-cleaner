import type { Run } from '../src/commands/check'
import { describe, expect, it } from 'bun:test'
import { checkFileVault, checkFirewall, checkGatekeeper, checkHomebrewUpdates, checkSip, checkSystemUpdates } from '../src/commands/check'

/** Answers commands containing a key, and fails the rest. */
function shell(answers: Record<string, string>): Run {
  return async (command) => {
    const hit = Object.entries(answers).find(([key]) => command.includes(key))
    return hit
      ? { stdout: hit[1], stderr: '', exitCode: 0, ok: true, timedOut: false }
      : { stdout: '', stderr: 'not found', exitCode: 1, ok: false, timedOut: false }
  }
}

describe('check: macOS updates', () => {
  it('does not call a failed check up to date', async () => {
    const failed = { checked: false, updates: [], clToolsInfo: { version: '' } }
    const results = await checkSystemUpdates((async () => failed) as never)
    expect(results.map(result => result.status)).toEqual(['info', 'info'])
  })
})

describe('check: firewall', () => {
  it('asks the firewall itself, which macOS 15 stopped mirroring to a file', async () => {
    expect((await checkFirewall(shell({ socketfilterfw: 'Firewall is enabled. (State = 1)' }))).status).toBe('pass')
    expect((await checkFirewall(shell({ socketfilterfw: 'Firewall is blocking all non-essential incoming connections. (State = 2)' }))).status).toBe('pass')
    expect((await checkFirewall(shell({ socketfilterfw: 'Firewall is disabled. (State = 0)' }))).status).toBe('warn')
  })

  it('falls back to the old preference file', async () => {
    expect((await checkFirewall(shell({ 'defaults read': '1' }))).status).toBe('pass')
    expect((await checkFirewall(shell({ 'defaults read': '0' }))).status).toBe('warn')
  })

  it('says unknown when nothing answers, for the other security checks too', async () => {
    for (const check of [checkFirewall, checkFileVault, checkSip, checkGatekeeper]) {
      const result = await check(shell({}))
      expect(result.status).toBe('info')
      expect(result.message).toStartWith('Unknown')
    }
  })
})

describe('check: Homebrew', () => {
  it('says it is not installed rather than up to date', async () => {
    const result = await checkHomebrewUpdates(shell({ 'wc -l': '0' }), [])
    expect(result).toEqual({ name: 'Homebrew Updates', status: 'info', message: 'Homebrew is not installed' })
  })

  it('says unknown when brew fails', async () => {
    const result = await checkHomebrewUpdates(shell({ 'command -v brew': '/opt/homebrew/bin/brew' }), [])
    expect(result.status).toBe('info')
    expect(result.message).toStartWith('Unknown')
  })

  it('counts what brew lists', async () => {
    const brew = { 'command -v brew': '/opt/homebrew/bin/brew' }
    expect((await checkHomebrewUpdates(shell({ ...brew, 'outdated': '' }), [])).status).toBe('pass')
    expect((await checkHomebrewUpdates(shell({ ...brew, 'outdated': 'git\nwget' }), [])).message).toBe('2 outdated packages')
  })
})
