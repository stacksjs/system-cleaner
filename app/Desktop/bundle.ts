import * as fs from 'node:fs'
import * as path from 'node:path'

/**
 * Where the pieces of an installed app sit, and how to drive the window,
 * per platform.
 *
 * Extracted from `launcher.ts` because that file starts a server and opens a
 * window as a side effect of being loaded, so nothing in it could be imported
 * and checked. Every platform-dependent decision the launcher makes now lives
 * here as a pure function over an exec path and a platform name, which means
 * the Windows answers can be asserted from a Mac — and had to be, since the
 * first Windows bundle was assembled before anyone could run it.
 *
 * See stacksjs/system-cleaner#23.
 */

export type DesktopPlatform = 'darwin' | 'win32' | 'linux'

export interface BundleLayout {
  /** The Craft runtime that hosts the web view. */
  craftBinary: string
  /** The prerendered UI. */
  webRoot: string
  /** Migrations the agent applies on first run. */
  migrationsDir: string
}

/**
 * The bundle's own files, relative to the executable the OS launched.
 *
 * macOS has a prescribed shape and the paths reflect it: the launcher sits in
 * `Contents/MacOS` beside the runtime, and everything else is under
 * `Contents/Resources`. Windows prescribes nothing, so the layout is flat —
 * the directory the user unzipped, with a `resources` folder in it. Inventing
 * a `Contents/MacOS` on Windows would have been consistent and meaningless.
 */
export function bundleLayout(execPath: string, platform: DesktopPlatform): BundleLayout {
  // The path flavour follows the *platform argument*, not the host. In
  // production they always agree - the Windows launcher runs on Windows - but
  // a function that takes a platform and then applies the host's separator
  // rules cannot be checked from anywhere else, which was the entire reason
  // for pulling it out of the launcher. Handed `C:\\app\\SystemCleaner.exe` on
  // a Mac, `path.dirname` answers `.` and the runtime path came out as a bare
  // `craft-runtime.exe` relative to the working directory.
  const p = platform === 'win32' ? path.win32 : path.posix
  const execDir = p.dirname(execPath)

  if (platform === 'darwin') {
    const contents = p.dirname(execDir)
    return {
      craftBinary: p.join(execDir, 'craft-runtime'),
      webRoot: p.join(contents, 'Resources', 'web'),
      migrationsDir: p.join(contents, 'Resources', 'migrations'),
    }
  }

  return {
    craftBinary: p.join(execDir, platform === 'win32' ? 'craft-runtime.exe' : 'craft-runtime'),
    webRoot: p.join(execDir, 'resources', 'web'),
    migrationsDir: p.join(execDir, 'resources', 'migrations'),
  }
}

/**
 * Where the app keeps what it remembers.
 *
 * Never beside the binary. An installed app lives somewhere the user cannot
 * write — `/Applications`, `C:\Program Files` — and is replaced wholesale on
 * update, so cleanup history stored inside it would be both unwritable and
 * disposable.
 *
 * `env` is passed in rather than read, because `%LOCALAPPDATA%` is the only
 * correct answer on Windows and a machine with folder redirection does not put
 * it under the home directory.
 */
export function dataDir(
  platform: DesktopPlatform,
  appName: string,
  home: string,
  env: Record<string, string | undefined> = {},
): string {
  if (platform === 'darwin')
    return path.posix.join(home, 'Library', 'Application Support', appName)

  if (platform === 'win32')
    return path.win32.join(env.LOCALAPPDATA || path.win32.join(home, 'AppData', 'Local'), appName)

  // XDG, for the Linux build that does not exist yet but will land here first.
  return path.posix.join(env.XDG_DATA_HOME || path.posix.join(home, '.local', 'share'), appName)
}

/** How often to consult a flag table, in bytes. */
const PROBE_CHUNK = 1024 * 1024

