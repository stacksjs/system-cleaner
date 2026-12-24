/**
 * Warm each screen's data before it is opened.
 *
 * The router already prefetches a page's HTML. What it cannot know about is
 * the data the page asks for once it is on screen, and on a cold agent some of
 * that is slow: Developer Junk walks every project folder (about twelve
 * seconds), Installed Apps measures every app, the overview totals every
 * cache. The agent caches each of those answers, so asking early is enough:
 * by the time the screen opens, its request is answered from memory.
 *
 * Two triggers:
 *
 * - Intent. The pointer resting briefly on a link (120 ms, cancelled when it
 *   moves away) or keyboard focus reaching one warms that screen. Sweeping
 *   across the sidebar does not trigger wasted scans, while pausing to click
 *   still gives requests a head start.
 * - Idle. Once the window has been open and quiet for a moment, the slow
 *   screens are warmed sequentially in one lane, cheapest and most visited
 *   first, so the Mac never competes with two heavy walks at once.
 *
 * The agent coalesces overlapping requests, so a warm-up still running when
 * the screen opens is joined rather than repeated. Nothing here is sent while
 * the window is hidden, and every request is a read: nothing is cleaned,
 * changed or deleted.
 *
 * Nothing here goes online. The update checks ask Pantry's registry and the
 * Mac App Store, and the privacy page promises the app reaches the network
 * only when you ask it to, so those wait for the screen that shows them.
 * `updates-summary` is the local half: macOS's cached list and Homebrew's
 * own data.
 */

interface Warm {
  path: string
  body?: Record<string, unknown>
}

/** Quick Clean measures exactly the target list, so the warm-up must too. */
async function warmCleanupSizes(): Promise<void> {
  const response = await fetch('/api/cleanup-targets', { method: 'POST' })
  const data = await response.json() as { success?: boolean, targets?: { path: string }[] }
  if (!data.success || !data.targets?.length) return
  await post({ path: 'dir-sizes', body: { paths: data.targets.map(target => target.path) } })
}

/** What each screen asks for when it opens, by route. */
const SCREENS: Record<string, Array<Warm | (() => Promise<void>)>> = {
  '/app': [{ path: 'dashboard-stats' }, { path: 'updates-summary' }, { path: 'privacy-scan' }, { path: 'safe-to-clean' }],
  '/app/monitor': [{ path: 'dashboard-stats' }, { path: 'updates-summary' }],

  '/app/clean': [{ path: 'cleanup-history' }, { path: 'schedule' }, { path: 'safe-to-clean' }],
  '/app/cleanup': [{ path: 'system-disk-info' }, warmCleanupSizes],
  '/app/developer': [{ path: 'project-artifacts', body: {} }],
  '/app/ai-sessions': [{ path: 'ai-sessions', body: {} }],
  '/app/orphans': [{ path: 'orphaned-data' }],
  '/app/schedule': [{ path: 'schedule' }, { path: 'cleanup-targets' }],

  '/app/storage': [{ path: 'dashboard-stats' }, { path: 'privacy-scan' }, { path: 'safe-to-clean' }],
  '/app/disk': [{ path: 'system-disk-info' }],
  '/app/large-files': [{ path: 'cleanup-history' }],

  '/app/performance': [{ path: 'dashboard-stats' }],
  '/app/startup': [{ path: 'startup-items' }],
  '/app/maintenance': [{ path: 'maintenance-tasks' }, { path: 'snapshots' }, { path: 'junk-scan' }],

  '/app/apps': [{ path: 'updates-summary' }, { path: 'extensions-list', body: {} }],
  '/app/applications': [
    { path: 'system-disk-info' },
    { path: 'installed-apps', body: {} },
    { path: 'installed-apps', body: { sizes: true } },
    { path: 'orphaned-data' },
  ],
  // Updates asks Pantry's registry and the App Store, so it is checked when
  // someone opens it, never ahead of time; this warms only the local half.
  '/app/updates': [{ path: 'updates-summary' }],
  '/app/extensions': [{ path: 'extensions-list', body: {} }, { path: 'extensions-list', body: { sizes: true } }],

  '/app/protection': [{ path: 'privacy-scan' }, { path: 'permissions' }, { path: 'protection-engines' }, { path: 'vpn-status' }],
  '/app/privacy': [{ path: 'privacy-scan' }, { path: 'kept-cookies' }],
  '/app/permissions': [{ path: 'permissions' }],
  '/app/security': [{ path: 'protection-engines' }],
  '/app/vpn': [{ path: 'vpn-status' }],
}

/**
 * The idle order, in a single sequential lane so the agent never competes
 * with two heavy filesystem walks at once. Most visited and cheaper screens
 * run first; Developer Junk's longer project walk goes last.
 */
const IDLE_LANES: string[][] = [
  ['/app/clean', '/app/updates', '/app/cleanup', '/app/orphans', '/app/extensions', '/app/applications', '/app/maintenance', '/app/ai-sessions', '/app/developer'],
]

