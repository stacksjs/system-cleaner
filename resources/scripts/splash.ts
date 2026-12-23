/**
 * Desktop splash lifecycle.
 *
 * Loaded synchronously in `<head>` of `resources/layouts/app.stx` so the
 * pre-paint check below can stamp `data-app-splash="active"` on `<html>`
 * before the first frame renders — zero flash of underlying dashboard content.
 *
 * Plays two complementary roles:
 * 1. When the native floating splash window was spawned by `app/Desktop/launcher.ts`,
 *    signals `POST /__splash-ready` after WebKit has composited the first
 *    dashboard frame so the launcher can close the floating splash seamlessly.
 * 2. When the app opened with the in-window splash (`?splash=1` or the
 *    one-shot `sc_splash=1` cookie set on the Mac App Store session redirect),
 *    holds the veil briefly until the overview's initial telemetry settles
 *    (bounded by a hard ceiling), then dissolves it smoothly.
 */

const MIN_IN_WINDOW_MS = 750
const MAX_IN_WINDOW_MS = 3400
const WARMUP_POLL_MS = 120
const FADE_OUT_MS = 320

interface WarmupStatusPayload {
  percent?: number
  label?: string
  essentialDone?: boolean
  done?: boolean
}

function consumeInWindowSplashFlag(): boolean {
  let active = false

  try {
    const url = new URL(window.location.href)
    if (url.searchParams.get('splash') === '1') {
      active = true
      url.searchParams.delete('splash')
      window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
    }
  }
  catch {}

  try {
    if (document.cookie.split(';').some(part => part.trim() === 'sc_splash=1')) {
      active = true
      document.cookie = 'sc_splash=; Path=/app; Max-Age=0; SameSite=Lax'
    }
  }
  catch {}

  return active
}

if (consumeInWindowSplashFlag())
  document.documentElement.setAttribute('data-app-splash', 'active')

function signalNativeSplashReady(): void {
  const send = () => {
    void fetch('/__splash-ready', {
      method: 'POST',
      cache: 'no-store',
    }).catch(() => {})
  }

  // Wait two frames so the dashboard DOM and styles have actually painted
  // before the launcher tears down the floating splash window.
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => {
      requestAnimationFrame(send)
    })
  }
  else {
    setTimeout(send, 32)
  }
}

function dismissInWindowSplash(): void {
  const root = document.documentElement
  if (root.getAttribute('data-app-splash') !== 'active')
    return

  const startedAt = performance.now()
  const card = document.querySelector<HTMLElement>('[data-app-splash-card]')
  const status = document.querySelector<HTMLElement>('[data-app-splash-status]')
  const bar = document.querySelector<HTMLElement>('[data-app-splash-bar]')
  const healthMetric = document.querySelector<HTMLElement>('[data-metric="health"]')

  let dismissed = false
  let liveWarmup = false
  let warmupReady = false
  let warmupFailures = 0
  let inflight = false
  let lastStatusPrefix = ''
  let metricReady = !healthMetric || healthMetric.hasAttribute('data-metric-ready')
  let observer: MutationObserver | null = null
  let pollTimer = 0
  let fallbackTimer = 0
  let ceilingTimer = 0

  const setStatus = (label: string) => {
    if (!status || !label || status.textContent === label) return
    const prefix = label.split('(')[0]
    status.textContent = label
    if (prefix !== lastStatusPrefix) {
      lastStatusPrefix = prefix
      status.classList.remove('is-updating')
      void status.offsetWidth
      status.classList.add('is-updating')
    }
  }

  const setProgress = (percent: number, label?: string) => {
    const clamped = Math.max(8, Math.min(100, Math.round(percent)))
    if (bar) {
      bar.classList.add('is-determinate')
      bar.style.setProperty('--progress', `${clamped}%`)
    }
    if (label)
      setStatus(label)
  }

  const finish = () => {
    if (dismissed) return
    dismissed = true
    if (observer) observer.disconnect()
    window.clearInterval(pollTimer)
    window.clearTimeout(fallbackTimer)
    window.clearTimeout(ceilingTimer)
    card?.classList.add('is-ready')
    setProgress(100, 'Workspace ready')
    const elapsed = performance.now() - startedAt
    const wait = Math.max(220, MIN_IN_WINDOW_MS - elapsed)
    window.setTimeout(() => {
      root.setAttribute('data-app-splash', 'leaving')
      window.setTimeout(() => {
        root.removeAttribute('data-app-splash')
      }, FADE_OUT_MS)
    }, wait)
  }

  const maybeFinish = () => {
    if (metricReady && warmupReady)
      finish()
  }

  const pollWarmup = () => {
    if (dismissed || inflight) return
    inflight = true
    void fetch('/__warmup', { cache: 'no-store' })
      .then(res => (res.ok ? res.json() as Promise<WarmupStatusPayload> : null))
      .then((data) => {
        if (dismissed) return
        if (!data || typeof data.percent !== 'number') {
          warmupFailures += 1
          if (warmupFailures >= 2) {
            warmupReady = true
            maybeFinish()
          }
          return
        }
        warmupFailures = 0
        liveWarmup = true
        window.clearTimeout(fallbackTimer)
        setProgress(data.percent, typeof data.label === 'string' ? data.label : undefined)
        if (data.essentialDone) {
          warmupReady = true
          maybeFinish()
        }
      })
      .catch(() => {
        warmupFailures += 1
        if (warmupFailures >= 2) {
          warmupReady = true
          maybeFinish()
        }
      })
      .finally(() => {
        inflight = false
      })
  }

  fallbackTimer = window.setTimeout(() => {
    if (!liveWarmup && !dismissed)
      setStatus('Indexing system & files…')
  }, 550)

  ceilingTimer = window.setTimeout(() => {
    finish()
  }, MAX_IN_WINDOW_MS)

  if (!metricReady && healthMetric) {
    observer = new MutationObserver(() => {
      if (healthMetric.hasAttribute('data-metric-ready')) {
        metricReady = true
        observer?.disconnect()
        maybeFinish()
      }
    })
    observer.observe(healthMetric, { attributes: true, attributeFilter: ['data-metric-ready'] })
  }

  pollTimer = window.setInterval(pollWarmup, WARMUP_POLL_MS)
  pollWarmup()
}

function bootSplash(): void {
  signalNativeSplashReady()
  dismissInWindowSplash()
}

if (document.readyState === 'loading')
  document.addEventListener('DOMContentLoaded', bootSplash, { once: true })
else
  bootSplash()
