import { sectionForPath } from '../lib/sections'

let previousPath = ''

function recordVisit(initial: boolean): void {
  const route = location.pathname.replace(/\/+$/, '')
  if (route === previousPath || (route !== '/app/settings' && !sectionForPath(route))) return
  previousPath = route
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 5_000)
  void fetch('/api/activity-visit', {
    method: 'POST',
    keepalive: true,
    signal: controller.signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ route, initial: initial && route !== '/app/settings' }),
  }).catch(() => {}).finally(() => clearTimeout(timer))
}

recordVisit(true)
window.addEventListener('stx:navigate', () => queueMicrotask(() => recordVisit(false)))
