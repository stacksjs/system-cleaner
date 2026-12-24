import type { CLI } from '@stacksjs/clapp'
import * as fs from 'node:fs'
import { exec, formatBytes, formatPercent, checkSoftwareUpdates, shellEscape } from '@system-cleaner/core'
import { getMemoryMetrics } from '@system-cleaner/monitor'
import { createUi } from '../support/ui'

export interface CheckResult {
  name: string
  status: 'pass' | 'warn' | 'fail' | 'info'
  message: string
}

/** Runs a shell command. Replaced in tests. */
export type Run = typeof exec

export function registerCheckCommand(app: CLI): void {
  app.command('check', 'System health and security checks (FileVault, Firewall, SIP, disk, memory, updates)')
    .option('--json', 'Output as JSON')
    .action(async (options: any) => {
      const ui = await createUi(options)
      const { spinner, log, intro, outro } = ui

      intro('System Cleaner — System Check')

      const s = spinner()
      s.start('Running system checks...')

      const checks: CheckResult[] = []

      // Run all checks concurrently
      const results = await Promise.allSettled([
        checkFileVault(),
        checkFirewall(),
        checkSip(),
        checkGatekeeper(),
        checkDiskSpace(),
        checkMemory(),
        checkSwap(),
        checkHomebrewUpdates(),
        checkSystemUpdates(),
        checkTouchIdSudo(),
        checkRosetta(),
        checkGitConfig(),
      ])

      for (const result of results) {
        if (result.status === 'fulfilled') {
          const value = result.value
          if (Array.isArray(value))
            checks.push(...value)
          else
            checks.push(value)
        }
      }

      s.stop(`Completed ${checks.length} checks`)

      if (options.json) {
        ui.result({ checks })
        return
      }

      const icons = { pass: '✓', warn: '⚠', fail: '✗', info: '●' }
      const colors = { pass: '\x1b[32m', warn: '\x1b[33m', fail: '\x1b[31m', info: '\x1b[36m' }
      const reset = '\x1b[0m'

      log.info('')

      // Security
      log.info('──── Security ────────────────────────')
      for (const c of checks.filter(c => ['FileVault', 'Firewall', 'SIP', 'Gatekeeper'].includes(c.name))) {
        // eslint-disable-next-line no-console
        console.log(`  ${colors[c.status]}${icons[c.status]}${reset} ${c.name}: ${c.message}`)
      }

      // Health
      log.info('')
      log.info('──── Health ──────────────────────────')
      for (const c of checks.filter(c => ['Disk Space', 'Memory', 'Swap'].includes(c.name))) {
        // eslint-disable-next-line no-console
        console.log(`  ${colors[c.status]}${icons[c.status]}${reset} ${c.name}: ${c.message}`)
      }

      // Config
      log.info('')
      log.info('──── Configuration ───────────────────')
      for (const c of checks.filter(c => ['Touch ID sudo', 'Rosetta', 'Git Config'].includes(c.name))) {
        // eslint-disable-next-line no-console
        console.log(`  ${colors[c.status]}${icons[c.status]}${reset} ${c.name}: ${c.message}`)
      }

      // Updates
      log.info('')
      log.info('──── Updates ─────────────────────────')
      for (const c of checks.filter(c => ['Homebrew Updates', 'macOS Updates', 'Xcode CLT'].includes(c.name))) {
        // eslint-disable-next-line no-console
        console.log(`  ${colors[c.status]}${icons[c.status]}${reset} ${c.name}: ${c.message}`)
      }

      const passCount = checks.filter(c => c.status === 'pass').length
      const warnCount = checks.filter(c => c.status === 'warn').length
      const failCount = checks.filter(c => c.status === 'fail').length

      log.info('')
      outro(`${passCount} passed, ${warnCount} warnings, ${failCount} issues`)
    })
}

/**
 * Turn a status command's output into a result.
 *
 * A command that fails or says something unexpected is reported as unknown. It
 * used to count as "off", which tells someone with a working firewall that
 * they have none.
 */
function fromOutput(
  name: string,
  output: string,
  on: { match: RegExp, message: string },
  off: { match: RegExp, message: string, status: 'warn' | 'fail' },
): CheckResult {
  if (on.match.test(output))
    return { name, status: 'pass', message: on.message }
  if (off.match.test(output))
    return { name, status: off.status, message: off.message }
  return { name, status: 'info', message: 'Unknown: macOS did not report a state' }
}

