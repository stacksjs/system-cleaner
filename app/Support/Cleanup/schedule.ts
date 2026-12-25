import type { ScheduleRunner, ScheduleSpec } from '@system-cleaner/clean'
import * as fs from 'node:fs'
import * as path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { classifyByGit, formatBytes, isPermissionGated, refusesDeletion } from '@system-cleaner/core'
import {
  CLEAN_TARGETS,
  cleanDirectory,
  cleanDsStoreFiles,
  cleanPrivacyItems,
  dedupeNestedPaths,
  describeSchedule,
  emptyTrash,
  installSchedule,
  normalizeSchedule,
  readScheduleLog,
  removeSchedule,
  scanPrivacyItemsAsync,
  scheduleStatus,
} from '@system-cleaner/clean'
import { getCleanScheduleRow, listKeptCookieRows, saveCleanScheduleRow, updateCleanScheduleRun } from '../Database/store'
import type { CleanScheduleRow as ScheduleRow } from '../Database/store'
import { readRecoveryNotice } from '../Database/recovery'
import { protectionCheck } from './bulk-delete'
import { recordRemoval } from './history'

/**
 * The automatic clean, joined up: the row that stores intent, the launchd
 * agent that fires it, and the run itself.
 *
 * `packages/clean/src/schedule.ts` deliberately knows nothing about this app —
 * it takes a program to run and puts it on a calendar. What that program is,
 * is this file's problem, and the answer is "the agent binary we already
 * ship", invoked with `--run-schedule`. No new binary to build, sign, and
 * notarise, and the scheduled run executes the same code the window does.
 */

export interface SchedulePayload {
  spec: ScheduleSpec
  targetIds: string[]
  includePrivacy: boolean
  emptyTrash: boolean
  description: string
  lastRunAt: string | null
  lastFreedBytes: number
  lastFreedFormatted: string
  lastStatus: string | null
  installed: boolean
  loaded: boolean
  logPath: string
  log: string
}

async function currentRow(): Promise<ScheduleRow | undefined> {
  return getCleanScheduleRow()
}

/**
 * The targets a run nobody is watching may touch.
 *
 * The screen never offers a `caution` target. A schedule saved before a target
 * was marked that way still names it, though, so the rule has to hold here:
 * iPhone backups were `safe` once, and launchd would have kept deleting them.
 */
export function unattendedTargetIds(ids: string[]): string[] {
  return ids.filter(id => CLEAN_TARGETS.some(target => target.id === id && target.risk !== 'caution'))
}

function parseTargetIds(raw: string | null): string[] {
  if (!raw)
    return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []
  }
  catch {
    return []
  }
}

/**
 * How launchd should invoke us.
 *
 * Compiled, `process.execPath` *is* the agent binary, so it can be scheduled
 * directly. Under `buddy dev` it is `bun`, and the entrypoint has to be named
 * as an argument. The environment is carried over because a launchd job starts
 * with almost none of it — without `DB_DATABASE_PATH` the scheduled run would
 * open a different database from the one the window writes to.
 */
export interface ScheduleRunnerOptions {
  executable?: string
  platform?: NodeJS.Platform
  env?: Record<string, string | undefined>
  cwd?: string
  entryPath?: string
}

