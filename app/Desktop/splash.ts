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
    --ambient: rgba(139, 63, 240, 0.14);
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
      --ambient: rgba(176, 97, 255, 0.22);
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
  }
  .icon-wrap {
    position: relative;
    display: grid;
    place-items: center;
    width: 78px;
    height: 78px;
    border-radius: 19px;
    background: linear-gradient(155deg, #8b3ff0 0%, #4f1aa3 56%, #22093f 100%);
    box-shadow:
      0 12px 28px rgba(34, 9, 63, 0.32),
      0 2px 6px rgba(0, 0, 0, 0.16),
      inset 0 1px 0 rgba(255, 255, 255, 0.28),
      inset 0 0 0 0.75px rgba(255, 255, 255, 0.16);
    animation: splash-enter 420ms cubic-bezier(0.2, 0.85, 0.25, 1) both;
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
    filter: drop-shadow(0 3px 6px rgba(18, 0, 42, 0.35));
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
    width: 184px;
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
  .status {
    font-size: 11px;
    color: var(--tertiary);
    letter-spacing: -0.005em;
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
  }
  @keyframes splash-enter {
    from { opacity: 0; transform: scale(0.9); }
    to { opacity: 1; transform: scale(1); }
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
  @media (prefers-reduced-motion: reduce) {
    .icon-wrap, .title, .subtitle, .version, .progress-wrap { animation: none; }
    .progress-bar { animation: none; width: 62%; left: 19%; }
  }
</style>
</head>
<body>
  <main class="splash" role="status" aria-live="polite" aria-label="Starting ${name}">
    <div class="icon-wrap" aria-hidden="true">
      <svg class="icon-mark" viewBox="0 0 64 64" fill="none">
        <defs>
          <linearGradient id="splash-slice" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stop-color="#fbeaff" />
            <stop offset="1" stop-color="#d9a2ff" />
          </linearGradient>
        </defs>
        <path fill="#ffffff" d="M53.67 28.18 A22 22 0 1 1 35.82 10.33 L33.91 21.17 A11 11 0 1 0 42.83 30.09 Z" />
        <path fill="url(#splash-slice)" d="M40.73 6.81 A24 24 0 0 1 57.19 23.27 L46.62 26.30 A13 13 0 0 0 37.70 17.38 Z" />
      </svg>
    </div>
    <h1 class="title">${name}</h1>
    <p class="subtitle">${subtitle}</p>${version ? `\n    <span class="version">${version}</span>` : ''}
    <div class="progress-wrap">
      <div class="progress-track"><span class="progress-bar"></span></div>
      <span class="status" id="splash-status">Starting local engine&hellip;</span>
    </div>
    <p class="foot">${privacyLine}</p>
  </main>
  <script>
    setTimeout(function () {
      const el = document.getElementById('splash-status')
      if (el) el.textContent = 'Preparing workspace\u2026'
    }, 650)
  </script>
</body>
</html>
`
}
