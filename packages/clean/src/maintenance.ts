import { exec, isWindows } from '@system-cleaner/core'
import { WINDOWS_MAINTENANCE_TASKS } from './maintenance-windows'

/**
 * The macOS maintenance routines an app like this is expected to offer —
 * OnyX's whole reason to exist, and CleanMyMac's Maintenance tab.
 *
 * The table lived inside the CLI's `optimize` command, which meant the app had
 * no way to run any of it. It is here so that the CLI and `/api/run-maintenance`
 * execute the same list rather than two lists that drift.
 */
export interface MaintenanceTask {
  id: string
  name: string
  /** What the task does. */
  description: string
  /** What the user will notice afterwards — the reason to run it. */
  effect: string
  command: string
  /**
   * A task the app itself cannot run.
   *
   * The agent has no terminal to prompt on, so `sudo` here would hang on a
   * password nobody can type. These are listed with their command instead, and
   * the UI offers to copy it — an honest "here is what to run" beats a button
   * that can only ever fail.
   */
  requiresSudo: boolean
  /**
   * Where the person has to run it themselves, when this app cannot.
   *
   * Named rather than assumed, because the page is prerendered and cannot be
   * told which platform it is on. It used to read "needs Terminal" in the
   * markup, which is wrong on a machine whose answer is an Administrator
   * PowerShell.
   */
  elevationLabel: string
  category: 'caches' | 'services' | 'network' | 'storage'
  icon: string
}

