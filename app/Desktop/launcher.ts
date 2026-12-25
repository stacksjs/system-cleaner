/* eslint-disable ts/no-top-level-await, no-console */
/**
 * `Contents/MacOS/SystemCleaner` — the executable macOS actually launches.
 *
 * The Stacks desktop launcher (`@stacksjs/desktop-build`) opens a Craft window
 * on a remote URL, which is right for a hosted Stacks app and wrong for this
 * one: SystemCleaner inspects the Mac it is installed on, so the thing behind
 * the window has to be a server running *here*.
 *
 * So this launcher owns the whole lifecycle:
 *   1. start the bundled agent server on a loopback port — the one it used
 *      last time, or one the OS picks,
 *   2. wait until it answers,
 *   3. open the Craft window on it,
 *   4. shut the server down when the window closes.
 *
 * Step 4 is the one worth being careful about. Without it, quitting the app
 * leaves a process holding an HTTP port and a SQLite handle, and the next
 * launch inherits both.
 */

import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'
import { bundleLayout, dataDir as dataDirFor, probeRuntimeFlags, runtimeSupports as probeRuntime, splashArgs, windowArgs } from './bundle'
import { createAgentSupervisor } from '../Support/Runtime/agent-supervisor'
import { createProcessShutdown } from '../Support/Runtime/process-shutdown'
// Runs at compile time; values are inlined as literals (see bughq-key.ts & app-version.ts).
import { appBuildVersion } from './app-version' with { type: 'macro' }
import { bughqBuildKey } from './bughq-key' with { type: 'macro' }
import { renderSplashHtml } from './splash'
import { readRememberedPort, rememberPort } from '../Support/Runtime/agent-port'
import { newSessionValues } from '../Support/Runtime/agent-session'
import { coordinateSingleInstance } from '../Support/Runtime/instance-lock'
import { withToolFolders } from '../Support/Runtime/tool-path'
import { homeIsGranted, isMacAppStoreBackend, realHomeFolder } from '../../packages/core/src/sandbox'

/**
 * One executable, three jobs.
 *
 * `bun build --compile` writes a ~60 MB file whatever you compile: sixty of
 * those megabytes are the Bun runtime, and the entrypoint is a rounding error
 * on top. This app shipped three of them — launcher, agent, scanner — so the
 * bundle carried three copies of the same runtime and weighed 230 MB, of which
 * about 180 MB was that duplication. The Craft runtime, which is the part
 * people expect to be big, is 13 MB.
 *
 * So the agent and the scanner are subcommands of this binary rather than
 * binaries of their own. Both were already spawned as child processes with
 * their input in argv, so nothing about how they run changed — only which file
 * gets executed.
 *
 * This has to come before anything else at module scope: the launcher's own
 * body starts a server and opens a window as a side effect of loading.
 */
const subcommand = process.argv[2]

if (subcommand === 'agent' || subcommand === 'scan') {
  if (subcommand === 'agent') {
    // Returns as soon as the server is listening; `Bun.serve` is what keeps the
    // process alive from then on. An earlier draft called `process.exit(0)`
    // here, which killed the agent one line after it had printed the port the
    // launcher was still waiting to connect to — the launcher then timed out
    // with "the agent server never became healthy", which is true and says
    // nothing about why.
    const { runAgent } = await import('./server')
    await runAgent()
  }
  else {
    // Always exits the process. The request is argv[3], behind the subcommand.
    const { runScannerCli } = await import('../Workers/disk-scan')
    await runScannerCli(process.argv[3] ?? '')
  }

  // Everything below this point is the launcher, and a subcommand must never
  // reach it — falling through would have the agent spawn a second agent and
  // open a window. Parking here suspends module evaluation for good; the
  // process stays alive on the server's own handle.
  await new Promise(() => {})
}

const APP_NAME = 'SystemCleaner'

/** How long the server gets to bind and answer before the launcher gives up. */
const STARTUP_TIMEOUT_MS = 20_000
const POLL_INTERVAL_MS = 100
/** Keep the native splash visible long enough to finish initial warmup and show live progress, never stuck. */
const SPLASH_MIN_VISIBLE_MS = 1_800
const SPLASH_MAX_WAIT_MS = 4_500
const SPLASH_POLL_MS = 75

