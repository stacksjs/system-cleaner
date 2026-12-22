import { afterEach, describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'
import { createPackageJobs, failureLine, lastLine } from '../app/Support/Packages/jobs'

/**
 * Upgrades run in the background. They used to run inside the request, whose
 * five or ten minute limit force-killed Homebrew part way through an install.
 */
const folders: string[] = []
function workFolder(): string {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'package-jobs-'))
  folders.push(folder)
  return folder
}
afterEach(() => { for (const folder of folders.splice(0)) fs.rmSync(folder, { recursive: true, force: true }) })

const sh = (script: string, ...args: string[]) => ['/bin/sh', '-c', script, 'sh', ...args]
async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !check(); i++) await Bun.sleep(25)
  expect(check()).toBe(true)
}

// Homebrew and Pantry, run through /bin/sh. Windows has none of the three.
describe.skipIf(process.platform === 'win32')('package jobs', () => {
  it('answers before the upgrade is done and reports the result later', async () => {
    const jobs = createPackageJobs()
    const settled: string[] = []
    const job = jobs.start({
      key: 'formula:jq',
      commands: [sh('sleep 0.2; echo ==\\> Upgrading jq')],
      version: async () => '1.9',
      onSettled: done => settled.push(done.state),
    })
    expect(job.state).toBe('queued')
    expect(await jobs.settled(job.id)).toMatchObject({ state: 'completed', version: '1.9', line: '==> Upgrading jq' })
    expect(settled).toEqual(['completed'])
  })

  it('shows what the tool is doing while it runs', async () => {
    const jobs = createPackageJobs()
    const job = jobs.start({ key: 'formula:a', commands: [sh('echo Downloading; sleep 1.5')] })
    await until(() => jobs.list()[0].line === 'Downloading')
    expect(jobs.list()[0].state).toBe('running')
    jobs.cancel(job.id)
    await jobs.settled(job.id)
  })

  it('runs one at a time and joins a second request for the same package', async () => {
    const jobs = createPackageJobs()
    const log = path.join(workFolder(), 'order')
    const step = (name: string) => [sh('echo start-$1 >> "$2"; sleep 0.15; echo end-$1 >> "$2"', name, log)]
    const first = jobs.start({ key: 'cask:a', commands: step('a') })
    expect(jobs.start({ key: 'cask:a', commands: step('a') }).id).toBe(first.id)
    const second = jobs.start({ key: 'cask:b', commands: step('b') })
    await jobs.settled(second.id)
    expect(fs.readFileSync(log, 'utf8').trim().split('\n')).toEqual(['start-a', 'end-a', 'start-b', 'end-b'])
  })

  it('interrupts on cancel so the tool can clean up, and carries on with the queue', async () => {
    const jobs = createPackageJobs()
    const folder = workFolder()
    const cleaned = path.join(folder, 'cleaned')
    const ready = path.join(folder, 'ready')
    // Like brew, a child does the work and the parent tidies up on Ctrl-C.
    const job = jobs.start({ key: 'cask:a', commands: [sh('trap \'echo yes > "$1"; exit 130\' INT; touch "$2"; sleep 30 & wait', cleaned, ready)] })
    const next = jobs.start({ key: 'cask:b', commands: [sh('true')] })
    await until(() => fs.existsSync(ready))
    expect(jobs.cancel(job.id)).toBe(true)
    expect((await jobs.settled(job.id))?.state).toBe('cancelled')
    expect(fs.readFileSync(cleaned, 'utf8').trim()).toBe('yes')
    expect((await jobs.settled(next.id))?.state).toBe('completed')
    expect(jobs.cancel(job.id)).toBe(false)
  })

  it('never starts a job cancelled while it waited', async () => {
    const jobs = createPackageJobs()
    const marker = path.join(workFolder(), 'ran')
    jobs.start({ key: 'cask:a', commands: [sh('sleep 0.2')] })
    const waiting = jobs.start({ key: 'cask:b', commands: [sh('touch "$1"', marker)] })
    jobs.cancel(waiting.id)
    expect((await jobs.settled(waiting.id))?.state).toBe('cancelled')
    expect(fs.existsSync(marker)).toBe(false)
  })

  it('gives the tool\'s reason when it fails, and says when it is not installed', async () => {
    const jobs = createPackageJobs()
    const failing = jobs.start({ key: 'a', commands: [sh('echo "Error: jq 1.9 is already locked"; echo "Please wait."; exit 1')] })
    expect(await jobs.settled(failing.id)).toMatchObject({ state: 'failed', error: 'jq 1.9 is already locked' })
    const missing = jobs.start({ key: 'b', commands: [['surely-not-a-real-tool', 'upgrade']] })
    expect(await jobs.settled(missing.id)).toMatchObject({ state: 'failed', error: 'surely-not-a-real-tool is not installed' })
  })

  it('falls back to installing a cask Homebrew does not have, and only then', async () => {
    const jobs = createPackageJobs()
    const retryWhen = (output: string) => output.includes('not installed')
    const install = sh('echo installed')
    const adopted = jobs.start({ key: 'a', commands: [sh('echo "Error: Cask is not installed"; exit 1'), install], retryWhen })
    expect((await jobs.settled(adopted.id))?.state).toBe('completed')
    const refused = jobs.start({ key: 'b', commands: [sh('echo "Error: no space left"; exit 1'), install], retryWhen })
    expect(await jobs.settled(refused.id)).toMatchObject({ state: 'failed', error: 'no space left' })
  })

  it('passes a package name as one argument, never as shell', async () => {
    const jobs = createPackageJobs()
    const marker = path.join(workFolder(), 'owned')
    const job = jobs.start({ key: 'a', commands: [['/bin/echo', `$(touch ${marker}); x`]] })
    expect((await jobs.settled(job.id))?.line).toBe(`$(touch ${marker}); x`)
    expect(fs.existsSync(marker)).toBe(false)
  })
})

it('reads the last line past progress bars and colour codes', () => {
  expect(lastLine('Fetching\n\x1B[34m#### 12%\r######## 48%\x1B[0m\r\n')).toBe('######## 48%')
  expect(failureLine('sudo: a terminal is required to read the password')).toContain('administrator password')
})
