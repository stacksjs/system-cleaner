import { afterEach, describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'
import {
  buildWindowsTaskArgs,
  buildWindowsWrapperScript,
  normalizeSchedule,
  scheduleLogPath,
  WINDOWS_TASK_NAME,
  windowsWrapperPath,
} from '../packages/clean/src/schedule'
import { scheduleRunner } from '../app/Support/Cleanup/schedule'
import { failureLine, runCommandToLog } from '../app/Support/Packages/jobs'

const tempDirs: string[] = []
function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-win-sched-'))
  tempDirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of tempDirs.splice(0))
    fs.rmSync(dir, { recursive: true, force: true })
})

describe('Windows Task Scheduler helpers', () => {
  it('resolves schedule log and wrapper paths per platform', () => {
    expect(scheduleLogPath('darwin', '/Users/chris', {}))
      .toBe('/Users/chris/Library/Logs/SystemCleaner/schedule.log')
    expect(scheduleLogPath('win32', String.raw`C:\Users\chris`, { LOCALAPPDATA: String.raw`D:\Local` }))
      .toBe(String.raw`D:\Local\SystemCleaner\logs\schedule.log`)
    expect(scheduleLogPath('win32', String.raw`C:\Users\chris`, {}))
      .toBe(String.raw`C:\Users\chris\AppData\Local\SystemCleaner\logs\schedule.log`)
    expect(scheduleLogPath('linux', '/home/chris', {}))
      .toBe('/home/chris/.local/state/SystemCleaner/schedule.log')

    expect(windowsWrapperPath(String.raw`C:\Users\chris`, { LOCALAPPDATA: String.raw`D:\Local` }))
      .toBe(String.raw`D:\Local\SystemCleaner\run-schedule.cmd`)
  })

  it('builds a safe CRLF batch wrapper with escaped env vars and log redirection', () => {
    const script = buildWindowsWrapperScript(
      {
        argv: [String.raw`C:\Program Files\SystemCleaner\SystemCleaner.exe`, 'agent', '--run-schedule'],
        env: {
          SYSTEM_CLEANER_AGENT: '1',
          DB_DATABASE_PATH: String.raw`C:\Users\chris\100%Clean\db.sqlite`,
          'BAD-KEY': 'ignored',
        },
        workingDirectory: String.raw`C:\Program Files\SystemCleaner`,
      },
      String.raw`C:\Users\chris\AppData\Local\SystemCleaner\logs\schedule.log`,
    )

    expect(script).toContain('\r\n')
    expect(script).toContain('set "SYSTEM_CLEANER_AGENT=1"')
    expect(script).toContain(String.raw`set "DB_DATABASE_PATH=C:\Users\chris\100%%Clean\db.sqlite"`)
    expect(script).not.toContain('BAD-KEY')
    expect(script).toContain(String.raw`cd /d "C:\Program Files\SystemCleaner"`)
    expect(script).toContain(String.raw`"C:\Program Files\SystemCleaner\SystemCleaner.exe" "agent" "--run-schedule" >> "C:\Users\chris\AppData\Local\SystemCleaner\logs\schedule.log" 2>&1`)
  })

  it('builds schtasks.exe arguments for daily, weekly, and monthly specs', () => {
    const wrapper = String.raw`C:\Users\Jane Doe\AppData\Local\SystemCleaner\run-schedule.cmd`

    expect(buildWindowsTaskArgs(normalizeSchedule({ frequency: 'daily', hour: 4, minute: 5 }), wrapper)).toEqual([
      '/Create',
      '/F',
      '/TN',
      WINDOWS_TASK_NAME,
      '/TR',
      `cmd.exe /d /c "${wrapper}"`,
      '/ST',
      '04:05',
      '/SC',
      'DAILY',
    ])

    expect(buildWindowsTaskArgs(normalizeSchedule({ frequency: 'weekly', weekday: 3, hour: 22, minute: 0 }), wrapper))
      .toContain('WED')

    expect(buildWindowsTaskArgs(normalizeSchedule({ frequency: 'monthly', day: 15, hour: 1, minute: 30 }), wrapper))
      .toEqual([
        '/Create',
        '/F',
        '/TN',
        WINDOWS_TASK_NAME,
        '/TR',
        `cmd.exe /d /c "${wrapper}"`,
        '/ST',
        '01:30',
        '/SC',
        'MONTHLY',
        '/D',
        '15',
      ])
  })
})