/**
 * The platform this bundle was assembled for.
 *
 * Narrowed rather than cast: `process.platform` admits a dozen values this app
 * has no layout for, and `bundleLayout` must not be handed one of them and
 * silently return the POSIX shape.
 */
const platform = process.platform === 'darwin' || process.platform === 'win32' ? process.platform : 'linux'

const { craftBinary, webRoot, migrationsDir } = bundleLayout(process.execPath, platform)

/**
 * The Mac App Store edition turns this around. Apple's sandbox will not let a
 * helper put up a window of its own, so there Craft's App Store runtime is the
 * app's main executable and starts this binary as `craft-backend`, inside its
 * sandbox. This binary then starts the agent as usual and, instead of opening
 * a window, speaks Craft's bundle protocol: one loopback URL with a session
 * token on stdout, then stdin held open until the window goes away.
 */
const craftBackend = isMacAppStoreBackend()

/**
 * Application data lives beside the user's other application data, never next
 * to the binary. An installed app sits somewhere the user cannot write -
 * `/Applications`, `C:\\Program Files` - and is replaced wholesale on update,
 * so cleanup history stored inside it would be both unwritable and disposable.
 */
const dataDir = dataDirFor(platform, APP_NAME, os.homedir(), process.env)
const databasePath = path.join(dataDir, 'system-cleaner.sqlite')

/**
 * The port this app used last time.
 *
 * See `app/Support/Runtime/agent-port.ts` for why an app on a loopback port
 * has to keep the same one: the port is the page's origin, and an origin that
 * changes every launch empties everything the page has stored against it.
 */
const portFile = path.join(dataDir, 'agent-port')

function fail(message: string): never {
  console.error(`[${APP_NAME}] ${message}`)
  process.exit(1)
}

for (const [label, target] of [
  ...(craftBackend ? [] : [['Craft runtime', craftBinary]] as const),
  ['web payload', webRoot],
] as const) {
  if (!fs.existsSync(target))
    fail(`${label} missing from the app bundle: ${target}`)
}

fs.mkdirSync(dataDir, { recursive: true })

const afterUpdate = platform === 'darwin' && process.argv.includes('--updated')
const lockFile = path.join(dataDir, 'launcher.lock')
const rememberedPort = readRememberedPort(portFile)
let releaseInstanceLock: () => void = () => {}
if (!craftBackend && process.env.SYSTEM_CLEANER_ALLOW_MULTIPLE !== '1') {
  const handoff = await coordinateSingleInstance({
    lockFile,
    port: rememberedPort,
    relaunchGraceMs: afterUpdate ? 2_000 : 400,
  })
  if (handoff.action === 'handed-off')
    process.exit(0)
  releaseInstanceLock = handoff.lock.release
}

const splashEnabled = !craftBackend && !afterUpdate && process.env.SYSTEM_CLEANER_NO_SPLASH !== '1'
const KNOWN_RUNTIME_FLAGS = [
  '--frameless',
  '--html-file',
  '--html',
  '--no-resize',
  '--always-on-top',
  '--no-devtools',
  '--hide-dock-icon',
  '--corner-radius',
  '--web-window-material',
  '--titlebar-hidden',
  '--no-web-chrome-controls',
  '--web-sidebar-material',
  '--tray-popover',
  '--persistent-storage',
  '--system-tray',
  '--keep-running',
] as const
const knownFlagSet = new Set<string>(KNOWN_RUNTIME_FLAGS)
const probedFlags = craftBackend ? new Set<string>() : probeRuntimeFlags(craftBinary, KNOWN_RUNTIME_FLAGS)
const supportsFlag = (flag: string): boolean => (
  knownFlagSet.has(flag) ? probedFlags.has(flag) : probeRuntime(craftBinary, flag)
)

let splash: Bun.Subprocess | null = null
let splashStartedAt = 0

function closeSplash(): void {
  if (!splash) return
  const active = splash
  splash = null
  try { active.kill('SIGTERM') }
  catch {}
}

