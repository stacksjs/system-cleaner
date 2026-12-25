import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'
import { exec, execFile, HOME, pathExists, shellEscape } from '@system-cleaner/core'

/**
 * Automatic cleaning, on a schedule launchd owns.
 *
 * This is what turns the app from something you remember to open twice a year
 * into something that keeps a Mac tidy — CCleaner's Smart Cleaning and
 * CleanMyMac's Health Check monitor both live here.
 *
 * launchd rather than a timer inside the app, for one reason: the app is not
 * running at 3am. A `setInterval` only fires while the window is open, which
 * is exactly when the user is already looking at the Clean button. A launch
 * agent fires whether or not the app is open, and if the Mac was asleep at the
 * appointed hour launchd runs the job on wake instead of skipping the week.
 */
export const SCHEDULE_LABEL = 'app.systemcleaner.schedule'
export const WINDOWS_TASK_NAME = 'SystemCleanerSchedule'

export type ScheduleFrequency = 'daily' | 'weekly' | 'monthly'

export interface ScheduleSpec {
  enabled: boolean
  frequency: ScheduleFrequency
  /** 0–23, local time. */
  hour: number
  /** 0–59. */
  minute: number
  /** 0 (Sunday) – 6, used when `frequency` is `weekly`. */
  weekday: number
  /** 1–28, used when `frequency` is `monthly`. 28 so every month has one. */
  day: number
}

export const DEFAULT_SCHEDULE: ScheduleSpec = {
  enabled: false,
  frequency: 'weekly',
  hour: 3,
  minute: 0,
  weekday: 0,
  day: 1,
}

export interface ScheduleRunner {
  /** Program and arguments launchd should run. */
  argv: string[]
  /** Environment the runner needs — database path, bundle resources, … */
  env?: Record<string, string>
  /**
   * Directory to run in. launchd starts a job at `/`, so anything the runner
   * resolves relatively would resolve against the wrong root.
   */
  workingDirectory?: string
}

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const WINDOWS_WEEKDAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']

export function plistPath(): string {
  return path.join(HOME, 'Library/LaunchAgents', `${SCHEDULE_LABEL}.plist`)
}

export function windowsWrapperPath(
  home: string = HOME,
  env: Record<string, string | undefined> = process.env,
): string {
  const local = env.LOCALAPPDATA || path.win32.join(home, 'AppData', 'Local')
  return path.win32.join(local, 'SystemCleaner', 'run-schedule.cmd')
}

export function scheduleLogPath(
  platform: NodeJS.Platform = process.platform,
  home: string = HOME,
  env: Record<string, string | undefined> = process.env,
): string {
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA || path.win32.join(home, 'AppData', 'Local')
    return path.win32.join(local, 'SystemCleaner', 'logs', 'schedule.log')
  }
  if (platform === 'darwin')
    return path.posix.join(home, 'Library/Logs/SystemCleaner/schedule.log')

  const state = env.XDG_STATE_HOME || path.posix.join(home, '.local', 'state')
  return path.posix.join(state, 'SystemCleaner', 'schedule.log')
}

function sanitizeBatchValue(value: string): string {
  return value.replace(/[\0\r\n"]/g, '').replace(/%/g, '%%')
}

/**
 * Build the `.cmd` wrapper executed by Windows Task Scheduler.
 *
 * `schtasks.exe` cannot carry custom environment variables or a working
 * directory on its own, and truncates long command lines. Putting env setup,
 * `cd /d`, and log redirection inside a local script keeps the scheduled task
 * invocation short and predictable.
 */
export function buildWindowsWrapperScript(runner: ScheduleRunner, logPath: string): string {
  const lines: string[] = ['@echo off', 'setlocal']

  for (const [key, value] of Object.entries(runner.env ?? {})) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key))
      continue
    lines.push(`set "${key}=${sanitizeBatchValue(value)}"`)
  }

  if (runner.workingDirectory)
    lines.push(`cd /d "${sanitizeBatchValue(runner.workingDirectory)}"`)

  const argv = runner.argv.map(arg => `"${sanitizeBatchValue(arg)}"`).join(' ')
  lines.push(`${argv} >> "${sanitizeBatchValue(logPath)}" 2>&1`)
  lines.push('endlocal')
  return `${lines.join('\r\n')}\r\n`
}

