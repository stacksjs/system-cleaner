import { execSync as nodeExecSync } from 'node:child_process'
import * as fs from 'node:fs'
import process from 'node:process'
import type { ExecOptions, ExecResult } from './types'

const DEFAULT_TIMEOUT = 10_000
const DEFAULT_MAX_BUFFER = 16 * 1024 * 1024

/**
 * How long to keep reading once a timed-out command has been killed.
 *
 * Whatever it had already written is still in the pipe, and with the whole
 * group dead the pipe closes at once. The bound is for a descendant that
 * escaped the kill and holds the pipe open.
 */
const DRAIN_AFTER_KILL_MS = 100

/** How long a cancelled command has to clean up before it is killed. */
const CANCEL_GRACE_MS = 15_000

/** Returned when the deadline passes before the command produced a result. */
const TIMED_OUT = Symbol('exec-timed-out')

export interface RunOptions extends ExecOptions {
  /**
   * Run the command as the leader of its own process group, so a timeout can
   * kill everything it started. Defaults to on, except on Windows and when
   * this process has a controlling terminal; see {@link hasControllingTerminal}.
   */
  processGroup?: boolean
  /**
   * Stop the command early. It gets an interrupt first, as Ctrl-C would send,
   * so a package manager can put back what it was replacing; only one that
   * ignores that for `CANCEL_GRACE_MS` is killed.
   */
  signal?: AbortSignal
}

export interface RunResult extends ExecResult {
  /**
   * The deadline passed and the command was killed. `stdout` then holds what
   * it had written by that point, untrimmed: a missing final newline is how a
   * caller tells a complete last line from one cut off mid-write. Always set
   * by {@link execFile}; optional so a stand-in for it need not be.
   */
  timedOut?: boolean
}

interface BoundedRead {
  /** Settles when the stream ends. */
  done: Promise<void>
  /** Everything kept so far, readable before `done`. */
  text: () => string
  cancel: () => void
}

/**
 * Drain a stream up to `maxBytes` so a runaway child process cannot OOM the
 * host, while still consuming the pipe until EOF so the child never blocks on
 * a full pipe buffer.
 */
function readStreamBounded(stream: ReadableStream<Uint8Array>, maxBytes: number): BoundedRead {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let keptBytes = 0
  const chunks: string[] = []

  async function drain(): Promise<void> {
    try {
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        if (!value || value.byteLength === 0) continue
        if (keptBytes < maxBytes) {
          const remaining = maxBytes - keptBytes
          const slice = value.byteLength <= remaining ? value : value.subarray(0, remaining)
          chunks.push(decoder.decode(slice, { stream: true }))
          keptBytes += slice.byteLength
        }
      }
      const tail = decoder.decode()
      if (tail) chunks.push(tail)
    }
    finally {
      try { reader.releaseLock() }
      catch {}
    }
  }

  return {
    done: drain(),
    text: () => chunks.join(''),
    // Through the reader: a locked stream refuses to be cancelled directly.
    cancel: () => {
      try { void Promise.resolve(reader.cancel()).catch(() => {}) }
      catch { /* Already released. */ }
    },
  }
}

let controllingTerminal: boolean | undefined

/**
 * Whether this process was started from a terminal it can still talk to.
 *
 * Giving a child its own group means `setsid`, which also takes the terminal
 * away from it. In the CLI that would break two things people rely on: `sudo`
 * could no longer ask for a password, and Ctrl-C would stop us and leave the
 * command running. The app's agent has no terminal and loses nothing.
 *
 * Opening `/dev/tty` rather than `isatty`, which the packaged runtime stubs
 * out and which answers about a file descriptor instead of the session.
 */
function hasControllingTerminal(): boolean {
  if (controllingTerminal === undefined) {
    try {
      fs.closeSync(fs.openSync('/dev/tty', 'r'))
      controllingTerminal = true
    }
    catch {
      controllingTerminal = false
    }
  }
  return controllingTerminal
}

/**
 * SIGKILL the process group `pid` leads. False when it does not lead one.
 *
 * The probe is what makes the negative pid safe. A group numbered `pid` exists
 * only if that child became its leader, which it did not if the runtime
 * ignored `detached`. It can never be our own group: the kernel does not hand
 * out a pid that is still in use as a group id.
 *
 * The leader may already have exited. Its group outlives it for as long as
 * anything it started is running, which is exactly the case worth reaping.
 */