if (splashEnabled) {
  try {
    const splashFile = path.join(dataDir, 'splash.html')
    const splashHtml = renderSplashHtml({
      appName: APP_NAME,
      version: appBuildVersion(),
      platform,
      vibrant: platform === 'darwin' && supportsFlag('--web-window-material'),
      warmupPort: rememberedPort > 0 ? rememberedPort : undefined,
    })
    fs.writeFileSync(splashFile, splashHtml, 'utf8')
    const args = splashArgs(platform, {
      htmlFile: splashFile,
      html: splashHtml,
      title: APP_NAME,
      width: 420,
      height: 284,
      cornerRadius: 20,
    }, supportsFlag)
    if (args) {
      splashStartedAt = Date.now()
      splash = Bun.spawn([craftBinary, ...args], {
        stdin: 'ignore',
        stdout: 'ignore',
        stderr: 'ignore',
        windowsHide: true,
        env: { ...process.env },
      })
    }
  }
  catch {
    // A splash screen must never prevent the app itself from launching.
    closeSplash()
  }
}

/**
 * In the App Store edition, where the agent looks for the person's files.
 *
 * The sandbox points `HOME` at this app's container, so every target under
 * `~/Library` would resolve inside it and come back empty. Once the person has
 * granted their home folder, Craft holds it open and lists it in
 * `CRAFT_SECURITY_SCOPED_PATHS`; this process and the agent inherit the
 * access, and pointing the agent's `HOME` at the real folder is all every
 * `os.homedir()` underneath needs. The database stays in the container: its
 * path above was computed from the container home and is passed explicitly.
 */
const sandboxHome: Record<string, string> = {}
if (craftBackend) {
  const realHome = realHomeFolder()
  sandboxHome.SYSTEM_CLEANER_REAL_HOME = realHome
  // Claimed only once it is true: a bookmark that resolved in Craft but whose
  // access did not reach this process would otherwise point the agent at a
  // folder it cannot read and bring back the empty figures this fixes.
  if (homeIsGranted()) {
    if (canRead(path.join(realHome, 'Library'))) {
      sandboxHome.HOME = realHome
      sandboxHome.SYSTEM_CLEANER_HOME_GRANTED = '1'
    }
    else {
      console.error(`[${APP_NAME}] ${realHome} is granted but not readable from the backend; scanning the container instead`)
    }
  }
}

function canRead(folder: string): boolean {
  try {
    fs.readdirSync(folder)
    return true
  }
  catch {
    return false
  }
}

/**
 * What the agent and the window recognise each other by; see agent-session.ts.
 * The secret is the same for every restart of the agent, because the window
 * outlives those and holds the cookie. The code is handed over only until a
 * window has been given it.
 */
const session = newSessionValues()
let windowOpened = false

function spawnAgent(requestedPort: number): Bun.Subprocess<'ignore', 'pipe', 'inherit'> {
  return Bun.spawn([process.execPath, 'agent'], {
    stdout: 'pipe',
    stderr: 'inherit',
    // Same binary, so it carries the GUI subsystem and shows nothing anyway -
    // set for the same reason as below, so neither spawn depends on that
    // happening to stay true.
    windowsHide: true,
    env: {
      ...process.env,
      APP_ENV: 'production',
      NODE_ENV: 'production',
      // The control plane in `routes/api.ts` is registered only for the local
      // agent. This build is a production build *and* the local agent, which is
      // exactly the case the flag exists to express.
      SYSTEM_CLEANER_AGENT: '1',
      SYSTEM_CLEANER_DESKTOP_SESSION: '1',
      SYSTEM_CLEANER_WARM_INDEX: '1',
      // The ingest key baked in at build time, unless the environment overrides
      // it. Reporting itself stays opt-in: the agent sends nothing until the
      // user turns it on or presses Send on a report.
      BUGHQ_KEY: process.env.BUGHQ_KEY || bughqBuildKey(),
      // GUI launches often omit user-scoped tool folders (Homebrew, Pantry, Bun, WinGet).
      [process.platform === 'win32' && 'Path' in process.env && !('PATH' in process.env) ? 'Path' : 'PATH']: withToolFolders(
        process.env.PATH ?? process.env.Path,
        os.homedir(),
        process.platform,
        process.env,
      ),
      SYSTEM_CLEANER_WEB_ROOT: webRoot,
      SYSTEM_CLEANER_MIGRATIONS: migrationsDir,
      SYSTEM_CLEANER_PORT: String(requestedPort),
      SYSTEM_CLEANER_PARENT_PID: String(process.pid),
      SYSTEM_CLEANER_SESSION_SECRET: session.secret,
      SYSTEM_CLEANER_SESSION_CODE: windowOpened ? '' : session.code,
      DB_CONNECTION: 'sqlite',
      DB_DATABASE_PATH: databasePath,
      ...sandboxHome,
    },
  })
}

