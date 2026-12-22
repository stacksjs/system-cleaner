/**
 * What the menu bar page keeps doing while its popover is closed, and how the
 * two pages that stay open avoid doing the same thing twice. Rules only, so
 * they can be tested without a window.
 */
import type { MenuBarStat } from './preferences'

const TRAY_PATH = '/app/tray'

/**
 * Whether a background job may run on this page now. Pages in a window stop
 * while they are hidden. The menu bar page is hidden whenever its popover is
 * closed, and it is the only page left once the window is closed, so it goes on.
 */
export function mayRunNow(page: { hidden: boolean, pathname: string }): boolean {
  return !page.hidden || page.pathname === TRAY_PATH
}

/** CPU and memory in the menu bar are on screen all the time and change by the second. */
const LIVE_READING_MS = 30_000
/** Free space is shown in whole gigabytes, which take far longer to change. */
const DISK_READING_MS = 5 * 60_000
/** With no figure on screen, the only use for a reading is noticing a full disk. */
const LOW_DISK_READING_MS = 10 * 60_000

/** How old a reading may get while the popover is closed, or null when nothing needs one. */
export function closedReadingMaxAge(options: { stat: MenuBarStat, notifyOnLowDisk: boolean }): number | null {
  if (options.stat === 'cpu' || options.stat === 'memory') return LIVE_READING_MS
  if (options.stat === 'disk') return DISK_READING_MS
  return options.notifyOnLowDisk ? LOW_DISK_READING_MS : null
}

type LockManagerLike = Pick<LockManager, 'request'>

/**
 * Run `task` unless the other page is running the same one. Without waiting:
 * whichever page holds the lock is already sending the notice, and `task` must
 * read its "already sent" marker inside the lock to catch one sent just before.
 */
export async function onOnePage(
  name: string,
  task: () => Promise<void>,
  locks: LockManagerLike | undefined = typeof navigator === 'undefined' ? undefined : navigator.locks,
): Promise<void> {
  if (!locks) return await task()
  await locks.request(`systemcleaner-${name}`, { ifAvailable: true }, async (lock) => {
    if (lock) await task()
  })
}