function killProcessGroup(pid: number | undefined, signal: NodeJS.Signals = 'SIGKILL'): boolean {
  if (process.platform === 'win32' || pid === undefined || !Number.isInteger(pid) || pid <= 1 || pid === process.pid)
    return false
  try {
    process.kill(-pid, 0)
    process.kill(-pid, signal)
    return true
  }
  catch {
    return false
  }
}

function spawnPiped(argv: string[], options: RunOptions, detached: boolean) {
  return Bun.spawn(argv, {
    stdout: 'pipe',
    stderr: 'pipe',
    cwd: options.cwd,
    // Always spelled out. Left to itself the runtime hands over the environment
    // this process *started* with, including what it has since deleted.
    env: { ...process.env, ...options.env },
    ...(detached ? { detached: true } : {}),
  })
}

/**
 * Execute a shell command asynchronously using Bun.spawn.
 *
 * **POSIX only, and not by accident.** Everything here goes through `sh -c`,
 * and Windows has no `sh`. It is on the PATH of a developer machine with Git
 * for Windows installed and absent from everyone else's, so a feature built
 * on this works for whoever wrote it and silently returns nothing for the
 * rest — which is the shape of a bug that passes CI and ships.
 *
 * The spawn fails ENOENT and the catch below turns it into `ok: false`, so
 * nothing here is unsafe. It is just unavailable, and a caller that treats an
 * empty result as a fact about the machine rather than about the shell will
 * report a clean disk or an idle system. Every capability in ./platform that
 * depends on this is false on Windows for that reason; see ./disks for what
 * replacing one of them looks like.
 *
 * The deadline bounds the call, not just the shell. `proc.kill()` signals the
 * `sh` we spawned, and `sh -c` only *becomes* the command when it can exec it
 * away — a single simple command. Give it a pipeline or two statements and it
 * forks instead, so killing the shell leaves a grandchild holding the write
 * end of both pipes, and reading them to EOF blocks until that grandchild
 * exits on its own. The timeout then did nothing at all. Measured before this
 * changed, all with `timeout: 200`:
 *
 *     sleep 5              203ms   killing sh killed it
 *     sleep 5 | cat       5021ms   ran to completion
 *     sleep 5; echo done  5016ms   ran to completion
 *
 * So race the deadline against the read rather than trusting the kill to end
 * it, and run the command in its own process group so the kill reaches the
 * grandchildren too. Where a group is not available (a runtime that ignores
 * `detached`, Windows, or a terminal session, see `hasControllingTerminal`) a
 * forked grandchild can still outlive the call, but it no longer holds the
 * caller.
 *
 * Timer is always cleared via try/finally to prevent leaks.
 */
export function exec(command: string, options: RunOptions = {}): Promise<RunResult> {
  return execFile(['sh', '-c', command], options)
}