export async function checkFileVault(run: Run = exec): Promise<CheckResult> {
  const r = await run('fdesetup status 2>/dev/null', { timeout: 5000 })
  return fromOutput('FileVault', r.stdout, { match: /FileVault is On/, message: 'Encryption enabled' }, { match: /FileVault is Off/, message: 'Disk encryption is OFF', status: 'warn' })
}

export async function checkFirewall(run: Run = exec): Promise<CheckResult> {
  // Check for third-party firewalls first (ERE alternation uses | not \|)
  const thirdParty = await run('pgrep -x "LuLu|Little Snitch Agent|Radio Silence" 2>/dev/null', { timeout: 2000 })
  if (thirdParty.ok)
    return { name: 'Firewall', status: 'pass', message: 'Third-party firewall detected' }

  // Asked of the firewall itself. macOS 15 stopped keeping the state in
  // com.apple.alf, so reading that file answers nothing on a current Mac. It
  // is still the fallback for a Mac where the tool does not answer.
  const tool = await run('/usr/libexec/ApplicationFirewall/socketfilterfw --getglobalstate 2>/dev/null', { timeout: 3000 })
  let state = tool.stdout.match(/State = (\d)/)?.[1]
  if (state === undefined) {
    const legacy = await run('defaults read /Library/Preferences/com.apple.alf globalstate 2>/dev/null', { timeout: 3000 })
    state = legacy.ok ? legacy.stdout.match(/^\d$/)?.[0] : undefined
  }
  return fromOutput('Firewall', state ?? '', { match: /[12]/, message: 'macOS firewall enabled' }, { match: /0/, message: 'macOS firewall is OFF', status: 'warn' })
}

export async function checkSip(run: Run = exec): Promise<CheckResult> {
  const r = await run('csrutil status 2>/dev/null', { timeout: 3000 })
  return fromOutput('SIP', r.stdout, { match: /status: enabled/, message: 'System Integrity Protection enabled' }, { match: /status: disabled/, message: 'SIP is DISABLED', status: 'fail' })
}

export async function checkGatekeeper(run: Run = exec): Promise<CheckResult> {
  const r = await run('spctl --status 2>/dev/null', { timeout: 3000 })
  return fromOutput('Gatekeeper', r.stdout, { match: /assessments enabled/, message: 'App notarization enabled' }, { match: /assessments disabled/, message: 'Gatekeeper is disabled', status: 'warn' })
}

async function checkDiskSpace(): Promise<CheckResult> {
  const r = await exec('df -k / 2>/dev/null | tail -1', { timeout: 3000 })
  if (!r.ok)
    return { name: 'Disk Space', status: 'info', message: 'Could not check' }
  const parts = r.stdout.split(/\s+/)
  const freeKB = Number.parseInt(parts[3]) || 0
  const freeGB = freeKB / 1e6
  if (freeGB < 20)
    return { name: 'Disk Space', status: 'fail', message: `Critical: only ${freeGB.toFixed(1)} GB free` }
  if (freeGB < 50)
    return { name: 'Disk Space', status: 'warn', message: `Low: ${freeGB.toFixed(1)} GB free` }
  return { name: 'Disk Space', status: 'pass', message: `${freeGB.toFixed(1)} GB free` }
}

async function checkMemory(): Promise<CheckResult> {
  const mem = await getMemoryMetrics()
  if (mem.usagePercent > 90)
    return { name: 'Memory', status: 'fail', message: `${formatPercent(mem.usagePercent)} used — ${formatBytes(mem.freeBytes)} free` }
  if (mem.usagePercent > 75)
    return { name: 'Memory', status: 'warn', message: `${formatPercent(mem.usagePercent)} used` }
  return { name: 'Memory', status: 'pass', message: `${formatPercent(mem.usagePercent)} used — ${formatBytes(mem.freeBytes)} free` }
}

async function checkSwap(): Promise<CheckResult> {
  const r = await exec('sysctl -n vm.swapusage 2>/dev/null', { timeout: 3000 })
  if (!r.ok)
    return { name: 'Swap', status: 'info', message: 'Could not check' }
  const usedMatch = r.stdout.match(/used\s*=\s*([\d.]+)(\w)/)
  if (usedMatch) {
    let usedMB = Number.parseFloat(usedMatch[1])
    if (usedMatch[2] === 'G')
      usedMB *= 1024
    if (usedMB > 2048)
      return { name: 'Swap', status: 'warn', message: `${(usedMB / 1024).toFixed(1)} GB swap used` }
    return { name: 'Swap', status: 'pass', message: usedMB > 0 ? `${usedMB.toFixed(0)} MB swap used` : 'No swap usage' }
  }
  return { name: 'Swap', status: 'pass', message: 'No swap usage' }
}