/**
 * Whether a Craft runtime takes a given flag, without running it.
 *
 * Asks what the binary *supports* rather than what version it calls itself.
 * The flag appears in its own argument table, which is the fact a version
 * number was standing in for and cannot drift away from the behaviour. It also
 * works on a runtime that will not execute: macOS kills an unsigned Mach-O on
 * exec, so a `--version` probe read empty stdout and judged every flag
 * unsupported — which is what the pantry download looks like before the build
 * signs it.
 *
 * This was `grep -qa`, which Windows does not have, and the failure would have
 * been silent: `grep` missing means the spawn throws, the catch returns false,
 * and every flag reads as unsupported. The window would still open, plainly,
 * and nobody would know why.
 *
 * Read in chunks with an overlap rather than slurped whole, so a 14 MB runtime
 * costs a megabyte of memory and a flag spanning a chunk boundary is still
 * found.
 */
/**
 * Scan a Craft runtime binary once for a set of CLI flags, without executing it.
 *
 * Uses a single 1 MB streaming pass with boundary overlap rather than opening
 * and scanning the 14 MB Mach-O once per flag (which cost ~238 MB of
 * synchronous disk I/O across splash and main-window startup).
 */
export function probeRuntimeFlags(binaryPath: string, flags: readonly string[]): Set<string> {
  const found = new Set<string>()
  const unique = [...new Set(flags.filter(Boolean))]
  if (unique.length === 0) return found

  const pending = unique.map(flag => ({ flag, needle: Buffer.from(flag, 'utf8') }))
  const maxOverlap = pending.reduce((max, item) => Math.max(max, item.needle.length - 1), 0)

  let fd: number
  try {
    fd = fs.openSync(binaryPath, 'r')
  }
  catch {
    // A runtime that cannot be read is treated as incapable, which is the safe
    // answer for every flag the launcher asks about.
    return found
  }

  try {
    const buffer = Buffer.alloc(PROBE_CHUNK + maxOverlap)
    let carried = 0
    let position = 0

    while (pending.length > 0) {
      const read = fs.readSync(fd, buffer, carried, PROBE_CHUNK, position)
      if (read === 0)
        break

      const filled = carried + read
      const view = buffer.subarray(0, filled)
      for (let i = pending.length - 1; i >= 0; i--) {
        if (view.includes(pending[i].needle)) {
          found.add(pending[i].flag)
          pending.splice(i, 1)
        }
      }
      if (pending.length === 0)
        break

      // Keep the tail, so a needle straddling the boundary is seen next pass.
      carried = Math.min(maxOverlap, filled)
      buffer.copy(buffer, 0, filled - carried, filled)
      position += read
    }
  }
  catch {
    return found
  }
  finally {
    try { fs.closeSync(fd) }
    catch { /* already closed */ }
  }

  return found
}

export function runtimeSupports(binaryPath: string, flag: string): boolean {
  return probeRuntimeFlags(binaryPath, [flag]).has(flag)
}

export interface WindowOptions {
  url: string
  title: string
  width: number
  height: number
  devtools: boolean
  /**
   * Put a status item in the menu bar, and keep the process alive once the
   * window closes so it stays there.
   *
   * The two travel together on purpose. `--system-tray` without
   * `--keep-running` gives an icon that vanishes with the window, which is
   * the one state a menu bar item must not have: you close the window, the
   * number you were watching disappears, and the app is gone with no way back
   * except the dock. Craft already defaults tray apps to keep-running; it is
   * passed explicitly because that default is a property of the runtime and
   * this is a decision of the app's.
   */
  tray?: boolean
  trayPopover?: boolean
}

export interface SplashOptions {
  /** Path to the self-contained HTML splash file written in the app data dir. */
  htmlFile?: string
  /** Inline HTML fallback when the runtime supports `--html` but not `--html-file`. */
  html?: string
  title: string
  width?: number
  height?: number
  cornerRadius?: number
}