let craft: Bun.Subprocess | null = null

/**
 * Read the port off the server's first line of output.
 *
 * Asking the OS for a free port and reading back what it gave us beats picking
 * a fixed one: a fixed port collides with whatever else the user happens to be
 * running, and a second copy of the app.
 */
async function readPort(agent: Bun.Subprocess<'ignore', 'pipe', 'inherit'>): Promise<number> {
  const reader = (agent.stdout as ReadableStream<Uint8Array>).getReader()
  const decoder = new TextDecoder()
  let buffered = ''
  const deadline = Date.now() + STARTUP_TIMEOUT_MS
  let earlyExitCode: number | null = null
  void agent.exited.then((code) => { earlyExitCode = code }).catch(() => {})

  try {
    while (true) {
      const remaining = deadline - Date.now()
      if (remaining <= 0 || earlyExitCode !== null)
        break

      let timer: ReturnType<typeof setTimeout> | undefined
      const next = await Promise.race([
        reader.read(),
        agent.exited.then((code) => {
          earlyExitCode = code
          return { done: true as const, value: undefined }
        }),
        new Promise<{ done: true, value: undefined }>((resolve) => {
          timer = setTimeout(() => resolve({ done: true, value: undefined }), remaining)
        }),
      ]).finally(() => {
        if (timer) clearTimeout(timer)
      })

      if (next.done || !next.value)
        break

      buffered += decoder.decode(next.value, { stream: true })
      const match = buffered.match(/listening on http:\/\/127\.0\.0\.1:(\d+)/)
      if (match) {
        // Keep draining stdout in the background so later writes never hit EPIPE.
        void (async () => {
          try {
            while (!(await reader.read()).done) {}
          }
          catch {}
        })()
        return Number(match[1])
      }
    }
  }
  catch {}

  throw new Error(
    earlyExitCode !== null
      ? `the agent server exited before reporting a port (code ${earlyExitCode})`
      : 'the agent server did not report a port',
  )
}

async function waitForHealth(agent: Bun.Subprocess<'ignore', 'pipe', 'inherit'>, port: number): Promise<void> {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS
  let earlyExitCode: number | null = null
  void agent.exited.then((code) => { earlyExitCode = code }).catch(() => {})

  while (Date.now() < deadline) {
    if (earlyExitCode !== null)
      throw new Error(`the agent server exited before becoming healthy (code ${earlyExitCode})`)
    try {
      const res = await fetch(`http://127.0.0.1:${port}/__health`)
      if (res.ok)
        return
    }
    catch {
      // Not up yet.
    }
    await Bun.sleep(POLL_INTERVAL_MS)
  }

  throw new Error('the agent server never became healthy')
}

const supervisor = createAgentSupervisor({
  spawn: spawnAgent,
  waitReady: async (agent) => {
    const boundPort = await readPort(agent)
    await waitForHealth(agent, boundPort)
    return boundPort
  },
  onRestart: (attempt, exitCode, targetPort) => {
    console.error(`[${APP_NAME}] agent exited unexpectedly (code ${exitCode}); restarting on port ${targetPort} (attempt ${attempt})`)
  },
  onRestartFailed: (error, attempt) => {
    console.error(`[${APP_NAME}] agent restart attempt ${attempt} failed: ${error instanceof Error ? error.message : String(error)}`)
  },
  onGiveUp: (exitCode) => {
    console.error(`[${APP_NAME}] agent exited repeatedly (last code ${exitCode}); stopping automatic restarts`)
  },
})

const shutdown = createProcessShutdown(() => {
  const currentAgent = supervisor.current()
  const list = []
  if (currentAgent) list.push(currentAgent)
  if (craft) list.push(craft)
  if (splash) list.push(splash)
  return list
})

