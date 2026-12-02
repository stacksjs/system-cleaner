import { notifications } from '@stacksjs/desktop/browser'
import { readPref } from './preferences'

export const TRAY_CHANNEL = 'systemcleaner-tray'

let authorization: Promise<boolean> | undefined

interface NativeCraftHost {
  craft?: { notifications?: { requestPermission?: () => Promise<boolean>, show?: (notice: Record<string, unknown>) => Promise<unknown> } }
}

async function postAgentNotification(title: string, body: string, subtitle?: string): Promise<boolean> {
  try {
    const response = await fetch('/api/notify', {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, body, ...(subtitle ? { subtitle } : {}) }),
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
export async function sendNativeNotice(title: string, body: string, subtitle?: string): Promise<boolean> {
  const host = (typeof window !== 'undefined' ? window : undefined) as NativeCraftHost | undefined
  const hasCraftNotifications = Boolean(host?.craft?.notifications)

  if (hasCraftNotifications) {
    try {
      authorization ??= notifications.requestPermission().finally(() => {
        authorization = undefined
      })
      if (await authorization) {
        await notifications.show({
          id: crypto.randomUUID(),
          title,
          body,
          ...(subtitle ? { subtitle } : {}),
          sound: 'default',
        })
        return true
      }
    }
    catch {
      // Fall through to the local macOS Notification Center fallback below.
    }
  }

  return await postAgentNotification(title, body, subtitle)
}

export async function postCleanupNotice(title: string, body: string, subtitle?: string): Promise<boolean> {
  if (!readPref('notifyOnCleanup')) return false
  return await sendNativeNotice(title, body, subtitle)
}