export function scheduleRunner(options: ScheduleRunnerOptions = {}): ScheduleRunner {
  const platform = options.platform ?? process.platform
  const pathMod = platform === 'win32' ? path.win32 : path.posix
  const executable = options.executable ?? process.execPath
  const sourceEnv = options.env ?? process.env
  const workingDirectory = options.cwd ?? process.cwd()
  const env: Record<string, string> = { SYSTEM_CLEANER_AGENT: '1' }

  for (const key of ['DB_DATABASE_PATH', 'SYSTEM_CLEANER_MIGRATIONS', 'SYSTEM_CLEANER_SCANNER', 'SYSTEM_CLEANER_WEB_ROOT']) {
    const value = sourceEnv[key]
    if (!value)
      continue
    // Resolved against the current directory before it is written into the
    // launchd plist or Windows wrapper. Scheduled tasks start outside the
    // repo folder, and a relative DB_DATABASE_PATH would open an empty database.
    env[key] = pathMod.resolve(workingDirectory, value)
  }

  const base = pathMod.basename(executable)
  const normalizedBase = platform === 'win32' ? base.toLowerCase() : base

  // The shipped app is a single binary whose agent is a subcommand, so the
  // scheduler invokes `SystemCleaner agent --run-schedule` (or `.exe` on
  // Windows). `system-cleaner-agent` was the separate executable this used to
  // be; both spellings remain supported.
  if (normalizedBase === 'SystemCleaner' || normalizedBase === 'systemcleaner.exe')
    return { argv: [executable, 'agent', '--run-schedule'], env, workingDirectory }

  if (normalizedBase === 'system-cleaner-agent' || normalizedBase === 'system-cleaner-agent.exe')
    return { argv: [executable, '--run-schedule'], env, workingDirectory }

  const entry = options.entryPath ?? fileURLToPath(new URL('../../Desktop/server.ts', import.meta.url))
  return { argv: [executable, entry, '--run-schedule'], env, workingDirectory }
}

export async function readSchedule(): Promise<SchedulePayload> {
  const row = await currentRow()
  const status = await scheduleStatus()

  const spec = normalizeSchedule(row
    ? {
        enabled: Boolean(row.enabled),
        frequency: row.frequency as ScheduleSpec['frequency'],
        hour: row.hour,
        minute: row.minute,
        weekday: row.weekday,
        day: row.day,
      }
    : null)

  return {
    spec,
    targetIds: unattendedTargetIds(parseTargetIds(row?.target_ids ?? null)),
    includePrivacy: Boolean(row?.include_privacy),
    emptyTrash: Boolean(row?.empty_trash),
    description: describeSchedule(spec),
    lastRunAt: row?.last_run_at ?? null,
    lastFreedBytes: row?.last_freed_bytes ?? 0,
    lastFreedFormatted: formatBytes(row?.last_freed_bytes ?? 0),
    lastStatus: row?.last_status ?? null,
    installed: status.installed,
    loaded: status.loaded,
    logPath: status.logPath,
    log: readScheduleLog(),
  }
}

export interface SaveScheduleInput {
  spec: Partial<ScheduleSpec>
  targetIds: string[]
  includePrivacy: boolean
  emptyTrash: boolean
}

/**
 * Persist the schedule and make launchd agree with it.
 *
 * The agent is removed whenever the schedule is disabled or has nothing to do.
 * An enabled schedule with no targets would fire on time, clean nothing, and
 * write a log line saying so once a week forever.
 */
export async function saveSchedule(input: SaveScheduleInput): Promise<SchedulePayload & { error?: string }> {
  const spec = normalizeSchedule(input.spec)
  const targetIds = unattendedTargetIds(input.targetIds)
  const hasWork = targetIds.length > 0 || input.includePrivacy || input.emptyTrash

  saveCleanScheduleRow({
    enabled: spec.enabled && hasWork,
    frequency: spec.frequency,
    hour: spec.hour,
    minute: spec.minute,
    weekday: spec.weekday,
    day: spec.day,
    targetIds: JSON.stringify(targetIds),
    includePrivacy: input.includePrivacy,
    emptyTrash: input.emptyTrash,
  })

  let error: string | undefined
  if (spec.enabled && hasWork) {
    const result = await installSchedule(spec, scheduleRunner())
    if (!result.ok)
      error = result.error
  }
  else {
    await removeSchedule()
  }

  const payload = await readSchedule()
  return error ? { ...payload, error } : payload
}

export interface ScheduledRunOutcome {
  freedBytes: number
  freedFormatted: string
  targets: number
  errors: string[]
  ranAt: string
}

/**
 * The folders to clean, each once.
 *
 * Refusals come before nesting. One protected folder inside `~/Library/Caches`
 * rules that target out, and the caches listed beneath it still have to be
 * cleaned in their own right.
 */
export function cleanableRoots<T extends { path: string }>(targets: T[], refused: (target: string) => boolean): T[] {
  return dedupeNestedPaths(targets.filter(target => !refused(path.resolve(target.path))), target => target.path).roots
}