process.on('exit', () => {
  closeSplash()
  releaseInstanceLock()
  supervisor.stop()
  shutdown.force()
})
process.on('uncaughtException', (err) => {
  console.error(`[${APP_NAME}] fatal launcher error:`, err)
  closeSplash()
  releaseInstanceLock()
  supervisor.stop()
  shutdown.force()
  process.exit(1)
})
process.on('unhandledRejection', (reason) => {
  console.error(`[${APP_NAME}] unhandled launcher rejection:`, reason)
})
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.on(signal, () => {
    closeSplash()
    releaseInstanceLock()
    supervisor.stop()
    void shutdown.stop().finally(() => process.exit(0))
  })
}

let port: number
try {
  const started = await supervisor.start(rememberedPort)
  port = started.port
}
catch (error) {
  closeSplash()
  releaseInstanceLock()
  supervisor.stop()
  shutdown.force()
  fail(error instanceof Error ? error.message : String(error))
}

rememberPort(portFile, port)

if (craftBackend) {
  // The agent's own output stays on its pipe, so this is the only line Craft
  // reads. The window is the main one: the App Store edition has no menu bar
  // popover to start from.
  // Craft accepts exactly `http://127.0.0.1:<port>/?session=<token>`; the
  // agent sends a request for that address on to the app.
  windowOpened = true
  process.stdout.write(`http://127.0.0.1:${port}/?session=${session.code}\n`)
  for await (const _chunk of Bun.stdin.stream()) {
    // Craft writes nothing; the stream ending is the signal.
  }
  supervisor.stop()
  await shutdown.stop()
  process.exit(0)
}

const fallbackInWindowSplash = splashEnabled && !splash
const extraParams = `${afterUpdate ? '&updated=1' : ''}${fallbackInWindowSplash ? '&splash=1' : ''}${splash ? '&waitWarmup=1' : ''}`
windowOpened = true
craft = Bun.spawn([
  craftBinary,
  ...windowArgs(platform, {
    url: `http://127.0.0.1:${port}/app${platform === 'darwin' ? '/tray' : ''}?session=${session.code}${extraParams}`,
    title: APP_NAME,
    width: platform === 'darwin' ? 352 : 1400,
    height: platform === 'darwin' ? 424 : 900,
    trayPopover: platform === 'darwin',
    devtools: process.env.SYSTEM_CLEANER_DEVTOOLS === '1',
    // With this on, `craft.exited` below no longer fires when the window
    // closes — only when the tray's Quit does. Which is what the shutdown
    // sequence after it already wanted: the agent is stopped when the app is
    // really going away, not when its window happens to be shut.
    tray: true,
  }, supportsFlag),
], {
  stdin: 'inherit',
  stdout: 'inherit',
  stderr: 'inherit',
  // The launcher is a GUI-subsystem binary on Windows, so it owns no console.
  // `craft-runtime.exe` is a console-subsystem one, and Windows allocates a
  // fresh console for such a child unless told not to - which would put a
  // command prompt on screen beside the app window. Ignored on POSIX.
  windowsHide: true,
  env: { ...process.env },
})

if (splash) {
  void (async () => {
    const deadline = Date.now() + SPLASH_MAX_WAIT_MS
    let windowReady = false
    let warmupReady = false
    while (splash && Date.now() < deadline) {
      if (!windowReady) {
        try {
          const res = await fetch(`http://127.0.0.1:${port}/__splash-ready`)
          if (res.ok) {
            const body = await res.json() as { ready?: boolean }
            if (body.ready) windowReady = true
          }
        }
        catch {}
      }
      if (!warmupReady) {
        try {
          const res = await fetch(`http://127.0.0.1:${port}/__warmup`)
          if (res.ok) {
            const body = await res.json() as { essentialDone?: boolean }
            if (body.essentialDone) warmupReady = true
          }
        }
        catch {}
      }
      if (windowReady && warmupReady)
        break
      await Bun.sleep(SPLASH_POLL_MS)
    }
    const remainingMin = SPLASH_MIN_VISIBLE_MS - (Date.now() - splashStartedAt)
    if (splash && remainingMin > 0)
      await Bun.sleep(remainingMin)
    closeSplash()
  })()
}

const code = await craft.exited
closeSplash()
releaseInstanceLock()
supervisor.stop()
await shutdown.stop()
process.exit(code)
