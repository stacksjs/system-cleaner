import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { execFile } from '@system-cleaner/core'

/**
 * Package upgrades as background jobs.
 *
 * An upgrade takes as long as its downloads do. Run inside a request it needed
 * a deadline, and the deadline killed `brew` outright, sometimes with an app
 * half replaced. Here nothing is stopped unless someone asks, and then with an
 * interrupt, which Homebrew answers by putting things back.
 *
 * One runs at a time: Homebrew locks itself, so a second would only fail.
 *
 * Output goes to a file rather than a pipe. If the app quits mid-upgrade, a
 * pipe would close under `brew` and end it; a file lets it finish.
 */
export type PackageJobState = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'

export interface PackageJob {
  id: string
  /** What the screen calls this row, e.g. `cask:firefox`. One live job per key. */
  key: string
  state: PackageJobState
  /** The last line the tool printed, so a long download shows some life. */
  line: string
  startedAt: number
  finishedAt: number | null
  version?: string
  error?: string
}

export interface PackageJobRequest {
  key: string
  /** Commands to try in order; the next runs only if `retryWhen` says so. */
  commands: string[][]
  retryWhen?: (output: string) => boolean
  /** Asked for once the upgrade succeeded. */
  version?: () => Promise<string>
  onSettled?: (job: PackageJob) => void
}

const KEEP_FINISHED = 50
const LINE_LENGTH = 200

interface Entry {
  job: PackageJob
  request: PackageJobRequest
  abort: AbortController
  done: Promise<PackageJob>
}

// eslint-disable-next-line no-control-regex
const ESCAPES = /\x1B\[[0-9;?]*[A-Za-z]/g

/** The last line of a log, as a person would see it: progress bars redraw with a bare return. */
export function lastLine(output: string): string {
  const lines = output.replace(ESCAPES, '').split(/[\r\n]+/).map(line => line.trim()).filter(Boolean)
  return (lines.pop() ?? '').slice(0, LINE_LENGTH)
}

/** Homebrew prints the reason on an `Error:` line and often a hint after it. */
export function failureLine(output: string): string {
  const lines = output.replace(ESCAPES, '').split(/[\r\n]+/).map(line => line.trim()).filter(Boolean)
  if (lines.some(line => /sudo: .*(?:terminal|password)/i.test(line)))
    return 'This one needs an administrator password. Update it from Terminal.'
  const reason = lines.find(line => /^error:/i.test(line))
  return (reason ? reason.replace(/^error:\s*/i, '') : lines.pop() ?? '').slice(0, LINE_LENGTH)
}

function readTail(file: string, bytes = 64 * 1024): string {
  let fd: number | undefined
  try {
    fd = fs.openSync(file, 'r')
    const size = fs.fstatSync(fd).size
    const length = Math.min(size, bytes)
    if (length === 0) return ''
    const buffer = new Uint8Array(length)
    const read = fs.readSync(fd, buffer, 0, length, size - length)
    return new TextDecoder().decode(buffer.subarray(0, read))
  }
  catch {
    return ''
  }
  finally {
    if (fd !== undefined) fs.closeSync(fd)
  }
}

export function createPackageJobs() {
  const entries = new Map<string, Entry>()
  let queue: Promise<unknown> = Promise.resolve()
  let counter = 0

  const live = (job: PackageJob) => job.state === 'queued' || job.state === 'running'

  async function run(entry: Entry): Promise<void> {
    const { job, request, abort } = entry
    if (abort.signal.aborted) {
      job.state = 'cancelled'
      return
    }
    job.state = 'running'
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'systemcleaner-packages-'))
    const log = path.join(folder, 'output.log')
    const progress = setInterval(() => { job.line = lastLine(readTail(log, 8 * 1024)) || job.line }, 700)
    try {
      let ok = false
      let output = ''
      for (const [index, command] of request.commands.entries()) {
        if (index > 0 && !request.retryWhen?.(output)) break
        // The shell only redirects, then becomes the command. The words stay
        // separate arguments, so a package name is never read as shell.
        const result = await execFile(['/bin/sh', '-c', 'exec "$@" > "$0" 2>&1', log, ...command], {
          timeout: Number.POSITIVE_INFINITY,
          signal: abort.signal,
          processGroup: true,
        })
        output = readTail(log)
        ok = result.ok
        if (ok || abort.signal.aborted) break
        if (result.exitCode === 127) output = `Error: ${command[0]} is not installed`
      }
      job.line = lastLine(output)
      if (ok) {
        job.version = await request.version?.().catch(() => undefined)
        job.state = 'completed'
      }
      else if (abort.signal.aborted) {
        job.state = 'cancelled'
      }
      else {
        job.state = 'failed'
        job.error = failureLine(output) || 'The upgrade failed'
      }
    }
    catch (error) {
      job.state = 'failed'
      job.error = error instanceof Error ? error.message : String(error)
    }
    finally {
      clearInterval(progress)
      fs.rmSync(folder, { recursive: true, force: true })
    }
  }

  function trim(): void {
    const finished = [...entries.values()].filter(entry => !live(entry.job))
    for (const entry of finished.slice(0, Math.max(0, finished.length - KEEP_FINISHED)))
      entries.delete(entry.job.id)
  }

  return {
    /** Queue an upgrade, or return the one already queued for the same thing. */
    start(request: PackageJobRequest): PackageJob {
      for (const entry of entries.values()) {
        if (entry.job.key === request.key && live(entry.job)) return { ...entry.job }
      }
      const job: PackageJob = {
        id: `${Date.now().toString(36)}-${++counter}`,
        key: request.key,
        state: 'queued',
        line: '',
        startedAt: Date.now(),
        finishedAt: null,
      }
      const entry = { job, request, abort: new AbortController() } as Entry
      entry.done = queue.then(() => run(entry)).then(() => {
        job.finishedAt = Date.now()
        try { request.onSettled?.(job) }
        catch { /* Bookkeeping must not stop the queue. */ }
        trim()
        return { ...job }
      })
      queue = entry.done
      entries.set(job.id, entry)
      return { ...job }
    },

    list(): PackageJob[] {
      return [...entries.values()].map(entry => ({ ...entry.job }))
    },

    /** False when it already finished or never existed. */
    cancel(id: string): boolean {
      const entry = entries.get(id)
      if (!entry || !live(entry.job)) return false
      entry.abort.abort()
      return true
    },

    settled(id: string): Promise<PackageJob> | undefined {
      return entries.get(id)?.done
    },
  }
}

export const packageJobs = createPackageJobs()
