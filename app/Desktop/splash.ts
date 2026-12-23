import type { DesktopPlatform } from './bundle'

export interface SplashTemplateOptions {
  appName: string
  version?: string
  platform: DesktopPlatform
  /**
   * Whether the hosting window draws native macOS vibrancy behind the page.
   * When true, the card lets the desktop subtly breathe through the surface
   * instead of painting a flat opaque rectangle.
   */
  vibrant?: boolean
  /**
   * Remembered loopback port for live `GET /__warmup` progress updates while
   * the local agent prefetches caches and indexes files. Omit to render a
   * fully static splash with zero network code.
   */
  warmupPort?: number
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll('\'', '&#39;')
}

/**
 * Self-contained HTML for the native frameless startup splash window.
 *
 * Written to the app's data directory and handed to Craft via `--html-file`
 * before the local HTTP agent has even bound a port — so it must carry zero
 * external stylesheets, scripts, fonts, or image URLs and paint cleanly on the
 * very first frame in both light and dark system appearances.
 */
export function renderSplashHtml(options: SplashTemplateOptions): string {
  const name = escapeHtml(options.appName || 'SystemCleaner')
  const version = options.version ? `Version ${escapeHtml(options.version)}` : ''
  const isMac = options.platform === 'darwin'
  const subtitle = isMac
    ? 'macOS Maintenance & Disk Intelligence'
    : 'System Maintenance & Disk Intelligence'
  const privacyLine = isMac
    ? 'Everything stays on this Mac'
    : 'Everything stays on this device'
  const vibrant = options.vibrant ?? isMac
  const warmupPort = typeof options.warmupPort === 'number'
    && Number.isInteger(options.warmupPort)
    && options.warmupPort >= 1025
    && options.warmupPort <= 65535
    ? options.warmupPort
    : null
  const scriptBody = warmupPort
    ? `    const rootEl = document.getElementById('splash-root')
    const statusEl = document.getElementById('splash-status')
    const barEl = document.getElementById('splash-bar')
    const warmupUrl = 'http://127.0.0.1:${warmupPort}/__warmup'
    let live = false
    let inflight = false
    let lastStatusPrefix = ''
    function setStatus(text) {
      if (!statusEl || !text || statusEl.textContent === text) return
      const prefix = text.split('(')[0]
      statusEl.textContent = text
      if (prefix !== lastStatusPrefix) {
        lastStatusPrefix = prefix
        statusEl.classList.remove('is-updating')
        void statusEl.offsetWidth
        statusEl.classList.add('is-updating')
      }
    }
    const fallbackOne = setTimeout(function () {
      if (!live) setStatus('Indexing system & files\\u2026')
    }, 550)
    const fallbackTwo = setTimeout(function () {
      if (!live) setStatus('Preparing workspace\\u2026')
    }, 1500)
    function pollWarmup() {
      if (inflight) return
      inflight = true
      fetch(warmupUrl, { cache: 'no-store' })
        .then(function (res) { return res.ok ? res.json() : null })
        .then(function (data) {
          if (!data || typeof data.percent !== 'number') return
          live = true
          clearTimeout(fallbackOne)
          clearTimeout(fallbackTwo)
          const pct = Math.max(8, Math.min(100, Math.round(data.percent)))
          if (barEl) {
            barEl.classList.add('is-determinate')
            barEl.style.setProperty('--progress', pct + '%')
          }
          if (typeof data.label === 'string' && data.label)
            setStatus(data.label)
          if (data.done) {
            if (rootEl) rootEl.classList.add('is-ready')
            clearInterval(pollTimer)
          }
        })
        .catch(function () {})
        .finally(function () { inflight = false })
    }
    const pollTimer = setInterval(pollWarmup, 120)
    pollWarmup()`
    : `    const statusEl = document.getElementById('splash-status')
    function setStatus(text) {
      if (!statusEl || !text) return
      statusEl.textContent = text
      statusEl.classList.remove('is-updating')
      void statusEl.offsetWidth
      statusEl.classList.add('is-updating')
    }
    setTimeout(function () {
      setStatus('Indexing system & files\\u2026')
    }, 550)
    setTimeout(function () {
      setStatus('Preparing workspace\\u2026')
    }, 1400)`

  return `<!DOCTYPE html>
<html lang="en"${vibrant ? ' data-vibrant="true"' : ''}>
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${name}</title>
<style>
  :root {
    color-scheme: light dark;
    --bg: #f5f5f7;
    --bg-vibrant: rgba(246, 246, 248, 0.84);
    --ink: #1d1d1f;
    --secondary: #55555b;
    --tertiary: #63636a;
    --border: rgba(60, 60, 67, 0.14);
    --sheen: rgba(255, 255, 255, 0.72);
    --track: rgba(60, 60, 67, 0.12);
    --accent-start: #9b51ff;
    --accent-end: #6b24d6;
    --bar-glow: rgba(139, 63, 240, 0.42);
    --ring-color: rgba(139, 63, 240, 0.34);
    --ambient: rgba(139, 63, 240, 0.16);
    --pill-bg: rgba(60, 60, 67, 0.07);
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #1c1c1e;
      --bg-vibrant: rgba(30, 30, 33, 0.84);
      --ink: #f5f5f7;
      --secondary: #aeaeb5;
      --tertiary: #8e8e95;
      --border: rgba(255, 255, 255, 0.12);
      --sheen: rgba(255, 255, 255, 0.08);
      --track: rgba(255, 255, 255, 0.12);
      --accent-start: #bf7aff;
      --accent-end: #8b3ff0;
      --bar-glow: rgba(191, 122, 255, 0.52);
      --ring-color: rgba(191, 122, 255, 0.36);
      --ambient: rgba(176, 97, 255, 0.24);
      --pill-bg: rgba(255, 255, 255, 0.08);
    }
  }
  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: var(--bg);
    color: var(--ink);
    font-family: -apple-system, 'SF Pro Text', 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif;
    -webkit-font-smoothing: antialiased;
    user-select: none;
    -webkit-user-select: none;
    cursor: default;
  }
  :root[data-vibrant='true'][data-craft-native-sidebar] {
    background: transparent;
  }
  :root[data-vibrant='true'][data-craft-native-sidebar] body {
    background: var(--bg-vibrant);
  }
  .splash {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    padding: 20px 32px 34px;
    border-radius: 20px;
    box-shadow: inset 0 0 0 0.5px var(--border), inset 0 1px 0 var(--sheen);
    overflow: hidden;
  }
  .splash::before {
    content: '';
    position: absolute;
    top: -64px;
    left: 50%;
    width: 280px;
    height: 180px;
    transform: translateX(-50%);
    background: radial-gradient(ellipse at center, var(--ambient) 0%, transparent 72%);
    pointer-events: none;
    animation: splash-aura 3.4s ease-in-out infinite;
  }
  .icon-stage {
    position: relative;
    display: grid;
    place-items: center;
    width: 78px;
    height: 78px;
    animation: splash-enter 520ms cubic-bezier(0.2, 0.9, 0.25, 1) both;
  }
  .pulse-ring {
    position: absolute;
    inset: -3px;
    border-radius: 22px;
    border: 1.25px solid var(--ring-color);
    opacity: 0;
    pointer-events: none;
    animation: splash-ring-pulse 2.2s cubic-bezier(0.2, 0.7, 0.2, 1) infinite;
  }
  .pulse-ring.is-second {
    animation-delay: 1.1s;
  }
  .splash.is-ready .pulse-ring {
    animation: none;
    opacity: 0;
    transition: opacity 220ms ease;
  }
  .icon-wrap {
    position: relative;
    z-index: 1;
    display: grid;
    place-items: center;
    width: 78px;
    height: 78px;
    border-radius: 19px;
    overflow: hidden;
    background: linear-gradient(155deg, #8b3ff0 0%, #4f1aa3 56%, #22093f 100%);
    box-shadow:
      0 12px 28px rgba(34, 9, 63, 0.32),
      0 2px 6px rgba(0, 0, 0, 0.16),
      inset 0 1px 0 rgba(255, 255, 255, 0.28),
      inset 0 0 0 0.75px rgba(255, 255, 255, 0.16);
    animation: splash-float 3.2s 520ms ease-in-out infinite;
  }
  .splash.is-ready .icon-wrap {
    animation: splash-ready-pop 340ms cubic-bezier(0.2, 0.9, 0.25, 1) both;
  }
  .icon-wrap::before {
    content: '';
    position: absolute;
    inset: -16% -40%;
    z-index: 2;
    background: linear-gradient(112deg, transparent 34%, rgba(255, 255, 255, 0.26) 50%, transparent 66%);
    transform: translateX(-125%);
    pointer-events: none;
    animation: splash-sheen 2.8s 400ms cubic-bezier(0.4, 0, 0.2, 1) infinite;
  }
  .icon-wrap::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: inherit;
    background:
      radial-gradient(circle at 82% 8%, rgba(210, 123, 255, 0.62) 0%, transparent 62%),
      linear-gradient(180deg, rgba(255, 255, 255, 0.2) 0%, transparent 50%);
    pointer-events: none;
  }
  .icon-mark {
    position: relative;
    z-index: 1;
    width: 50px;
    height: 50px;
    overflow: visible;
    filter: drop-shadow(0 3px 6px rgba(18, 0, 42, 0.35));
  }
  .icon-slice {
    transform-box: fill-box;
    transform-origin: center;
    animation: splash-slice-pulse 1.9s ease-in-out infinite;
  }
  .splash.is-ready .icon-slice {
    animation: none;
    transform: translate(0, 0);
    transition: transform 240ms cubic-bezier(0.2, 0.9, 0.25, 1);
  }
  .title {
    margin-top: 16px;
    font-family: -apple-system, 'SF Pro Display', 'Segoe UI Variable Display', system-ui, sans-serif;
    font-size: 20px;
    font-weight: 650;
    letter-spacing: -0.025em;
    line-height: 1.2;
    animation: splash-rise 440ms 60ms cubic-bezier(0.2, 0.85, 0.25, 1) both;
  }
  .subtitle {
    margin-top: 4px;
    font-size: 12.5px;
    color: var(--secondary);
    letter-spacing: -0.005em;
    animation: splash-rise 440ms 100ms cubic-bezier(0.2, 0.85, 0.25, 1) both;
  }
  .version {
    margin-top: 9px;
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--pill-bg);
    color: var(--secondary);
    font-size: 10.5px;
    font-weight: 550;
    font-variant-numeric: tabular-nums;
    letter-spacing: 0.01em;
    animation: splash-rise 440ms 130ms cubic-bezier(0.2, 0.85, 0.25, 1) both;
  }
  .progress-wrap {
    margin-top: 18px;
    width: 236px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 7px;
    animation: splash-rise 440ms 160ms cubic-bezier(0.2, 0.85, 0.25, 1) both;
  }
  .progress-track {
    position: relative;
    width: 100%;
    height: 3.5px;
    border-radius: 999px;
    background: var(--track);
    overflow: hidden;
  }
  .progress-bar {
    position: absolute;
    top: 0;
    left: 0;
    width: 44%;
    height: 100%;
    border-radius: 999px;
    background: linear-gradient(90deg, var(--accent-start), var(--accent-end));
    animation: splash-slide 1.25s cubic-bezier(0.4, 0, 0.2, 1) infinite;
  }
  .progress-bar.is-determinate {
    animation: none;
    left: 0;
    width: var(--progress, 12%);
    overflow: hidden;
    box-shadow: 0 0 10px var(--bar-glow);
    transition: width 320ms cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  .progress-bar.is-determinate::after {
    content: '';
    position: absolute;
    inset: 0;
    background: linear-gradient(90deg, transparent 0%, rgba(255, 255, 255, 0.58) 50%, transparent 100%);
    transform: translateX(-100%);
    animation: splash-bar-shimmer 1.35s cubic-bezier(0.4, 0, 0.2, 1) infinite;
  }
  .splash.is-ready .progress-bar.is-determinate::after {
    animation: none;
    opacity: 0;
  }
  .status {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    text-align: center;
    font-size: 11px;
    font-variant-numeric: tabular-nums;
    color: var(--tertiary);
    letter-spacing: -0.005em;
  }
  .status.is-updating {
    animation: splash-status-swap 200ms cubic-bezier(0.2, 0.85, 0.25, 1) both;
  }
  .foot {
    position: absolute;
    bottom: 12px;
    left: 0;
    right: 0;
    text-align: center;
    font-size: 10px;
    color: var(--tertiary);
    opacity: 0.85;
    animation: splash-rise 440ms 210ms cubic-bezier(0.2, 0.85, 0.25, 1) both;
  }
  @keyframes splash-enter {
    0% { opacity: 0; transform: scale(0.84) translateY(8px); }
    68% { opacity: 1; transform: scale(1.025) translateY(-1px); }
    100% { opacity: 1; transform: scale(1) translateY(0); }
  }
  @keyframes splash-float {
    0%, 100% { transform: translateY(0); }
    50% { transform: translateY(-2.5px); }
  }
  @keyframes splash-ready-pop {
    0% { transform: scale(1); }
    45% { transform: scale(1.04); }
    100% { transform: scale(1); }
  }
  @keyframes splash-ring-pulse {
    0% { opacity: 0; transform: scale(0.96); }
    18% { opacity: 0.55; }
    100% { opacity: 0; transform: scale(1.48); }
  }
  @keyframes splash-aura {
    0%, 100% { opacity: 0.78; transform: translateX(-50%) scale(0.96); }
    50% { opacity: 1; transform: translateX(-50%) scale(1.06); }
  }
  @keyframes splash-sheen {
    0%, 62% { transform: translateX(-125%); }
    100% { transform: translateX(135%); }
  }
  @keyframes splash-slice-pulse {
    0%, 100% { transform: translate(0, 0); }
    50% { transform: translate(2.1px, -2.1px); }
  }
  @keyframes splash-rise {
    from { opacity: 0; transform: translateY(6px); }
    to { opacity: 1; transform: translateY(0); }
  }
  @keyframes splash-slide {
    0% { transform: translateX(-110%); }
    55% { transform: translateX(135%); }
    100% { transform: translateX(255%); }
  }
  @keyframes splash-bar-shimmer {
    0% { transform: translateX(-100%); }
    100% { transform: translateX(220%); }
  }
  @keyframes splash-status-swap {
    from { opacity: 0; transform: translateY(3px); }
    to { opacity: 1; transform: translateY(0); }
  }
  @media (prefers-reduced-motion: reduce) {
    .splash::before, .icon-stage, .icon-wrap, .icon-wrap::before, .icon-slice,
    .pulse-ring, .title, .subtitle, .version, .progress-wrap, .foot, .status.is-updating { animation: none; }
    .pulse-ring { display: none; }
    .progress-bar { animation: none; width: 62%; left: 19%; }
    .progress-bar.is-determinate { left: 0; width: var(--progress, 62%); transition: none; box-shadow: none; }
    .progress-bar.is-determinate::after { animation: none; display: none; }
  }
</style>
</head>
<body>
  <main class="splash" id="splash-root" role="status" aria-live="polite" aria-label="Starting ${name}">
    <div class="icon-stage" aria-hidden="true">
      <span class="pulse-ring"></span>
      <span class="is-second pulse-ring"></span>
      <div class="icon-wrap">
        <svg class="icon-mark" viewBox="0 0 64 64" fill="none">
          <defs>
            <linearGradient id="splash-slice" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stop-color="#fbeaff" />
              <stop offset="1" stop-color="#d9a2ff" />
            </linearGradient>
          </defs>
          <path class="icon-ring" fill="#ffffff" d="M53.67 28.18 A22 22 0 1 1 35.82 10.33 L33.91 21.17 A11 11 0 1 0 42.83 30.09 Z" />
          <path class="icon-slice" fill="url(#splash-slice)" d="M40.73 6.81 A24 24 0 0 1 57.19 23.27 L46.62 26.30 A13 13 0 0 0 37.70 17.38 Z" />
        </svg>
      </div>
    </div>
    <h1 class="title">${name}</h1>
    <p class="subtitle">${subtitle}</p>${version ? `\n    <span class="version">${version}</span>` : ''}
    <div class="progress-wrap">
      <div class="progress-track"><span class="progress-bar" id="splash-bar"></span></div>
      <span class="status" id="splash-status">Starting local engine&hellip;</span>
    </div>
    <p class="foot">${privacyLine}</p>
  </main>
  <script>
${scriptBody}
  </script>
</body>
</html>
`
}