/**
 * Do the work the schedule asks for.
 *
 * Called two ways: by launchd through `--run-schedule`, and by the Run now
 * button. Identical either way, because a scheduled clean nobody can trigger
 * by hand is a scheduled clean nobody trusts.
 */
export async function runScheduledClean(): Promise<ScheduledRunOutcome> {
  const recovery = readRecoveryNotice()
  if (recovery)
    throw new Error(`Paused: ${recovery.lostLabels.join(', ')} could not be recovered from a damaged database. Open SystemCleaner to review them.`)

  const config = await readSchedule()
  const isProtected = await protectionCheck()
  const errors: string[] = []
  let freedBytes = 0
  let cleaned = 0

  const rawSelectedTargets = config.targetIds
    .map(id => CLEAN_TARGETS.find(entry => entry.id === id))
    .filter((target): target is NonNullable<typeof target> => Boolean(target && !target.requiresSudo && !isPermissionGated(target.path)))
  const gitVerdicts = rawSelectedTargets.length > 0
    ? await classifyByGit(rawSelectedTargets.map(target => path.resolve(target.path)))
    : new Map<string, string>()
  const selectedTargets = cleanableRoots(rawSelectedTargets, target =>
    isProtected(target) || refusesDeletion((gitVerdicts.get(target) ?? 'unknown') as Parameters<typeof refusesDeletion>[0]))

  for (const target of selectedTargets) {
    const resolved = path.resolve(target.path)
    if (!fs.existsSync(resolved))
      continue

    try {
      const result = await cleanDirectory(resolved)
      freedBytes += result.freedBytes
      cleaned++
      if (result.errors.length > 0)
        errors.push(`${target.name}: ${result.errors[0]}`)
    }
    catch (err) {
      errors.push(`${target.name}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  if (config.includePrivacy) {
    try {
      const keep = listKeptCookieRows().map(entry => entry.domain)
      // Only the kinds nothing is lost to. A scheduled clean that closed your
      // tabs and signed you out of every site while you slept would be
      // uninstalled the same morning.
      const ids = (await scanPrivacyItemsAsync())
        .filter(item => item.kind === 'cache' || item.kind === 'history' || item.kind === 'downloads' || item.kind === 'service-workers')
        .map(item => item.id)

      const outcome = await cleanPrivacyItems(ids, { keepDomains: keep, isProtected })
      freedBytes += outcome.freedBytes
      cleaned += outcome.cleaned.length
      for (const failure of outcome.errors.slice(0, 3))
        errors.push(`${failure.id}: ${failure.error}`)
    }
    catch (err) {
      errors.push(`Privacy: ${err instanceof Error ? err.message : String(err)}`)
    }

    try {
      await cleanDsStoreFiles(isProtected)
    }
    catch {
      // Cosmetic. A failed .DS_Store sweep must not fail the whole run.
    }
  }

  if (config.emptyTrash) {
    try {
      const result = await emptyTrash()
      freedBytes += result.freedBytes
      if (result.freedBytes > 0 || result.success) cleaned++
      if (result.errors.length > 0)
        errors.push(`Trash: ${result.errors[0]}`)
    }
    catch (err) {
      errors.push(`Trash: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const ranAt = new Date().toISOString()
  const status = errors.length === 0
    ? `Cleaned ${cleaned} item(s), freed ${formatBytes(freedBytes)}`
    : `Cleaned ${cleaned} item(s), freed ${formatBytes(freedBytes)}, ${errors.length} error(s)`

  const row = await currentRow()
  if (row)
    updateCleanScheduleRun(row.id, { lastRunAt: ranAt, lastFreedBytes: freedBytes, lastStatus: status })

  if (freedBytes > 0 || cleaned > 0) {
    await recordRemoval({
      source: 'schedule',
      mode: 'permanent',
      itemCount: cleaned,
      failedCount: errors.length,
      freedBytes,
    })
  }

  return { freedBytes, freedFormatted: formatBytes(freedBytes), targets: cleaned, errors, ranAt }
}
