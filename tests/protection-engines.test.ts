import { describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'
import {
  findCompanionApp,
  findEngineBinary,
  findSignatureDatabases,
  parseHostAuditJson,
  parseWafOutputs,
  parseZavScanLines,
  readProtectionEnginesStatus,
  runHostSecurityAudit,
  runMalwareScan,
  runWafCheck,
} from '../app/Support/Protection/engines'

describe('protection engines (zig-anti-virus & zig-waf)', () => {
  it('parses zav host --json output cleanly including findings and score', () => {
    const raw = JSON.stringify({
      schema: 'zav.host.report/1',
      score: 88,
      label: 'good',
      highest: 'medium',
      findings: [
        {
          check: 'macos.launchd',
          severity: 'medium',
          category: 'persistence',
          title: 'New launch agent',
          description: 'Example description',
          remediation: 'Inspect plist',
        },
      ],
    })
    const parsed = parseHostAuditJson(raw, 'v0.1.1', 42)
    expect(parsed).not.toBeNull()
    expect(parsed?.score).toBe(88)
    expect(parsed?.label).toBe('good')
    expect(parsed?.findings).toHaveLength(1)
    expect(parsed?.findings[0].check).toBe('macos.launchd')
  })

  it('parses zav scan --json NDJSON lines for clean, infected, and error verdicts', () => {
    const stdout = [
      JSON.stringify({ path: '/Users/test/a.txt', status: 'OK', detail: null }),
      JSON.stringify({ path: '/Users/test/eicar.com', status: 'INFECTED', detail: 'Eicar-Signature' }),
      JSON.stringify({ path: '/Users/test/locked.bin', status: 'ERROR', detail: 'EACCES' }),
    ].join('\n')

    const report = parseZavScanLines(stdout, '/Users/test', '/tmp/test.zavdb', 15)
    expect(report.scanned).toBe(3)
    expect(report.clean).toBe(1)
    expect(report.infected).toBe(1)
    expect(report.errors).toBe(1)
    expect(report.findings).toHaveLength(2)
    expect(report.findings[0]).toEqual({
      path: '/Users/test/eicar.com',
      status: 'INFECTED',
      detail: 'Eicar-Signature',
    })
  })

  it('parses zig-waf validate rule count and test decisions', () => {
    const blocked = parseWafOutputs('/tmp/rules.conf: ok (3 rule(s))\nvalidated 1 file(s), 0 failed', true, 'BLOCKED\n')
    expect(blocked.valid).toBe(true)
    expect(blocked.ruleCount).toBe(3)
    expect(blocked.decision).toBe('BLOCKED')

    const allowed = parseWafOutputs('/tmp/rules.conf: ok (2 rule(s))', true, 'ALLOWED')
    expect(allowed.valid).toBe(true)
    expect(allowed.ruleCount).toBe(2)
    expect(allowed.decision).toBe('ALLOWED')
  })

  it('rejects scan targets outside HOME / /Applications and invalid WAF inputs', async () => {
    const scanOut = await runMalwareScan('/etc/passwd')
    expect(scanOut.ok).toBe(false)

    const wafMethod = await runWafCheck({ method: 'BOGUS', uri: '/' })
    expect(wafMethod.ok).toBe(false)

    const wafUri = await runWafCheck({ method: 'GET', uri: 'http://evil.example/nope' })
    expect(wafUri.ok).toBe(false)
  })

  it('exposes Guardian and VPN companion app metadata cleanly', () => {
    const guardian = findCompanionApp('guardian')
    const vpn = findCompanionApp('vpn')
    expect(guardian.name).toBe('Guardian')
    expect(guardian.url).toContain('github.com/stacksjs/guardian')
    expect(vpn.name).toBe('VPN')
    expect(vpn.repoUrl).toContain('github.com/stacksjs/vpn')
  })

  it('reads live status for installed engines and macOS security controls', async () => {
    const status = await readProtectionEnginesStatus(true)
    expect(typeof status.antivirus.available).toBe('boolean')
    expect(typeof status.waf.available).toBe('boolean')
    expect(typeof status.macFirewall.summary).toBe('string')
    expect(status.companionApps.guardian.name).toBe('Guardian')
    expect(status.companionApps.vpn.name).toBe('VPN')
  })

  // A stand-in engine, so the scan's ending can be chosen. It never opens the target.
  async function scanWith(script: string, timeoutMs = 3_000) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-zav-'))
    const before = { bin: process.env.ZAV_BIN, db: process.env.ZAV_DB }
    try {
      const bin = path.join(dir, 'zav')
      fs.writeFileSync(bin, `#!/bin/sh\n${script}\n`, { mode: 0o755 })
      fs.writeFileSync(path.join(dir, 'test.zavdb'), '')
      process.env.ZAV_BIN = bin
      process.env.ZAV_DB = path.join(dir, 'test.zavdb')
      return await runMalwareScan(os.homedir(), { timeoutMs })
    }
    finally {
      for (const [key, value] of [['ZAV_BIN', before.bin], ['ZAV_DB', before.db]] as const) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
  const line = (file: string, status: string) => `echo '${JSON.stringify({ path: file, status, detail: null })}'`

  describe.skipIf(process.platform === 'win32')('a scan that does not finish', () => {
    it('keeps what it found before the time ran out, and says it is partial', async () => {
      const res = await scanWith(`${line('/h/a', 'OK')}; ${line('/h/bad', 'FOUND')}; printf '{"path":"/h/cut","sta'; sleep 30`)
      expect(res).toMatchObject({ ok: true, report: { scanned: 2, infected: 1, truncated: true, findings: [{ path: '/h/bad', status: 'INFECTED' }] } })
    }, 15_000)

    it('is an error when nothing was checked in time', async () => {
      const res = await scanWith('sleep 30')
      expect(res.ok).toBe(false)
      expect(!res.ok && res.error).toContain('ran out of time after 3 seconds')
    }, 15_000)

    it('is not an all-clear when the engine could not read the folder', async () => {
      // What `zav` does without access: a plain text line, and exit code 2.
      expect((await scanWith(`echo '/h: AccessDenied ERROR'; exit 2`)).ok).toBe(false)
      expect(await scanWith(`${line('/h/a', 'OK')}; exit 2`)).toMatchObject({ ok: true, report: { truncated: true } })
    })

    it('is complete when the engine says so, threats or not', async () => {
      expect(await scanWith(line('/h/a', 'OK'))).toMatchObject({ ok: true, report: { truncated: false, infected: 0 } })
      expect(await scanWith(`${line('/h/bad', 'FOUND')}; exit 1`)).toMatchObject({ ok: true, report: { truncated: false, infected: 1 } })
    })
  })

  const hasZav = Boolean(findEngineBinary('zav'))
  const hasZavDb = findSignatureDatabases().length > 0
  const hasWaf = Boolean(findEngineBinary('zig-waf'))

  it.skipIf(!hasZav)('runs live zav host --json security audit', async () => {
    const res = await runHostSecurityAudit()
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.report.score).toBeGreaterThanOrEqual(0)
      expect(res.report.score).toBeLessThanOrEqual(100)
      expect(Array.isArray(res.report.findings)).toBe(true)
    }
  })

  it.skipIf(!hasZav || !hasZavDb)('runs live zav scan --json on a clean file inside HOME', async () => {
    const dir = fs.mkdtempSync(path.join(os.homedir(), '.sc-zav-test-'))
    try {
      const file = path.join(dir, 'benign.txt')
      fs.writeFileSync(file, 'clean test payload\n', 'utf8')
      const res = await runMalwareScan(file)
      expect(res.ok).toBe(true)
      if (res.ok) {
        expect(res.report.scanned).toBe(1)
        expect(res.report.clean).toBe(1)
        expect(res.report.infected).toBe(0)
      }
    }
    finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it.skipIf(!hasWaf)('validates inline SecLang rules and distinguishes blocked vs allowed requests via zig-waf', async () => {
    const rules = [
      'SecRuleEngine On',
      'SecRule ARGS "@rx (?i)(union\\s+select|or\\s+1=1)" "id:1001,phase:2,deny,status:403"',
    ].join('\n')

    const blocked = await runWafCheck({ inlineRules: rules, method: 'GET', uri: '/?id=1%20OR%201=1' })
    expect(blocked.ok).toBe(true)
    if (blocked.ok) {
      expect(blocked.report.valid).toBe(true)
      expect(blocked.report.ruleCount).toBe(1)
      expect(blocked.report.decision).toBe('BLOCKED')
    }

    const allowed = await runWafCheck({ inlineRules: rules, method: 'GET', uri: '/health' })
    expect(allowed.ok).toBe(true)
    if (allowed.ok) {
      expect(allowed.report.valid).toBe(true)
      expect(allowed.report.decision).toBe('ALLOWED')
    }
  })
})
