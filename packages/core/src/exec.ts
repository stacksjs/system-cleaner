import { execSync as nodeExecSync } from 'node:child_process'
import type { ExecOptions, ExecResult } from './types'

const DEFAULT_TIMEOUT = 10_000
const DEFAULT_MAX_BUFFER = 16 * 1024 * 1024

/** Returned when the deadline passes before the command produced a result. */
const TIMED_OUT = Symbol('exec-timed-out')

/**
 * Drain a stream up to `maxBytes` so a runaway child process cannot OOM the
 * host, while still consuming the pipe until EOF so the child never blocks on
 * a full pipe buffer.
 */
async function readStreamBounded(stream: ReadableStream<Uint8Array>, maxBytes: number): Promise<string> {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let keptBytes = 0
  const chunks: string[] = []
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
  return chunks.join('')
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
 * it. A forked grandchild can still outlive the call — nothing portable
 * reaches it, since the child is not a process-group leader and signalling
 * `-pid` from here would hit this process's own group — but it no longer
 * holds the caller.
 *
 * Timer is always cleared via try/finally to prevent leaks.
 */
export function exec(command: string, options: ExecOptions = {}): Promise<ExecResult> {
  return execFile(['sh', '-c', command], options)
}

/** Run an executable directly and bound both output collection and exit. */
export async function execFile(argv: string[], options: ExecOptions = {}): Promise<ExecResult> {
  const timeout = options.timeout ?? DEFAULT_TIMEOUT
  const maxBuffer = options.maxBuffer ?? DEFAULT_MAX_BUFFER
  let timer: ReturnType<typeof setTimeout> | undefined

  try {
    const proc = Bun.spawn(argv, {
      stdout: 'pipe',
      stderr: 'pipe',
      cwd: options.cwd,
      env: options.env ? { ...process.env, ...options.env } : undefined,
    })

    const collected = (async () => {
      const [stdout, stderr] = await Promise.all([
        readStreamBounded(proc.stdout as ReadableStream<Uint8Array>, maxBuffer),
        readStreamBounded(proc.stderr as ReadableStream<Uint8Array>, maxBuffer),
      ])
      return { stdout, stderr, exitCode: await proc.exited }
    })()

    const deadline = new Promise<typeof TIMED_OUT>((resolve) => {
      timer = setTimeout(() => {
        resolve(TIMED_OUT)
        try { proc.kill('SIGKILL') }
        catch { /* The child can exit before the signal reaches it. */ }
      }, timeout)
    })

    const settled = await Promise.race([collected, deadline])

    if (settled === TIMED_OUT) {
      // Avoid unhandled rejections if stream reads fail after SIGKILL and
      // release pipe readers promptly.
      collected.catch(() => {})
      void proc.exited.catch(() => {})
      void (proc.stdout as ReadableStream<Uint8Array>).cancel().catch(() => {})
      void (proc.stderr as ReadableStream<Uint8Array>).cancel().catch(() => {})
      return {
        stdout: '',
        stderr: `timed out after ${timeout}ms`,
        exitCode: -1,
        ok: false,
      }
    }

    return {
      stdout: settled.stdout.trim(),
      stderr: settled.stderr.trim(),
      exitCode: settled.exitCode,
      ok: settled.exitCode === 0,
    }
  }
  catch (err) {
    return {
      stdout: '',
      stderr: err instanceof Error ? err.message : String(err),
      exitCode: 1,
      ok: false,
    }
  }
  finally {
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

/**
 * Check if a command exists on the system
 */
export async function commandExists(name: string): Promise<boolean> {
  const result = await exec(`command -v ${shellEscape(name)}`)
  return result.ok
}