/** Arguments for `schtasks.exe /Create` matching the normalized schedule spec. */
export function buildWindowsTaskArgs(spec: ScheduleSpec, wrapperPath: string): string[] {
  const startTime = `${String(spec.hour).padStart(2, '0')}:${String(spec.minute).padStart(2, '0')}`
  const taskRun = `cmd.exe /d /c "${sanitizeBatchValue(wrapperPath)}"`
  const args = ['/Create', '/F', '/TN', WINDOWS_TASK_NAME, '/TR', taskRun, '/ST', startTime]

  if (spec.frequency === 'daily') {
    args.push('/SC', 'DAILY')
  }
  else if (spec.frequency === 'weekly') {
    args.push('/SC', 'WEEKLY', '/D', WINDOWS_WEEKDAYS[spec.weekday] ?? 'SUN')
  }
  else {
    args.push('/SC', 'MONTHLY', '/D', String(spec.day))
  }

  return args
}

/** A sentence for the UI: "Every Sunday at 03:00". */
export function describeSchedule(spec: ScheduleSpec): string {
  const time = `${String(spec.hour).padStart(2, '0')}:${String(spec.minute).padStart(2, '0')}`

  if (spec.frequency === 'daily')
    return `Every day at ${time}`
  if (spec.frequency === 'weekly')
    return `Every ${WEEKDAY_NAMES[spec.weekday] ?? 'Sunday'} at ${time}`

  const suffix = spec.day === 1 ? 'st' : spec.day === 2 ? 'nd' : spec.day === 3 ? 'rd' : 'th'
  return `The ${spec.day}${suffix} of each month at ${time}`
}

