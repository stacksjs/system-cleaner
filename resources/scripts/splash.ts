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

const MIN_IN_WINDOW_MS = 700
const MAX_IN_WINDOW_MS = 2200
const FADE_OUT_MS = 320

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
  let dismissed = false

  const finish = () => {
    if (dismissed) return
    dismissed = true
    const elapsed = performance.now() - startedAt
    const wait = Math.max(0, MIN_IN_WINDOW_MS - elapsed)
    window.setTimeout(() => {
      root.setAttribute('data-app-splash', 'leaving')
      window.setTimeout(() => {
        root.removeAttribute('data-app-splash')
      }, FADE_OUT_MS)
    }, wait)
  }

  const status = document.querySelector<HTMLElement>('[data-app-splash-status]')
  const statusTimer = window.setTimeout(() => {
    if (status && !dismissed)
      status.textContent = 'Preparing workspace…'
  }, 550)

  const ceilingTimer = window.setTimeout(() => {
    window.clearTimeout(statusTimer)
    finish()
  }, MAX_IN_WINDOW_MS)

  const healthMetric = document.querySelector<HTMLElement>('[data-metric="health"]')
  if (!healthMetric || healthMetric.hasAttribute('data-metric-ready')) {
    window.clearTimeout(ceilingTimer)
    window.clearTimeout(statusTimer)
    finish()
    return
  }

  const observer = new MutationObserver(() => {
    if (healthMetric.hasAttribute('data-metric-ready')) {
      observer.disconnect()
      window.clearTimeout(ceilingTimer)
      window.clearTimeout(statusTimer)
      finish()
    }
  })
  observer.observe(healthMetric, { attributes: true, attributeFilter: ['data-metric-ready'] })
}

function bootSplash(): void {
  signalNativeSplashReady()
  dismissInWindowSplash()
}

if (document.readyState === 'loading')
  document.addEventListener('DOMContentLoaded', bootSplash, { once: true })
else
  bootSplash()
