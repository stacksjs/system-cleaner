/**
 * "When scheduled cleaning runs", made real.
 *
 * The scheduled clean is a launchd job: `SystemCleaner agent --run-schedule`
 * at 3am, with no window and no way to post a notification as SystemCleaner.
 * What it does leave is `lastRunAt` and `lastStatus` on the schedule row. So
 * the notice is posted from here, by the windows, which can: the menu bar
 * popover stays alive with the main window closed, notices a run it has not
 * seen, and says what it reclaimed. If the app was not running at 3am, the
 * notice arrives when it next opens, which is what "after the fact" means in
 * Settings.
 *
 * Both the main window and the popover load this. The shared "seen" marker in
 * localStorage, read under a lock only one page can hold, is what keeps them
 * from announcing the same run twice, and what
 * keeps a Run Now from the Schedule screen (someone already looking at the
 * result) from being announced at all: that screen records the run as seen
 * the moment it returns.
 */
import { nativeWindow } from '@stacksjs/desktop/browser'

import { mayRunNow, onOnePage } from '../lib/background-work'
import { deliverNativeNotice } from '../lib/cleanup-notifications'
import { scheduledRunAction } from '../lib/interruptions'
import { readPref } from '../lib/preferences'

/** How often a page that stays open asks whether the schedule has run. */
const TICK_MS = 15 * 60 * 1000
/** The `lastRunAt` of the newest run any window has seen. */
const SEEN_KEY = 'systemcleaner-schedule-seen'

interface SchedulePayload {
  success?: boolean
  lastRunAt?: string | null
  lastStatus?: string | null
  lastFreedFormatted?: string
}

function readSeen(): string | null {
  try { return localStorage.getItem(SEEN_KEY) }
  catch { return '' }
}

function rememberScheduledRun(ranAt: string | null | undefined): void {
  try { localStorage.setItem(SEEN_KEY, ranAt || '') }
  catch { /* Worst case the run is announced once it is already old news. */ }
}

async function readSchedule(): Promise<SchedulePayload | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15_000)
  try {
    const response = await fetch('/api/schedule', { method: 'POST', cache: 'no-store', signal: controller.signal })
    return response.ok ? await response.json() as SchedulePayload : null
  }
  catch {
    return null
  }
  finally {
    clearTimeout(timer)
  }
}

let running = false

async function tick(): Promise<void> {
  if (running) return
  running = true
  try {
    const schedule = await readSchedule()
    if (!schedule?.success) return

    const decide = () => scheduledRunAction({ enabled: readPref('notifyOnSchedule'), lastRunAt: schedule.lastRunAt, seenRunAt: readSeen() })
    if (decide() === 'ignore') return

    await onOnePage('schedule-notice', async () => {
      const action = decide()
      if (action === 'ignore') return

      // Claimed before speaking, so the other window sees it and stays quiet.
      rememberScheduledRun(schedule.lastRunAt)
      if (action !== 'announce') return

      const title = 'Scheduled clean finished'
      const body = schedule.lastStatus ? `${schedule.lastStatus}.` : `Freed ${schedule.lastFreedFormatted || 'nothing'}.`
      await deliverNativeNotice(title, body, 'Scheduled Clean', {
        route: '/app/schedule',
        isNativeWindow: nativeWindow.available,
      })
    })
  }
  finally {
    running = false
  }
}

declare global {
  interface Window {
    rememberScheduledRun: typeof rememberScheduledRun
  }
}

window.rememberScheduledRun = rememberScheduledRun

let lastTickAt = 0
function runTickIfAllowed(): void {
  if (mayRunNow({ hidden: document.hidden, pathname: location.pathname })) {
    lastTickAt = Date.now()
    void tick()
  }
}
// After the first screen's own requests, like the update check.
setTimeout(runTickIfAllowed, 10_000)
setInterval(runTickIfAllowed, TICK_MS)
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && Date.now() - lastTickAt >= 60_000)
    runTickIfAllowed()
})
