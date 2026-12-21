import { notifications } from '@stacksjs/desktop/browser'
import { readPref } from './preferences'

export const TRAY_CHANNEL = 'systemcleaner-tray'
const ROUTES_KEY = 'systemcleaner-notification-routes'
const MAX_STORED_ROUTES = 30

let authorization: Promise<boolean> | undefined

interface NativeCraftHost {
  craft?: {
    notifications?: {
      requestPermission?: () => Promise<boolean>
      getPermissionStatus?: () => Promise<string>
      show?: (notice: Record<string, unknown>) => Promise<unknown>
    }
  }
}

export interface NativeNoticeOptions {
  id?: string
  sound?: string
  route?: string
}

export function rememberNotificationRoute(id: string, route?: string): void {
  if (!id || !route || typeof localStorage === 'undefined') return
  try {
    const raw = localStorage.getItem(ROUTES_KEY)
    const parsed = raw ? JSON.parse(raw) : {}
    const map: Record<string, string> = parsed && typeof parsed === 'object' ? parsed : {}
    map[id] = route
    const keys = Object.keys(map)
    if (keys.length > MAX_STORED_ROUTES) {
      for (const old of keys.slice(0, keys.length - MAX_STORED_ROUTES))
        delete map[old]
    }
    localStorage.setItem(ROUTES_KEY, JSON.stringify(map))
  }
  catch {
    // Storage unavailable; notification still delivers without deep-link routing.
  }
}

export function resolveNotificationRoute(id: string): string | null {
  if (!id || typeof localStorage === 'undefined') return null
  try {
    const raw = localStorage.getItem(ROUTES_KEY)
    const parsed = raw ? JSON.parse(raw) : null
    if (!parsed || typeof parsed !== 'object') return null
    const route = (parsed as Record<string, unknown>)[id]
    return typeof route === 'string' && route ? route : null
  }
  catch {
    return null
  }
}

async function postAgentNotification(title: string, body: string, subtitle?: string, sound?: string): Promise<boolean> {
  try {
    const response = await fetch('/api/notify', {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title,
        body,
        ...(subtitle ? { subtitle } : {}),
        ...(sound ? { sound } : {}),
      }),
    })
    if (!response.ok) return false
    const data = await response.json() as { delivered?: boolean }
    return data.delivered === true
  }
  catch {
    return false
  }
}

/**
 * Deliver a native system notification via Craft's UNUserNotificationCenter
 * bridge first, falling back to the local agent's macOS Notification Center
 * endpoint when the bridge is absent, unpermitted, or throws.
 */
export async function sendNativeNotice(
  title: string,
  body: string,
  subtitle?: string,
  options?: NativeNoticeOptions,
): Promise<boolean> {
  const host = (typeof window !== 'undefined' ? window : undefined) as NativeCraftHost | undefined
  const hasCraftNotifications = Boolean(host?.craft?.notifications)
  const id = options?.id || (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : String(Date.now()))
  const soundEnabled = readPref('soundEffects')
  const craftSound = options?.sound === 'silent' || !soundEnabled ? 'silent' : 'default'
  const agentSound = options?.sound === 'silent' || !soundEnabled ? 'silent' : options?.sound

  const cleanTitle = title.replace(/[\r\n]+/g, ' ').trim()
  const cleanBody = body.replace(/[\r\n]+/g, ' ').trim()
  const cleanSubtitle = subtitle ? subtitle.replace(/[\r\n]+/g, ' ').trim() : undefined

  if (options?.route)
    rememberNotificationRoute(id, options.route)

  if (hasCraftNotifications) {
    try {
      const getStatus = host?.craft?.notifications?.getPermissionStatus
      const currentStatus = typeof getStatus === 'function'
        ? String(await getStatus().catch(() => '')).trim().toLowerCase()
        : ''
      if (currentStatus !== 'denied') {
        authorization ??= notifications.requestPermission().finally(() => {
          authorization = undefined
        })
        if (await authorization) {
          await notifications.show({
            id,
            title: cleanTitle,
            body: cleanBody,
            ...(cleanSubtitle ? { subtitle: cleanSubtitle } : {}),
            sound: craftSound,
          })
          return true
        }
      }
    }
    catch {
      // Fall through to the local macOS Notification Center fallback below.
    }
  }

  return await postAgentNotification(cleanTitle, cleanBody, cleanSubtitle, agentSound)
}

export async function postCleanupNotice(
  title: string,
  body: string,
  subtitle?: string,
  options?: NativeNoticeOptions,
): Promise<boolean> {
  if (!readPref('notifyOnCleanup')) return false
  return await sendNativeNotice(title, body, subtitle, options)
}