/** Run an executable directly and bound both output collection and exit. */
export async function execFile(argv: string[], options: RunOptions = {}): Promise<RunResult> {
  const timeout = options.timeout ?? DEFAULT_TIMEOUT
  const maxBuffer = options.maxBuffer ?? DEFAULT_MAX_BUFFER
  const grouped = process.platform !== 'win32' && (options.processGroup ?? !hasControllingTerminal())
  let timer: ReturnType<typeof setTimeout> | undefined
  let graceTimer: ReturnType<typeof setTimeout> | undefined
  let onAbort: (() => void) | undefined

  try {
    let proc: ReturnType<typeof spawnPiped>
    try {
      proc = spawnPiped(argv, options, grouped)
    }
    catch (err) {
      // Either the command does not exist, which throws again below, or this
      // runtime rejects `detached`, which must not cost us the command.
      if (!grouped)
        throw err
      proc = spawnPiped(argv, options, false)
    }

    const stdout = readStreamBounded(proc.stdout as ReadableStream<Uint8Array>, maxBuffer)
    const stderr = readStreamBounded(proc.stderr as ReadableStream<Uint8Array>, maxBuffer)
    const collected = Promise.all([stdout.done, stderr.done]).then(() => proc.exited)

    const send = (signal: NodeJS.Signals) => {
      if (grouped && killProcessGroup(proc.pid, signal))
        return
      try { proc.kill(signal) }
      catch { /* The child can exit before the signal reaches it. */ }
    }

    const deadline = new Promise<typeof TIMED_OUT>((resolve) => {
      // `Infinity` means no deadline; setTimeout would read it as zero.
      if (Number.isFinite(timeout)) {
        timer = setTimeout(() => {
          resolve(TIMED_OUT)
          send('SIGKILL')
        }, timeout)
      }
    })

    onAbort = () => {
      send('SIGINT')
      graceTimer = setTimeout(() => send('SIGKILL'), CANCEL_GRACE_MS)
    }
    if (options.signal?.aborted) onAbort()
    else options.signal?.addEventListener('abort', onAbort, { once: true })

    const settled = await Promise.race([collected, deadline])

    if (settled === TIMED_OUT) {
      // Avoid unhandled rejections if stream reads fail after SIGKILL.
      const drained = collected.then(() => {}, () => {})
      await Promise.race([
        drained,
        new Promise<void>((resolve) => { timer = setTimeout(resolve, DRAIN_AFTER_KILL_MS) }),
      ])
      const partial = stdout.text()
      // Release the pipes promptly if something still holds the other end.
      stdout.cancel()
      stderr.cancel()
      return {
        stdout: partial,
        stderr: `timed out after ${timeout}ms`,
        exitCode: -1,
        ok: false,
        timedOut: true,
      }
    }

    return {
      stdout: stdout.text().trim(),
      stderr: stderr.text().trim(),
      exitCode: settled,
      ok: settled === 0,
      timedOut: false,
    }
  }
  catch (err) {
    return {
      stdout: '',
      stderr: err instanceof Error ? err.message : String(err),
      exitCode: 1,
      ok: false,
      timedOut: false,
    }
  }
  finally {
    if (graceTimer) clearTimeout(graceTimer)
    if (onAbort) options.signal?.removeEventListener('abort', onAbort)
    if (timer)
      clearTimeout(timer)
  }
}

export interface ExecSyncResult {
  stdout: string
  stderr: string
  ok: boolean
}

/**
 * Execute a shell command synchronously, returning stdout/stderr and an
 * `ok` flag. Use this when callers need to distinguish "command failed"
 * from "command produced empty output" — the legacy `execSync` below
 * collapses those cases and silently returns `''`, which has bitten us
 * with fallbacks like `parseInt(execSync(...)) || cpus.length` masking
 * real failures (e.g. `hw.physicalcpu` lookup quietly returning logical
 * core count).
 */
export function execSyncResult(command: string, options: ExecOptions = {}): ExecSyncResult {
  try {
    const stdout = nodeExecSync(command, {
      encoding: (options.encoding ?? 'utf8') as BufferEncoding,
      timeout: options.timeout ?? DEFAULT_TIMEOUT,
      cwd: options.cwd,
      env: options.env ? { ...process.env, ...options.env } : undefined,
      stdio: ['pipe', 'pipe', 'pipe'],
    }).trim()
    return { stdout, stderr: '', ok: true }
  }
  catch (err) {
    const e = err as { stderr?: Buffer | string, message?: string }
    const stderr = (e.stderr ? e.stderr.toString().trim() : '') || e.message || ''
    return { stdout: '', stderr, ok: false }
  }
}

/**
 * Execute a shell command synchronously, returning stdout (or `''` on
 * failure). Prefer {@link execSyncResult} when the empty-string fallback
 * would mask a failure.
 */
export function execSync(command: string, options: ExecOptions = {}): string {
  return execSyncResult(command, options).stdout
}

/**
 * Execute a command and return parsed lines
 */
export async function execLines(command: string, options: ExecOptions = {}): Promise<string[]> {
  const result = await exec(command, options)
  if (!result.ok || !result.stdout)
    return []
  return result.stdout.split('\n').filter(Boolean)
}

/**
 * Execute a command, returning a fallback value on failure
 */
export async function execOr<T>(command: string, fallback: T, parse: (stdout: string) => T, options: ExecOptions = {}): Promise<T> {
  const result = await exec(command, options)
  if (!result.ok || !result.stdout)
    return fallback
  try {
    return parse(result.stdout)
  }
  catch {
    return fallback
  }
}

/**
 * Sanitize a string for safe use in shell commands (prevents injection).
 * Wraps in single quotes and escapes any embedded single quotes.
 */
// eslint-disable-next-line pickier/no-unused-vars
export function shellEscape(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`
}