/** A screen warmed recently is not warmed again; the agent's caches last minutes. */
const FRESH_MS = 90_000
const PREFETCH_TIMEOUT_MS = 20_000
/** When each screen's warm-up last finished every one of its requests. */
const warmedAt = new Map<string, number>()
/** Screens whose warm-up is running now, so a second trigger joins it. */
const warming = new Map<string, Promise<void>>()

function post(warm: Warm): Promise<void> {
  const controller = typeof AbortController === 'function' ? new AbortController() : null
  const timer = controller ? setTimeout(() => controller.abort(), PREFETCH_TIMEOUT_MS) : null
  return fetch(`/api/${warm.path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(warm.body ?? {}),
    signal: controller?.signal,
  })
    .then(response => response.arrayBuffer())
    .then(() => {}, () => {})
    .finally(() => {
      if (timer) clearTimeout(timer)
    })
}

/**
 * `fromIdle` warms a screen at most once per window session: the idle pass
 * exists to save the first visit, not to keep caches topped up, which would
 * repeat slow walks for screens nobody opens. Intent may warm again once the
 * last warm-up is stale, because then someone is about to look.
 */
function warm(route: string, fromIdle = false): Promise<void> {
  const steps = SCREENS[route]
  if (!steps || document.hidden) return Promise.resolve()
  const running = warming.get(route)
  if (running) return running
  const last = warmedAt.get(route) || 0
  if (fromIdle ? last > 0 : Date.now() - last < FRESH_MS) return Promise.resolve()

  const run = (async () => {
    // In order, not in parallel: two requests for the same screen often
    // share a scan (the list, then its sizes), and the second is cheaper
    // once the first has landed.
    for (const step of steps) {
      // Hidden partway: the screen stays unwarmed, so the next idle pass
      // starts it again rather than counting half a warm-up as done.
      if (document.hidden) return
      await (typeof step === 'function' ? step().catch(() => {}) : post(step))
    }
    warmedAt.set(route, Date.now())
  })().finally(() => warming.delete(route))
  warming.set(route, run)
  return run
}

function routeOf(target: EventTarget | null): string | null {
  if (!(target instanceof Element)) return null
  const link = target.closest<HTMLAnchorElement>('a[href^="/app"]')
  if (!link) return null
  const href = (link.getAttribute('href') || '').replace(/\/$/, '') || '/app'
  return href === location.pathname.replace(/\/$/, '') ? null : href
}

// Intent: the pointer resting briefly on a link, or focus reaching it by keyboard.
const HOVER_INTENT_MS = 120
let hoverTimer: ReturnType<typeof setTimeout> | null = null
let hoverRoute: string | null = null

function clearHoverTimer(): void {
  if (hoverTimer !== null) {
    clearTimeout(hoverTimer)
    hoverTimer = null
  }
  hoverRoute = null
}

document.addEventListener('pointerover', (event) => {
  const route = routeOf(event.target)
  if (!route) {
    clearHoverTimer()
    return
  }
  if (route === hoverRoute && hoverTimer !== null) return
  clearHoverTimer()
  hoverRoute = route
  hoverTimer = setTimeout(() => {
    hoverTimer = null
    const target = hoverRoute
    hoverRoute = null
    if (target) void warm(target)
  }, HOVER_INTENT_MS)
}, { passive: true })
document.addEventListener('pointerout', (event) => {
  const left = routeOf(event.target)
  if (left && left === hoverRoute) {
    const entered = routeOf((event as PointerEvent).relatedTarget)
    if (entered !== left) clearHoverTimer()
  }
}, { passive: true })
document.addEventListener('focusin', (event) => {
  const route = routeOf(event.target)
  if (route) void warm(route)
})

// Idle: after the window has settled, the slow screens, in their lanes.
const idle = (callback: () => void): void => {
  const requestIdle = (window as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => void }).requestIdleCallback
  if (typeof requestIdle === 'function') requestIdle(callback, { timeout: 4000 })
  else setTimeout(callback, 1500)
}

/** Guards against two idle passes running at once. */
let idleRunning = false
async function warmAll(): Promise<void> {
  if (idleRunning) return
  idleRunning = true
  try {
    await Promise.all(IDLE_LANES.map(async (lane) => {
      // A lane stops when the window is hidden; the next idle pass resumes
      // from the first screen it has not finished warming.
      for (const route of lane) {
        if (document.hidden) return
        await warm(route, true)
      }
    }))
  }
  finally {
    idleRunning = false
  }
}

// The menu bar popover loads this layout's scripts too; it has no screens to
// open, so it warms nothing.
if (location.pathname !== '/app/tray' && document.querySelector('#app-sidebar')) {
  setTimeout(() => idle(() => { void warmAll() }), 5000)
  // A window opened behind others starts hidden, and `warm` declines to run
  // while hidden; a lane cut short that way is picked up when it is shown.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden)
      idle(() => { void warmAll() })
  })
}