/** Clamp anything that arrived over HTTP into a spec launchd will accept. */
export function normalizeSchedule(input: Partial<ScheduleSpec> | null | undefined): ScheduleSpec {
  const spec = { ...DEFAULT_SCHEDULE, ...(input ?? {}) }
  const clamp = (value: unknown, min: number, max: number, fallback: number): number => {
    const n = Number(value)
    return Number.isFinite(n) ? Math.min(Math.max(Math.round(n), min), max) : fallback
  }

  return {
    enabled: Boolean(spec.enabled),
    frequency: spec.frequency === 'daily' || spec.frequency === 'monthly' ? spec.frequency : 'weekly',
    hour: clamp(spec.hour, 0, 23, DEFAULT_SCHEDULE.hour),
    minute: clamp(spec.minute, 0, 59, DEFAULT_SCHEDULE.minute),
    weekday: clamp(spec.weekday, 0, 6, DEFAULT_SCHEDULE.weekday),
    // 28 rather than 31: launchd simply never fires a job set to the 31st in
    // February, so a "monthly" clean would silently skip most of the year.
    day: clamp(spec.day, 1, 28, DEFAULT_SCHEDULE.day),
  }
}

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function buildPlist(spec: ScheduleSpec, runner: ScheduleRunner): string {
  const calendar: string[] = [`      <key>Hour</key><integer>${spec.hour}</integer>`, `      <key>Minute</key><integer>${spec.minute}</integer>`]
  if (spec.frequency === 'weekly')
    calendar.push(`      <key>Weekday</key><integer>${spec.weekday}</integer>`)
  if (spec.frequency === 'monthly')
    calendar.push(`      <key>Day</key><integer>${spec.day}</integer>`)

  const args = runner.argv.map(arg => `    <string>${xmlEscape(arg)}</string>`).join('\n')
  const env = Object.entries(runner.env ?? {})
    .map(([key, value]) => `    <key>${xmlEscape(key)}</key>\n    <string>${xmlEscape(value)}</string>`)
    .join('\n')

  const log = scheduleLogPath()
  const workingDirectory = runner.workingDirectory
    ? `  <key>WorkingDirectory</key>\n  <string>${xmlEscape(runner.workingDirectory)}</string>\n`
    : ''

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${SCHEDULE_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${args}
  </array>
${env ? `  <key>EnvironmentVariables</key>\n  <dict>\n${env}\n  </dict>\n` : ''}${workingDirectory}  <key>StartCalendarInterval</key>
  <dict>
${calendar.join('\n')}
  </dict>
  <key>RunAtLoad</key>
  <false/>
  <key>ProcessType</key>
  <string>Background</string>
  <key>LowPriorityIO</key>
  <true/>
  <key>Nice</key>
  <integer>10</integer>
  <key>StandardOutPath</key>
  <string>${xmlEscape(log)}</string>
  <key>StandardErrorPath</key>
  <string>${xmlEscape(log)}</string>
</dict>
</plist>
`
}

export interface ScheduleStatus {
  installed: boolean
  loaded: boolean
  plistPath: string
  logPath: string
}

export async function scheduleStatus(): Promise<ScheduleStatus> {
  if (process.platform === 'win32') {
    const wrapper = windowsWrapperPath()
    const logPath = scheduleLogPath('win32')
    const query = await execFile(['schtasks.exe', '/Query', '/TN', WINDOWS_TASK_NAME], { timeout: 5000 })
    const loaded = query.ok
    return {
      installed: loaded || pathExists(wrapper),
      loaded,
      plistPath: wrapper,
      logPath,
    }
  }

  if (process.platform !== 'darwin') {
    return {
      installed: false,
      loaded: false,
      plistPath: '',
      logPath: scheduleLogPath(),
    }
  }

  const file = plistPath()
  const installed = pathExists(file)

  let loaded = false
  if (installed) {
    const result = await exec(`launchctl list | grep ${shellEscape(SCHEDULE_LABEL)}`, { timeout: 5000 })
    loaded = result.stdout.includes(SCHEDULE_LABEL)
  }

  return { installed, loaded, plistPath: file, logPath: scheduleLogPath('darwin') }
}

/**
 * Write the schedule definition and register it with launchd (macOS) or Task
 * Scheduler (Windows).
 *
 * On macOS, `bootout` runs before `bootstrap` because launchd refuses to
 * bootstrap a label it already knows. On Windows, `/F` replaces the existing
 * task in place.
 */
export async function installSchedule(spec: ScheduleSpec, runner: ScheduleRunner): Promise<{ ok: boolean, error?: string }> {
  if (runner.argv.length === 0)
    return { ok: false, error: 'No runner to schedule' }

  if (process.platform === 'win32') {
    const wrapper = windowsWrapperPath()
    const logPath = scheduleLogPath('win32')
    try {
      fs.mkdirSync(path.win32.dirname(wrapper), { recursive: true })
      fs.mkdirSync(path.win32.dirname(logPath), { recursive: true })
      fs.writeFileSync(wrapper, buildWindowsWrapperScript(runner, logPath), 'utf8')
    }
    catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }

    const res = await execFile(['schtasks.exe', ...buildWindowsTaskArgs(spec, wrapper)], { timeout: 10_000 })
    if (!res.ok)
      return { ok: false, error: res.stderr.trim() || res.stdout.trim() || 'Windows Task Scheduler refused the scheduled task' }
    return { ok: true }
  }

  if (process.platform !== 'darwin')
    return { ok: false, error: 'Scheduled cleaning is supported on macOS and Windows.' }

  const file = plistPath()

  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.mkdirSync(path.dirname(scheduleLogPath('darwin')), { recursive: true })
    fs.writeFileSync(file, buildPlist(spec, runner), 'utf8')
  }
  catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }

  const domain = `gui/${os.userInfo().uid}`
  await exec(`launchctl bootout ${domain}/${shellEscape(SCHEDULE_LABEL)} 2>/dev/null`, { timeout: 8000 })
  const result = await exec(`launchctl bootstrap ${domain} ${shellEscape(file)}`, { timeout: 8000 })

  if (!result.ok) {
    // `bootstrap` is the modern verb; `load -w` is the one that works on the
    // odd machine where the user's GUI domain is not reachable from here.
    const legacy = await exec(`launchctl load -w ${shellEscape(file)}`, { timeout: 8000 })
    if (!legacy.ok)
      return { ok: false, error: legacy.stderr || result.stderr || 'launchctl refused the agent' }
  }

  return { ok: true }
}

export async function removeSchedule(): Promise<{ ok: boolean, error?: string }> {
  if (process.platform === 'win32') {
    const wrapper = windowsWrapperPath()
    await execFile(['schtasks.exe', '/Delete', '/TN', WINDOWS_TASK_NAME, '/F'], { timeout: 8000 })
    try {
      if (pathExists(wrapper))
        fs.unlinkSync(wrapper)
    }
    catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
    return { ok: true }
  }

  if (process.platform !== 'darwin')
    return { ok: true }

  const file = plistPath()
  const domain = `gui/${os.userInfo().uid}`

  await exec(`launchctl bootout ${domain}/${shellEscape(SCHEDULE_LABEL)} 2>/dev/null`, { timeout: 8000 })
  await exec(`launchctl unload -w ${shellEscape(file)} 2>/dev/null`, { timeout: 8000 })

  try {
    if (pathExists(file))
      fs.unlinkSync(file)
  }
  catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }

  return { ok: true }
}

/** The tail of the schedule log, for the UI to show what the last run did. */
export function readScheduleLog(lines = 40): string {
  try {
    const raw = fs.readFileSync(scheduleLogPath(), 'utf8')
    return raw.split('\n').slice(-lines).join('\n')
  }
  catch {
    return ''
  }
}
