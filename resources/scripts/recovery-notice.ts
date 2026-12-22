/**
 * Says so when the app had to rebuild its own database and lost something.
 *
 * Asked once per launch, and again on the next one until it is answered. The
 * scheduled clean stays off until then: a folder that was protected yesterday
 * and is not today must not be found out about by its being gone.
 */
interface RecoveryPayload {
  success?: boolean
  notice?: { lostLabels?: string[] } | null
}

function listInWords(items: string[]): string {
  if (items.length < 2) return items.join('')
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

async function showRecoveryNotice(): Promise<void> {
  try {
    const response = await fetch('/api/data-recovery', { method: 'POST', cache: 'no-store' })
    const payload = await response.json() as RecoveryPayload
    const lost = payload.notice?.lostLabels ?? []
    if (!payload.success || lost.length === 0) return

    const seen = await window.nativeConfirm({
      title: 'Some settings were damaged',
      message: `SystemCleaner could not recover ${listInWords(lost)} in full. `
        + 'Check them before you clean anything: an item you protected may no longer be protected. '
        + 'Scheduled cleaning is paused until you continue.',
      confirmLabel: 'Continue',
    })
    if (seen) await fetch('/api/data-recovery-seen', { method: 'POST' })
  }
  catch { /* Asked again at the next launch. */ }
}

void showRecoveryNotice()

export {}