const MACOS_TASKS: Omit<MaintenanceTask, 'elevationLabel'>[] = [
  {
    id: 'launch-services',
    name: 'Rebuild Launch Services',
    description: 'Re-register every app bundle with the Launch Services database',
    effect: 'Fixes an "Open With" menu showing duplicates, ghosts of deleted apps, or the wrong default',
    command: '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -kill -r -domain local -domain system -domain user',
    requiresSudo: false,
    category: 'services',
    icon: 'i-f7-app-fill',
  },
  {
    id: 'finder',
    name: 'Restart Finder',
    description: 'Relaunch the Finder process',
    effect: 'Clears a Finder stuck on stale thumbnails, wrong sizes, or a window that will not redraw',
    command: 'killall Finder',
    requiresSudo: false,
    category: 'services',
    icon: 'i-f7-folder-fill',
  },
  {
    id: 'dock',
    name: 'Restart Dock',
    description: 'Relaunch the Dock process',
    effect: 'Clears stuck icons, a frozen Mission Control, and a Dock that ignores its own settings',
    command: 'killall Dock',
    requiresSudo: false,
    category: 'services',
    icon: 'i-f7-macwindow',
  },
  {
    id: 'font-cache',
    name: 'Clear Font Cache',
    description: 'Drop the ATS font databases so they are rebuilt on demand',
    effect: 'Fixes garbled, missing, or duplicated fonts in menus and documents',
    command: 'atsutil databases -remove 2>/dev/null',
    requiresSudo: false,
    category: 'caches',
    icon: 'i-f7-textformat',
  },
  {
    id: 'quicklook-cache',
    name: 'Reset QuickLook',
    description: 'Reset the QuickLook generator and its thumbnail cache',
    effect: 'Fixes blank or wrong previews when you press Space on a file',
    command: 'qlmanage -r cache 2>/dev/null && qlmanage -r 2>/dev/null',
    requiresSudo: false,
    category: 'caches',
    icon: 'i-f7-eye-fill',
  },
  {
    id: 'saved-state',
    name: 'Clear Saved App State',
    description: 'Remove saved window state older than 30 days',
    effect: 'Stops long-quit apps from reopening the windows and documents they had months ago',
    command: 'find ~/Library/Saved\\ Application\\ State -name "*.savedState" -mtime +30 -exec rm -rf {} + 2>/dev/null',
    requiresSudo: false,
    category: 'storage',
    icon: 'i-f7-macwindow',
  },
  {
    id: 'sqlite-vacuum',
    name: 'Compact Mail & Safari Databases',
    description: 'VACUUM the Mail and Safari SQLite databases',
    effect: 'Shrinks databases that have grown far past their content, and speeds up search in both',
    command: 'pgrep -x Mail >/dev/null && echo "SKIP: Mail is running" || (test -d ~/Library/Mail && find ~/Library/Mail -name "*.db" -exec sqlite3 {} "VACUUM;" \\; 2>/dev/null || true); pgrep -x Safari >/dev/null && echo "SKIP: Safari is running" || (test -d ~/Library/Safari && find ~/Library/Safari -name "*.db" -exec sqlite3 {} "VACUUM;" \\; 2>/dev/null || true)',
    requiresSudo: false,
    category: 'storage',
    icon: 'i-f7-doc-chart-fill',
  },
  {
    id: 'fix-preferences',
    name: 'Check Preference Files',
    description: 'Lint every .plist in ~/Library/Preferences and report the corrupt ones',
    effect: 'Names the preference files behind an app that forgets its settings on every launch',
    command: 'find ~/Library/Preferences -name "*.plist" -exec plutil -lint {} \\; 2>&1 | { grep -v "OK$" || true; } | head -40',
    requiresSudo: false,
    category: 'storage',
    icon: 'i-f7-gear-alt-fill',
  },
  {
    id: 'disk-permissions',
    name: 'Repair Home Permissions',
    description: 'Reset the permissions and ACLs on your home directory to their defaults',
    effect: 'Fixes "you do not have permission" on files you own',
    command: 'diskutil resetUserPermissions / $(id -u)',
    requiresSudo: false,
    category: 'storage',
    icon: 'i-f7-lock-shield-fill',
  },

  // ── Tasks the app cannot run itself ─────────────────────────
  {
    id: 'dns-cache',
    name: 'Flush DNS Cache',
    description: 'Clear the resolver cache and restart mDNSResponder',
    effect: 'Fixes a site that resolves to an address it moved off days ago',
    command: 'sudo dscacheutil -flushcache && sudo killall -HUP mDNSResponder',
    requiresSudo: true,
    category: 'network',
    icon: 'i-f7-wifi',
  },
  {
    id: 'network-stack',
    name: 'Reset Network Stack',
    description: 'Flush the routing table and the ARP cache',
    effect: 'Fixes a Mac that stays offline after a network change until it reboots',
    command: 'sudo route -n flush 2>/dev/null && sudo arp -a -d 2>/dev/null',
    requiresSudo: true,
    category: 'network',
    icon: 'i-f7-antenna-radiowaves-left-right',
  },
  {
    id: 'bluetooth-reset',
    name: 'Reset Bluetooth',
    description: 'Restart the Bluetooth daemon',
    effect: 'Fixes a mouse, keyboard, or pair of headphones that will not reconnect',
    command: 'sudo pkill bluetoothd 2>/dev/null',
    requiresSudo: true,
    category: 'services',
    icon: 'i-f7-antenna-radiowaves-left-right',
  },
  {
    id: 'spotlight',
    name: 'Rebuild Spotlight Index',
    description: 'Erase and rebuild the Spotlight index on every volume',
    effect: 'Fixes search that misses files you know are there. Reindexing runs for hours afterwards',
    // `-a`, not `/`. Since Catalina the boot disk is a volume *group*: a
    // sealed read-only system volume mounted at `/` and a data volume at
    // `/System/Volumes/Data` holding `/Applications`, every home folder and
    // everything else a person searches for. `mdutil -a -s` lists them
    // separately and `man mdutil` says `-E` erases the store "for the
    // volumes indicated", so `mdutil -E /` rebuilds the one index that was
    // almost certainly fine and leaves the one that matters untouched.
    //
    // Found on a Mac whose data volume had no index at all: every one of
    // the 290 bundles Spotlight knew about was under `/System`, 42 of the
    // 43 apps in `/Applications` were unfindable, and this task could not
    // have repaired any of it. The same broken index is what made the
    // orphan scanner offer live apps for deletion in #26.
    command: 'sudo mdutil -E -a',
    requiresSudo: true,
    category: 'storage',
    icon: 'i-f7-search',
  },
  {
    id: 'maintenance-scripts',
    name: 'Run Periodic Scripts',
    description: 'Run the daily, weekly, and monthly maintenance scripts now',
    effect: 'Rotates system logs on a Mac that sleeps through the small hours when these normally run',
    command: 'sudo periodic daily weekly monthly',
    requiresSudo: true,
    category: 'services',
    icon: 'i-f7-calendar',
  },
  {
    id: 'purgeable',
    name: 'Purge Inactive Memory',
    description: 'Force the kernel to release its inactive page cache',
    effect: 'Frees memory before a heavy job. macOS does this on its own, so it rarely changes anything',
    command: 'sudo purge',
    requiresSudo: true,
    category: 'caches',
    icon: 'i-f7-memories',
  },
  {
    id: 'kext-cache',
    name: 'Rebuild Boot Caches',
    description: 'Rebuild the prelinked kernel and system caches',
    effect: 'Fixes a slow boot after a failed update or a kernel extension change',
    command: 'sudo kmutil configure-boot 2>/dev/null || sudo kextcache -system-prelinked-kernel 2>/dev/null && sudo kextcache -system-caches 2>/dev/null',
    requiresSudo: true,
    category: 'caches',
    icon: 'i-f7-power',
  },
]