describe('scheduleRunner across darwin and win32', () => {
  it('recognizes SystemCleaner and legacy agent binaries on both macOS and Windows', () => {
    const winApp = scheduleRunner({
      executable: String.raw`C:\Program Files\SystemCleaner\SystemCleaner.exe`,
      platform: 'win32',
      cwd: String.raw`C:\Program Files\SystemCleaner`,
      env: { DB_DATABASE_PATH: String.raw`data\stacks.sqlite` },
    })
    expect(winApp.argv).toEqual([String.raw`C:\Program Files\SystemCleaner\SystemCleaner.exe`, 'agent', '--run-schedule'])
    expect(winApp.env?.DB_DATABASE_PATH).toBe(String.raw`C:\Program Files\SystemCleaner\data\stacks.sqlite`)

    const winLegacy = scheduleRunner({
      executable: String.raw`C:\App\system-cleaner-agent.exe`,
      platform: 'win32',
      cwd: String.raw`C:\App`,
      env: {},
    })
    expect(winLegacy.argv).toEqual([String.raw`C:\App\system-cleaner-agent.exe`, '--run-schedule'])

    const macApp = scheduleRunner({
      executable: '/Applications/SystemCleaner.app/Contents/MacOS/SystemCleaner',
      platform: 'darwin',
      cwd: '/Applications/SystemCleaner.app/Contents/MacOS',
      env: {},
    })
    expect(macApp.argv).toEqual(['/Applications/SystemCleaner.app/Contents/MacOS/SystemCleaner', 'agent', '--run-schedule'])

    const devWin = scheduleRunner({
      executable: String.raw`C:\Users\chris\.bun\bin\bun.exe`,
      platform: 'win32',
      cwd: String.raw`C:\Code\system-cleaner`,
      entryPath: String.raw`C:\Code\system-cleaner\app\Desktop\server.ts`,
      env: {},
    })
    expect(devWin.argv).toEqual([
      String.raw`C:\Users\chris\.bun\bin\bun.exe`,
      String.raw`C:\Code\system-cleaner\app\Desktop\server.ts`,
      '--run-schedule',
    ])
  })
})

describe('cross-platform package job runner', () => {
  it('detects both POSIX sudo errors and Windows elevation errors', () => {
    expect(failureLine('sudo: a terminal is required to read the password')).toContain('administrator password')
    expect(failureLine('Installer failed: Access is denied.')).toBe('This one needs administrator rights. Update it from an elevated terminal.')
    expect(failureLine('This package requires elevation to install.')).toContain('administrator rights')
  })

  it('streams stdout and stderr directly to a log file without /bin/sh in Windows mode', async () => {
    const dir = makeTempDir()
    const log = path.join(dir, 'out.log')
    const controller = new AbortController()

    const okRes = await runCommandToLog(
      [process.execPath, '-e', 'console.log("step-1"); console.error("warn-2")'],
      log,
      controller.signal,
      'win32',
    )
    expect(okRes).toEqual({ ok: true, exitCode: 0, notFound: false })
    const logged = fs.readFileSync(log, 'utf8')
    expect(logged).toContain('step-1')
    expect(logged).toContain('warn-2')

    const missing = await runCommandToLog(['surely-not-a-real-windows-binary'], path.join(dir, 'missing.log'), controller.signal, 'win32')
    expect(missing.ok).toBe(false)
    expect(missing.notFound).toBe(true)

    const cancelController = new AbortController()
    const cancelLog = path.join(dir, 'cancel.log')
    setTimeout(() => cancelController.abort(), 80)
    const cancelled = await runCommandToLog(
      [process.execPath, '-e', 'setTimeout(() => {}, 10000)'],
      cancelLog,
      cancelController.signal,
      'win32',
    )
    expect(cancelled.ok).toBe(false)
  })
})