/**
 * The arguments that open the floating native splash window while the local
 * agent boots and the main window paints.
 *
 * Returns `null` if the Craft runtime cannot render a frameless HTML splash
 * cleanly — the caller then falls back to the in-window splash on `/app`.
 */
export function splashArgs(
  platform: DesktopPlatform,
  options: SplashOptions,
  supports: (flag: string) => boolean,
): string[] | null {
  if (!supports('--frameless'))
    return null

  const args: string[] = []
  if (options.htmlFile && supports('--html-file'))
    args.push('--html-file', options.htmlFile)
  else if (options.html && supports('--html'))
    args.push('--html', options.html)
  else
    return null

  args.push(
    '--title',
    options.title,
    '--width',
    String(options.width ?? 420),
    '--height',
    String(options.height ?? 284),
    '--frameless',
  )

  if (supports('--no-resize'))
    args.push('--no-resize')
  if (supports('--always-on-top'))
    args.push('--always-on-top')
  if (supports('--no-devtools'))
    args.push('--no-devtools')

  if (platform === 'darwin') {
    // Avoid a second Dock icon while the main Craft window is starting up.
    if (supports('--hide-dock-icon'))
      args.push('--hide-dock-icon')
    if (supports('--corner-radius'))
      args.push('--corner-radius', String(options.cornerRadius ?? 20))
    if (supports('--web-window-material'))
      args.push('--web-window-material')
  }

  return args
}

/**
 * The arguments that open the app's window.
 *
 * The chrome is macOS-only, and deliberately so rather than incidentally. On
 * macOS, hiding the titlebar puts the window's own buttons over the page's
 * top-left corner, which is where this app's chrome belongs — and the
 * sidebar starts its first row below them. Windows has no traffic lights to
 * offset against, and `--web-window-material` is an `NSVisualEffectView`: the
 * flag parses there and backs nothing, so asking for it would hide the
 * titlebar and leave a window with no chrome at all and no way to drag it.
 *
 * So Windows gets an ordinary titlebar. The launcher's own note on the
 * fallback path already describes the result: plain, but not broken.
 */
export function windowArgs(
  platform: DesktopPlatform,
  options: WindowOptions,
  supports: (flag: string) => boolean,
): string[] {
  const args = [options.url, '--title', options.title]

  if (platform === 'darwin' && supports('--titlebar-hidden')) {
    args.push('--titlebar-hidden')
    // The app supplies a single themed toolbar; AppKit keeps the window buttons.
    if (supports('--no-web-chrome-controls')) args.push('--no-web-chrome-controls')
    args.push(...(supports('--web-window-material')
      ? ['--web-window-material']
      : ['--web-sidebar-material', '--web-sidebar-width', '232', '--web-sidebar-material-opacity', '0.25']))
  }

  if (platform === 'darwin' && options.trayPopover) {
    if (!supports('--tray-popover')) throw new Error('The pinned Craft runtime must support --tray-popover')
    args.push('--tray-popover')
  }

  // Everything the page stores lives in `localStorage` — the colour mode read
  // before first paint, and every switch in the Settings window. Craft gives a
  // window a non-persistent store by default, which empties on quit and is not
  // shared between windows.
  if (supports('--persistent-storage'))
    args.push('--persistent-storage')

  // macOS only, like the chrome above. `--system-tray` does not merely add an
  // icon on Windows: Craft switches to building a tray application, logs
  // `FailedToCreateWindow`, and the app opens nothing at all. Passing it
  // everywhere shipped a Windows build with no window in v0.3.9.
  //
  // Nothing is lost by the gate. The menu bar item is a macOS idea, and the
  // script that drives it reads `window.craft.tray`, which is absent without
  // this flag, so the page simply stays window-only.
  if (options.tray && platform === 'darwin' && supports('--system-tray')) {
    args.push('--system-tray')
    if (supports('--keep-running'))
      args.push('--keep-running')
  }

  args.push('--width', String(options.width), '--height', String(options.height))

  if (!options.devtools)
    args.push('--no-devtools')

  return args
}
