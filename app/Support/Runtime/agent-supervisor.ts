import type { OwnedProcess } from './process-shutdown'

export interface SupervisedAgent extends OwnedProcess {
  readonly stdout?: unknown
}

export interface AgentSupervisorOptions<T extends SupervisedAgent> {
  spawn: (port: number) => T
  waitReady: (agent: T, requestedPort: number) => Promise<number>
  maxRestarts?: number
  windowMs?: number
  baseBackoffMs?: number
  maxBackoffMs?: number
  sleep?: (ms: number) => Promise<void>
  now?: () => number
  onRestart?: (attempt: number, exitCode: number, port: number) => void
  onRestartFailed?: (error: unknown, attempt: number) => void
  onGiveUp?: (exitCode: number) => void
}

/**
 * Supervises the local desktop agent child process while the UI window is open.
 *
 * If the agent exits unexpectedly during a live session, it is restarted on the
 * same loopback port with bounded exponential backoff so the open Craft window
 * keeps working instead of hanging permanently on dead requests.
 */
export function createAgentSupervisor<T extends SupervisedAgent>(options: AgentSupervisorOptions<T>) {
  const maxRestarts = options.maxRestarts ?? 5
  const windowMs = options.windowMs ?? 60_000
  const baseBackoffMs = options.baseBackoffMs ?? 300
  const maxBackoffMs = options.maxBackoffMs ?? 5_000
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)))
  const now = options.now ?? (() => Date.now())

  let active: T | null = null
  let activePort = 0
  let stopping = false
  let restartTimestamps: number[] = []
  let cancelSleep: (() => void) | null = null

  function sleepInterruptible(ms: number): Promise<void> {
    if (stopping || ms <= 0) return Promise.resolve()
    return new Promise<void>((resolve) => {
      let settled = false
      const done = () => {
        if (settled) return
        settled = true
        cancelSleep = null
        resolve()
      }
      cancelSleep = done
      void sleep(ms).then(done, done)
    })
  }

  function watch(agent: T): void {
    void agent.exited.then(async (exitCode) => {
      if (stopping || active !== agent) return

      const currentTime = now()
      restartTimestamps = restartTimestamps.filter(ts => currentTime - ts < windowMs)
      if (restartTimestamps.length >= maxRestarts) {
        options.onGiveUp?.(exitCode)
        return
      }

      const attempt = restartTimestamps.length + 1
      restartTimestamps.push(currentTime)
      const delay = Math.min(baseBackoffMs * (2 ** (attempt - 1)), maxBackoffMs)
      await sleepInterruptible(delay)
      if (stopping || active !== agent) return

      const targetPort = activePort
      options.onRestart?.(attempt, exitCode, targetPort)

      let next: T
      try {
        next = options.spawn(targetPort)
        active = next
        const boundPort = await options.waitReady(next, targetPort)
        if (stopping) {
          try { next.kill('SIGTERM') }
          catch {}
          return
        }
        activePort = boundPort
        watch(next)
      }
      catch (error) {
        options.onRestartFailed?.(error, attempt)
        if (!stopping && active && active !== agent) {
          try { active.kill('SIGKILL') }
          catch {}
          // Continue watching so the next attempt can run up to the budget.
          watch(active)
        }
      }
    }).catch(() => {})
  }

  async function start(initialPort: number): Promise<{ agent: T, port: number }> {
    const agent = options.spawn(initialPort)
    active = agent
    const port = await options.waitReady(agent, initialPort)
    activePort = port
    watch(agent)
    return { agent, port }
  }

  function stop(): void {
    stopping = true
    cancelSleep?.()
  }

  function current(): T | null {
    return active
  }

  return { start, stop, current }
}
