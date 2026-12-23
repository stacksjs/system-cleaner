/**
 * Startup prefetch & file-indexing coordinator for the desktop splash screen.
 *
 * The splash screen is not just decorative: while it is visible, the agent
 * warms the caches for Overview, Quick Clean, Applications, Startup Items, and
 * Extensions, and kicks off a low-priority background home-folder file index
 * so Disk Usage opens with live or completed results instead of a cold spinner.
 *
 * Pure state machine with injected task runners so unit tests can verify stage
 * progression, percentage math, error isolation, and live file-count updates
 * without touching the filesystem.
 */

export type WarmupPhase = 'essential' | 'background'
export type WarmupTaskStatus = 'pending' | 'running' | 'done' | 'skipped' | 'failed'

export interface WarmupTaskSpec {
  id: string
  label: string
  phase: WarmupPhase
  run: () => Promise<void>
}

export interface WarmupTaskState {
  id: string
  label: string
  phase: WarmupPhase
  status: WarmupTaskStatus
}

export interface WarmupSnapshot {
  percent: number
  label: string
  completed: number
  total: number
  essentialDone: boolean
  done: boolean
  indexedFiles: number
  tasks: WarmupTaskState[]
}

export interface StartupWarmupController {
  start: () => Promise<void>
  snapshot: () => WarmupSnapshot
}

export interface StartupWarmupOptions {
  /** Returns live count of files/entries indexed by the background disk walk. */
  readIndexedFiles?: () => number
  /** Delay before launching background disk/cache walks if essential tasks are still running. */
  backgroundDelayMs?: number
}

function formatCount(n: number): string {
  return Math.max(0, Math.floor(n)).toLocaleString('en-US')
}

export function createStartupWarmup(
  specs: readonly WarmupTaskSpec[],
  options?: StartupWarmupOptions,
): StartupWarmupController {
  const states: WarmupTaskState[] = specs.map(spec => ({
    id: spec.id,
    label: spec.label,
    phase: spec.phase,
    status: 'pending',
  }))
  const byId = new Map(states.map(state => [state.id, state]))
  const readIndexedFiles = options?.readIndexedFiles ?? (() => 0)
  const backgroundDelayMs = options?.backgroundDelayMs ?? 200
  let started = false
  let runPromise: Promise<void> | null = null

  const isSettled = (status: WarmupTaskStatus): boolean =>
    status === 'done' || status === 'failed' || status === 'skipped'

  function snapshot(): WarmupSnapshot {
    const essential = states.filter(t => t.phase === 'essential')
    const background = states.filter(t => t.phase === 'background')
    const essentialSettled = essential.filter(t => isSettled(t.status)).length
    const totalSettled = states.filter(t => isSettled(t.status)).length
    const essentialDone = essential.every(t => isSettled(t.status))
    const done = states.every(t => isSettled(t.status))
    const indexedFiles = Math.max(0, Math.floor(readIndexedFiles() || 0))

    let percent: number
    if (!started) {
      percent = 8
    }
    else if (essential.length === 0) {
      percent = done ? 100 : 88
    }
    else if (!essentialDone) {
      // Smoothly map essential progress from 16% -> 88% so the bar always moves.
      percent = Math.round(16 + (essentialSettled / essential.length) * 72)
    }
    else if (!done) {
      // Essential workspace is ready; background file indexing is actively running.
      const bgSettled = background.filter(t => isSettled(t.status)).length
      const bgBonus = background.length > 0 ? Math.round((bgSettled / background.length) * 8) : 0
      percent = Math.min(98, 90 + bgBonus)
    }
    else {
      percent = 100
    }

    const activeEssential = essential.find(t => t.status === 'running') ?? essential.find(t => t.status === 'pending')
    const activeBackground = background.find(t => t.status === 'running')

    let label: string
    if (!started) {
      label = 'Starting local engine…'
    }
    else if (activeEssential) {
      label = activeEssential.label
    }
    else if (activeBackground) {
      label = indexedFiles > 0
        ? `Indexing files… (${formatCount(indexedFiles)} items)`
        : activeBackground.label
    }
    else {
      label = 'Workspace ready'
    }

    return {
      percent,
      label,
      completed: totalSettled,
      total: states.length,
      essentialDone,
      done,
      indexedFiles,
      tasks: states.map(t => ({ ...t })),
    }
  }

  async function runOne(spec: WarmupTaskSpec): Promise<void> {
    const state = byId.get(spec.id)
    if (!state) return
    state.status = 'running'
    try {
      await spec.run()
      state.status = 'done'
    }
    catch {
      state.status = 'failed'
    }
  }

  function start(): Promise<void> {
    if (runPromise) return runPromise
    started = true

    const essentialSpecs = specs.filter(s => s.phase === 'essential')
    const backgroundSpecs = specs.filter(s => s.phase === 'background')

    runPromise = (async () => {
      const essentialPromise = Promise.all(essentialSpecs.map(runOne))

      // Give lightweight metadata prefetches a tiny head start so disk-heavy
      // indexing never contends with the initial Overview health & disk figures.
      if (backgroundSpecs.length > 0) {
        await Promise.race([
          essentialPromise,
          new Promise(resolve => setTimeout(resolve, backgroundDelayMs)),
        ])
        await Promise.all([
          essentialPromise,
          ...backgroundSpecs.map(runOne),
        ])
      }
      else {
        await essentialPromise
      }
    })()

    return runPromise
  }

  return { start, snapshot }
}