const BREW_LOCATIONS = ['/opt/homebrew/bin/brew', '/usr/local/bin/brew', '/home/linuxbrew/.linuxbrew/bin/brew']

export async function checkHomebrewUpdates(run: Run = exec, locations: string[] = BREW_LOCATIONS): Promise<CheckResult> {
  const onPath = await run('command -v brew', { timeout: 2000 })
  const brew = onPath.ok && onPath.stdout ? onPath.stdout : locations.find(file => fs.existsSync(file))
  if (!brew)
    return { name: 'Homebrew Updates', status: 'info', message: 'Homebrew is not installed' }

  // Not piped into `wc`: a pipeline reports the exit code of its last command,
  // so a brew that failed or was missing counted as zero outdated packages.
  const r = await run(`${shellEscape(brew)} outdated --quiet 2>/dev/null`, { timeout: 60_000 })
  if (!r.ok)
    return { name: 'Homebrew Updates', status: 'info', message: 'Unknown: Homebrew could not list outdated packages' }
  const count = r.stdout.split('\n').filter(Boolean).length
  if (count > 10)
    return { name: 'Homebrew Updates', status: 'warn', message: `${count} outdated packages` }
  if (count > 0)
    return { name: 'Homebrew Updates', status: 'info', message: `${count} outdated packages` }
  return { name: 'Homebrew Updates', status: 'pass', message: 'All packages up to date' }
}

export async function checkSystemUpdates(look: typeof checkSoftwareUpdates = checkSoftwareUpdates): Promise<CheckResult[]> {
  const result = await look({ fullScan: false })
  if (!result.checked) {
    const message = 'Unknown: macOS did not answer the update check'
    return [{ name: 'macOS Updates', status: 'info', message }, { name: 'Xcode CLT', status: 'info', message }]
  }
  const macosUpdates = result.updates.filter(u => u.kind === 'macos')
  const cltUpdates = result.updates.filter(u => u.kind === 'cltools')
  const otherSystem = result.updates.filter(u => u.kind !== 'macos' && u.kind !== 'cltools')
  const installed = result.clToolsInfo.version

  const macosCheck: CheckResult = result.updates.length === 0
    ? { name: 'macOS Updates', status: 'pass', message: 'System up to date (cached check)' }
    : {
        name: 'macOS Updates',
        status: 'warn',
        message: (() => {
          const parts: string[] = []
          if (macosUpdates.length > 0) parts.push(`${macosUpdates.length} macOS`)
          if (cltUpdates.length > 0) parts.push(`${cltUpdates.length} CLT`)
          if (otherSystem.length > 0) parts.push(`${otherSystem.length} other`)
          return `${result.updates.length} update(s) available (${parts.join(', ')})`
        })(),
      }

  const cltCheck: CheckResult = cltUpdates.length === 0
    ? {
        name: 'Xcode CLT',
        status: 'pass',
        message: installed ? `Command Line Tools ${installed} up to date` : 'No CLT updates pending',
      }
    : {
        name: 'Xcode CLT',
        status: 'warn',
        message: installed
          ? `Update available: ${installed} → ${cltUpdates[0]?.version || '?'}`
          : `${cltUpdates.length} Command Line Tools update(s) available (${cltUpdates[0]?.version || '?'})`,
      }

  return [macosCheck, cltCheck]
}

async function checkTouchIdSudo(): Promise<CheckResult> {
  const r = await exec('grep -q pam_tid /etc/pam.d/sudo_local 2>/dev/null || grep -q pam_tid /etc/pam.d/sudo 2>/dev/null', { timeout: 2000 })
  return { name: 'Touch ID sudo', status: r.ok ? 'pass' : 'info', message: r.ok ? 'Touch ID enabled for sudo' : 'Touch ID not configured for sudo' }
}

async function checkRosetta(): Promise<CheckResult> {
  const r = await exec('pgrep -q oahd 2>/dev/null', { timeout: 2000 })
  return { name: 'Rosetta', status: 'info', message: r.ok ? 'Rosetta 2 is installed' : 'Rosetta 2 not installed (native ARM)' }
}

async function checkGitConfig(): Promise<CheckResult> {
  const [name, email] = await Promise.all([
    exec('git config --global user.name 2>/dev/null', { timeout: 2000 }),
    exec('git config --global user.email 2>/dev/null', { timeout: 2000 }),
  ])
  if (name.ok && name.stdout && email.ok && email.stdout)
    return { name: 'Git Config', status: 'pass', message: `${name.stdout} <${email.stdout}>` }
  return { name: 'Git Config', status: 'warn', message: 'Git user.name or user.email not set' }
}