/**
 * The tasks for the platform this is running on.
 *
 * Linux keeps the macOS list, which is wrong there — and `maintenance` is
 * false for Linux in the capability map, so the screen is replaced with a
 * sentence rather than reached.
 */
export const MAINTENANCE_TASKS: MaintenanceTask[] = isWindows
  ? WINDOWS_MAINTENANCE_TASKS
  : MACOS_TASKS.map(task => ({ ...task, elevationLabel: 'Terminal' }))

export function getMaintenanceTask(id: string): MaintenanceTask | undefined {
  return MAINTENANCE_TASKS.find(task => task.id === id)
}

export interface MaintenanceRunResult {
  id: string
  name: string
  success: boolean
  /** True when the task was refused because only a terminal can run it. */
  needsSudo: boolean
  /** The command to run by hand, present whenever `needsSudo` is true. */
  command?: string
  output: string
  error?: string
  durationMs: number
}

/**
 * `killall Finder` writes nothing and exits 0; `plutil -lint` exits non-zero
 * when it finds a bad file, which is a successful *check*. The exit code alone
 * is not the answer for either, so a task that produced output is treated as
 * having run. One stopped at the deadline did not finish.
 */
export function taskFinished(result: { ok: boolean, stdout: string, timedOut?: boolean }): boolean {
  return result.ok || (!result.timedOut && result.stdout.length > 0)
}

/**
 * Run one maintenance task.
 *
 * A `sudo` task is refused rather than attempted: `exec` has no terminal, so
 * the password prompt would go to a pipe nobody is reading and the task would
 * sit there until its timeout. Refusing costs nothing and lets the caller show
 * the command instead.
 */
export async function runMaintenanceTask(id: string): Promise<MaintenanceRunResult> {
  const task = getMaintenanceTask(id)
  if (!task) {
    return {
      id,
      name: id,
      success: false,
      needsSudo: false,
      output: '',
      error: 'Unknown maintenance task',
      durationMs: 0,
    }
  }

  if (task.requiresSudo) {
    return {
      id: task.id,
      name: task.name,
      success: false,
      needsSudo: true,
      command: task.command,
      output: '',
      error: 'This task needs administrator rights, which have to be granted in Terminal',
      durationMs: 0,
    }
  }

  const startedAt = Date.now()
  // `exec` runs everything through `sh -c`, which Windows does not have — and
  // these commands are cmd syntax regardless, with `%VAR%` expansion and `&`
  // sequencing that no POSIX shell would read the same way.
  const result = isWindows
    ? await runThroughCmd(task.command)
    : await exec(task.command, { timeout: 120_000 })

  return {
    id: task.id,
    name: task.name,
    success: taskFinished(result),
    needsSudo: false,
    output: (result.stdout || '').slice(0, 4000),
    error: result.ok ? undefined : (result.stderr || '').slice(0, 500) || undefined,
    durationMs: Date.now() - startedAt,
  }
}

/** Run a cmd.exe command line, without a shell wrapper in between. */
async function runThroughCmd(command: string): Promise<{ ok: boolean, stdout: string, stderr: string, timedOut?: boolean }> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const proc = Bun.spawn(['cmd.exe', '/d', '/c', command], {
      env: { ...process.env },
      stdout: 'pipe',
      stderr: 'pipe',
      stdin: 'ignore',
    })
    const TIMED_OUT = Symbol('cmd-timeout')
    const collected = (async () => {
      const [stdout, stderr] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
      ])
      const code = await proc.exited
      return { ok: code === 0, stdout, stderr }
    })()
    const deadline = new Promise<typeof TIMED_OUT>((resolve) => {
      timer = setTimeout(() => {
        resolve(TIMED_OUT)
        try { proc.kill() }
        catch {}
      }, 120_000)
    })
    const settled = await Promise.race([collected, deadline])
    if (settled === TIMED_OUT) {
      collected.catch(() => {})
      void (proc.stdout as ReadableStream<Uint8Array>).cancel().catch(() => {})
      void (proc.stderr as ReadableStream<Uint8Array>).cancel().catch(() => {})
      return { ok: false, stdout: '', stderr: 'timed out after 120000ms', timedOut: true }
    }
    return settled
  }
  catch (err) {
    return { ok: false, stdout: '', stderr: err instanceof Error ? err.message : String(err) }
  }
  finally {
    if (timer) clearTimeout(timer)
  }
}
