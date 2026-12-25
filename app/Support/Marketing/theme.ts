/**
 * Small standalone boot script emitted into the marketing layout `<head>` as
 * raw HTML text via `{!! marketingBootScript !!}`.
 *
 * Responsibilities:
 *  1. Resolve light/dark theme before first paint (`?theme=` -> saved choice ->
 *     OS preference) and sync `data-theme`, `data-color-mode`, and `.dark`.
 *  2. Wire footer `.theme-toggle` buttons and `window.scMarketingTheme(mode)`.
 *  3. Keep the home masthead viewport uncluttered at y = 0 and slide in the
 *     frosted header once `.home-hero` scrolls out of view via a guarded
 *     `IntersectionObserver` (and re-sync across STX client navigations).
 *  4. Handle delegated `[data-copy]` click-to-copy with an ARIA live region
 *     and Escape-key dismissal for open navigation disclosures.
 */

declare global {
  interface Window {
    scMarketingTheme?: (next: string) => void
  }
}

/**
 * Runs only in the browser via `Function.prototype.toString()`. Must never
 * reference any symbol outside its own function body.
 */
function bootMarketing(): void {
  const modes = ['light', 'dark']
  const root = document.documentElement

  const attempt = (read: () => string | null): string => {
    try {
      return read() || ''
    }
    catch {
      return ''
    }
  }

  const readSaved = (): string => attempt(() => {
    const raw = localStorage.getItem('systemcleaner-appearance')
    if (raw) {
      const parsed = JSON.parse(raw) as { colorMode?: string }
      if (parsed && parsed.colorMode && modes.includes(parsed.colorMode))
        return parsed.colorMode
    }
    return localStorage.getItem('systemcleaner-theme') || ''
  })

  const requested = attempt(() => new URLSearchParams(location.search).get('theme'))
  const saved = readSaved()
  const system = attempt(() => (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'))
  const initialTheme = [requested, saved, system].find(mode => modes.includes(mode)) || 'light'

  const markToggle = (current: string | null): void => {
    for (const button of document.querySelectorAll('.theme-toggle button[data-t]'))
      button.setAttribute('aria-pressed', String(button.getAttribute('data-t') === current))
  }

  const applyTheme = (next: string): void => {
    root.setAttribute('data-theme', next)
    root.setAttribute('data-color-mode', next)
    if (root.classList && typeof root.classList.toggle === 'function')
      root.classList.toggle('dark', next === 'dark')
    markToggle(next)
  }

  applyTheme(initialTheme)

  window.scMarketingTheme = (next: string): void => {
    if (!modes.includes(next))
      return

    try {
      const raw = localStorage.getItem('systemcleaner-appearance')
      const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
      parsed.colorMode = next
      localStorage.setItem('systemcleaner-appearance', JSON.stringify(parsed))
      localStorage.setItem('systemcleaner-theme', next)
    }
    catch {}

    applyTheme(next)
  }

  let homeObserver: IntersectionObserver | null = null

  const syncHomeNav = (): void => {
    if (homeObserver && typeof homeObserver.disconnect === 'function') {
      homeObserver.disconnect()
      homeObserver = null
    }

    if (typeof document.querySelector !== 'function')
      return

    const body = document.body
    const hero = document.querySelector('.home-hero')
    const isHome = Boolean(hero) || (body && body.getAttribute('data-home-bento') === 'true')

    if (!isHome || !hero || typeof IntersectionObserver === 'undefined') {
      if (body && !hero && typeof body.setAttribute === 'function')
        body.setAttribute('data-home-bento', 'false')
      if (typeof root.removeAttribute === 'function') {
        root.removeAttribute('data-home-nav')
        root.removeAttribute('data-home-nav-visible')
      }
      return
    }

    if (body && typeof body.setAttribute === 'function')
      body.setAttribute('data-home-bento', 'true')

    root.setAttribute('data-home-nav', 'ready')
    root.setAttribute('data-home-nav-visible', 'false')

    homeObserver = new IntersectionObserver((entries) => {
      const entry = entries[0]
      if (!entry)
        return
      root.setAttribute('data-home-nav-visible', entry.isIntersecting ? 'false' : 'true')
    }, { threshold: 0.08 })
    homeObserver.observe(hero)
  }

  const onReady = (): void => {
    applyTheme(requested && modes.includes(requested) ? requested : (root.getAttribute('data-theme') || initialTheme))
    syncHomeNav()
  }

  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', onReady, { once: true })
  else
    onReady()

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('stx:load', syncHomeNav)
    window.addEventListener('stx:navigate', () => setTimeout(syncHomeNav, 0))
    window.addEventListener('popstate', () => setTimeout(syncHomeNav, 0))
  }

  let liveRegion: HTMLElement | null = null
  const announce = (message: string): void => {
    if (!document.body)
      return
    if (!liveRegion) {
      liveRegion = document.createElement('div')
      liveRegion.setAttribute('aria-live', 'polite')
      liveRegion.setAttribute('aria-atomic', 'true')
      liveRegion.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap'
      document.body.appendChild(liveRegion)
    }
    liveRegion.textContent = ''
    setTimeout(() => {
      if (liveRegion)
        liveRegion.textContent = message
    }, 20)
  }

  document.addEventListener('click', (event: Event) => {
    const target = event.target as HTMLElement | null
    if (!target || typeof target.closest !== 'function')
      return

    const themeBtn = target.closest('.theme-toggle button[data-t]') as HTMLElement | null
    if (themeBtn) {
      const next = themeBtn.getAttribute('data-t') || ''
      if (window.scMarketingTheme && next)
        window.scMarketingTheme(next)
      return
    }

    const trigger = target.closest('[data-copy]') as HTMLElement | null
    if (!trigger)
      return

    const text = trigger.getAttribute('data-copy') || ''
    if (!text || typeof navigator === 'undefined' || !navigator.clipboard)
      return

    navigator.clipboard.writeText(text).then(() => {
      trigger.setAttribute('data-copied', 'true')
      announce(`Copied ${text}`)
      setTimeout(() => trigger.removeAttribute('data-copied'), 1600)
    }).catch(() => {})
  })

  document.addEventListener('keydown', (event: Event) => {
    if ((event as KeyboardEvent).key !== 'Escape')
      return
    for (const menu of document.querySelectorAll('.nav-menu[open]'))
      menu.removeAttribute('open')
    const active = document.activeElement as HTMLElement | null
    if (active && typeof active.closest === 'function' && active.closest('.site-nav-wrap') && typeof active.blur === 'function')
      active.blur()
  })
}

export const marketingBootScript = `<script>(${bootMarketing.toString()})()</script>`
