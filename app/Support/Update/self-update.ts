/**
 * Updating SystemCleaner itself across macOS and Windows.
 *
 * The mechanics (fetch the manifest, verify the SHA-256 download, replace the
 * bundle, relaunch) live in `@stacksjs/desktop` / Craft, paired with platform
 * manifest resolution in `./manifest` and Windows zip replacement in
 * `./downloads`. What belongs here is where releases live, tracking download
 * progress across UI navigations, and declining cleanly whenever self-update
 * cannot run safely.
 *
 * Nothing in here is reachable off the local agent: `routes/api.ts` does not
 * register the control plane on the public deployment at all.
 */

import type { AutoUpdater, UpdateManifest, UpdateProgress } from '@stacksjs/desktop'
import { spawn } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { SANDBOXED } from '@system-cleaner/core'
import {
  createGitHubUpdater,
  createSelfUpdater,
  quitLauncher,
  readBundleIdentity,
} from '@stacksjs/desktop'
import {
  canReplaceInstall,
  downloadPathFor,
  existingDownload,
  installedAppPath,
  legacyDownloadDir,
  relaunchCommand,
  removeEmptyDirs,
  sweepDownloads,
  updateDownloadDir,
  windowsApplyZipCommand,
} from './downloads'
import {
  DEFAULT_UPDATE_REPOSITORY,
  normalizeUpdateManifest,
  resolvePlatformUpdate,
} from './manifest'

/** Where releases are published. The manifest is an asset on the newest one. */
const REPOSITORY = DEFAULT_UPDATE_REPOSITORY

/**
 * How the update flow looks from a screen.
 *
 * One value rather than a set of booleans: `downloading` and `ready` and
 * `error` are mutually exclusive, and a UI that has to reconcile three flags
 * eventually renders a state that cannot happen.
 */
export type UpdateStage =
  | 'unsupported'
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'installing'
  | 'restarting'
  | 'error'

export interface UpdateStatus {
  stage: UpdateStage
  /** Version running now. */
  currentVersion: string
  /** Version on offer, when there is one. */
  latestVersion: string | null
  releaseNotes: string | null
  /** 0-100 while downloading. */
  percent: number
  bytesDownloaded: number
  bytesTotal: number
  /** Bytes per second, for a rate the user can sanity-check against their line. */
  speed: number
  error: string | null
  /** Why updating is not possible here, when `stage` is `unsupported`. */
  unsupportedReason: string | null
  /** Team ID the running macOS bundle is signed with, when applicable. */
  teamId: string | null
  checkedAt: string | null
}

/**
 * The version this process is running.
 *
 * On macOS the bundle's `Info.plist` is authoritative. On Windows the release
 * packager writes `resources/version.txt` beside `SystemCleaner.exe`. Both
 * read from disk on demand so a long-lived agent always reflects the bundle it
 * sits inside rather than stale compiled state.
 */
export function readInstalledVersion(
  appPath: string | null,
  platform: NodeJS.Platform = process.platform,
): string {
  if (appPath) {
    if (platform === 'darwin') {
      try {
        const plist = fs.readFileSync(path.join(appPath, 'Contents/Info.plist'), 'utf8')
        const match = plist.match(/<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/)
        if (match) return match[1].trim()
      }
      catch {
        // Fall through to the source tree's own answer.
      }
    }
    else if (platform === 'win32') {
      try {
        const versionFile = path.join(path.dirname(appPath), 'resources', 'version.txt')
        const value = fs.readFileSync(versionFile, 'utf8').trim().replace(/^v/, '')
        if (value) return value
      }
      catch {
        // Fall through to package.json when version.txt is absent.
      }
    }
  }

  try {
    const pkg = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../../../package.json', import.meta.url)), 'utf8'))
    return typeof pkg.version === 'string' ? pkg.version : '0.0.0'
  }
  catch {
    return '0.0.0'
  }
}

const bundlePath = installedAppPath()

function installedVersion(): string {
  return readInstalledVersion(bundlePath)
}

let status: UpdateStatus = {
  stage: 'idle',
  currentVersion: installedVersion(),
  latestVersion: null,
  releaseNotes: null,
  percent: 0,
  bytesDownloaded: 0,
  bytesTotal: 0,
  speed: 0,
  error: null,
  unsupportedReason: null,
  teamId: null,
  checkedAt: null,
}

export interface UnsupportedCheckOptions {
  sandboxed?: boolean
  appPath?: string | null
  writable?: boolean
}

/**
 * Pure platform and installability gate, exported so unit tests can assert
 * macOS, Windows, and Linux behavior on any host OS.
 */
export function unsupportedReasonFor(
  platform: NodeJS.Platform = process.platform,
  options: UnsupportedCheckOptions = {},
): string | null {
  if (platform !== 'darwin' && platform !== 'win32')
    return 'Automatic updates are only implemented for macOS and Windows.'

  const isSandboxed = options.sandboxed ?? SANDBOXED
  if (platform === 'darwin' && isSandboxed)
    return 'Installed from the App Store, which delivers its updates.'

  const resolvedApp = options.appPath === undefined ? bundlePath : options.appPath
  if (!resolvedApp)
    return 'This copy is running from the source tree, not an installed app.'

  const isWritable = options.writable ?? canReplaceInstall(resolvedApp, platform)
  if (!isWritable) {
    const parentDir = platform === 'win32' ? path.win32.dirname(resolvedApp) : path.dirname(resolvedApp)
    return `${parentDir} is not writable by this user, so the app cannot replace itself.`
  }

  return null
}

function unsupportedReason(): string | null {
  return unsupportedReasonFor(process.platform)
}

let updater: AutoUpdater | null = null
let updaterPromise: Promise<AutoUpdater> | null = null
/** The version the cached updater was built to compare against. */
let updaterVersion: string | null = null
/** The last manifest returned by `checkForUpdates()`, used for pre-install verification on Windows. */
let lastManifest: UpdateManifest | null = null

async function spawnDetachedAndQuit(
  command: string,
  args: string[],
  env?: Record<string, string>,
): Promise<void> {
  status = { ...status, stage: 'restarting', percent: 100 }
  const child = spawn(command, args, {
    detached: true,
    stdio: 'ignore',
    env: env ? { ...process.env, ...env } : process.env,
  })
  await new Promise<void>((resolve, reject) => {
    child.once('spawn', resolve)
    child.once('error', reject)
  })
  child.unref()
  // Give the active status poll time to paint the restart before quitting.
  await Bun.sleep(1100)
  quitLauncher()
}

/**
 * The updater, built once per installed version.
 *
 * On macOS this uses `@stacksjs/desktop`'s `createSelfUpdater` so Apple Team ID
 * verification pins updates to the signing identity of the running bundle. On
 * Windows it uses `createGitHubUpdater` with `normalizeUpdateManifest` so both
 * `win32-x64` and `win32-arm64` resolve cleanly and SHA-256 verification runs
 * against the release manifest.
 */
function getUpdater(): Promise<AutoUpdater> {
  const version = installedVersion()
  const settled = !['downloading', 'installing', 'restarting'].includes(status.stage)
  if (updaterVersion !== null && updaterVersion !== version && settled) {
    updater = null
    updaterPromise = null
  }

  if (updater) return Promise.resolve(updater)
  if (updaterPromise) return updaterPromise

  const parseManifest = (input: unknown) => normalizeUpdateManifest(input, process.platform, process.arch)
  const relaunch = async (appPath: string) => {
    const [command, ...args] = relaunchCommand(appPath, process.ppid, 150, process.platform)
    const env = process.platform === 'win32'
      ? {
          SC_UPDATE_PID: String(process.ppid),
          SC_UPDATE_WAIT: '150',
          SC_UPDATE_APP: appPath,
        }
      : undefined
    await spawnDetachedAndQuit(command, args, env)
  }

  updaterVersion = version
  const creation = process.platform === 'win32'
    ? Promise.resolve(createGitHubUpdater({
        repository: REPOSITORY,
        currentVersion: version,
        appPath: bundlePath ?? '',
        autoDownload: false,
        autoInstall: false,
        allowUnsignedUpdates: true,
        downloadDir: updateDownloadDir(),
        parseManifest,
        relaunch,
      }))
    : createSelfUpdater({
        repository: REPOSITORY,
        currentVersion: version,
        appPath: bundlePath ?? undefined,
        autoDownload: false,
        autoInstall: false,
        downloadDir: updateDownloadDir(),
        parseManifest,
        relaunch,
      })

  updaterPromise = creation.then((instance) => {
    instance.on('download-progress', (progress: UpdateProgress) => {
      if (progress.phase === 'downloading') {
        status = {
          ...status,
          stage: 'downloading',
          percent: progress.percent,
          bytesDownloaded: progress.bytesDownloaded ?? 0,
          bytesTotal: progress.bytesTotal ?? 0,
          speed: progress.speed ?? 0,
        }
      }
    })

    instance.on('update-downloaded', () => {
      status = { ...status, stage: 'ready', percent: 100 }
    })

    instance.on('error', (error: unknown) => {
      status = { ...status, stage: 'error', error: describe(error) }
      console.error('[SystemCleaner] self-update:', describe(error))
    })

    updater = instance
    return instance
  }).catch((error) => {
    updaterPromise = null
    throw error
  })

  return updaterPromise
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function adoptDownload(instance: AutoUpdater, file: string): boolean {
  const fields = instance as unknown as {
    downloadPath?: string | null
    verifiedDownloadPath?: string | null
  }
  if (!('downloadPath' in fields) || !('verifiedDownloadPath' in fields))
    return false

  fields.downloadPath = file
  fields.verifiedDownloadPath = file
  return true
}

/**
 * Take stock of the download directory against what the manifest now offers
 * for the running platform and architecture.
 *
 * Returns true when the matching artifact is already downloaded and verified.
 */
async function reconcileDownloads(
  instance: AutoUpdater,
  info: UpdateManifest | null,
): Promise<boolean> {
  const dir = updateDownloadDir()
  const offered = resolvePlatformUpdate(info, process.platform, process.arch)
  const keep = offered ? downloadPathFor(dir, offered.url) : null

  const removed = sweepDownloads(dir, keep)

  if (bundlePath) {
    const legacy = legacyDownloadDir(bundlePath)
    removed.push(...sweepDownloads(legacy, null))
    removeEmptyDirs(legacy, path.dirname(legacy))
  }

  if (removed.length > 0)
    console.error(`[SystemCleaner] self-update: discarded ${removed.length} stale download(s)`)

  if (!offered)
    return false

  const verified = await existingDownload(dir, offered.url, offered.sha256)
  return verified ? adoptDownload(instance, verified) : false
}

let teamIdResolved = false

async function ensureTeamId(): Promise<void> {
  if (teamIdResolved || !bundlePath || process.platform !== 'darwin')
    return
  teamIdResolved = true
  const identity = await readBundleIdentity(bundlePath)
  status = { ...status, teamId: identity.teamId }
}

/** Current state, for a screen that just opened or is polling. */
export async function updateStatus(): Promise<UpdateStatus> {
  const reason = unsupportedReason()
  if (reason)
    return { ...status, stage: 'unsupported', unsupportedReason: reason }

  await ensureTeamId()
  status = { ...status, currentVersion: installedVersion() }
  return status
}

/** Ask GitHub whether there is a newer release for this platform. */
export async function checkForUpdate(): Promise<UpdateStatus> {
  const reason = unsupportedReason()
  if (reason)
    return { ...status, stage: 'unsupported', unsupportedReason: reason }

  if (['checking', 'downloading', 'ready', 'installing', 'restarting'].includes(status.stage)) return status
  status = { ...status, stage: 'checking', error: null }

  try {
    await ensureTeamId()
    const instance = await getUpdater()
    const info: UpdateManifest | null = await instance.checkForUpdates()

    const failure = instance.getLastError()
    if (!info && failure) {
      status = {
        ...status,
        stage: 'error',
        error: `Could not check for updates: ${failure.message}`,
        checkedAt: new Date().toISOString(),
      }
      return status
    }

    const offered = resolvePlatformUpdate(info, process.platform, process.arch)
    lastManifest = offered ? info : null
    const ready = await reconcileDownloads(instance, offered ? info : null)

    const bytesTotal = offered?.size ?? 0
    status = {
      ...status,
      stage: offered ? (ready ? 'ready' : 'available') : 'up-to-date',
      currentVersion: installedVersion(),
      latestVersion: offered ? (info?.version ?? null) : null,
      releaseNotes: offered ? (info?.releaseNotes ?? null) : null,
      percent: ready ? 100 : 0,
      bytesTotal,
      bytesDownloaded: ready ? bytesTotal : 0,
      speed: 0,
      error: null,
      checkedAt: new Date().toISOString(),
    }
  }
  catch (error) {
    status = { ...status, stage: 'error', error: describe(error) }
  }

  return status
}

/** Fetch the update the last check found. */
export async function downloadUpdate(): Promise<UpdateStatus> {
  const reason = unsupportedReason()
  if (reason)
    return { ...status, stage: 'unsupported', unsupportedReason: reason }

  if (status.stage === 'downloading' || status.stage === 'ready')
    return status

  if (status.stage !== 'available')
    return { ...status, stage: 'error', error: 'No update has been found to download.' }

  status = { ...status, stage: 'downloading', percent: 0, bytesDownloaded: 0, error: null }

  void getUpdater().then(instance => instance.downloadUpdate()).catch((error) => {
    status = { ...status, stage: 'error', error: describe(error) }
  })

  return status
}

/** Verify the downloaded bundle, swap it in, and relaunch. */
export async function installUpdate(): Promise<UpdateStatus> {
  const reason = unsupportedReason()
  if (reason)
    return { ...status, stage: 'unsupported', unsupportedReason: reason }

  if (status.stage === 'installing' || status.stage === 'restarting') return status
  if (status.stage !== 'ready')
    return { ...status, stage: 'error', error: 'No update has been downloaded yet.' }

  status = { ...status, stage: 'installing', error: null }

  if (process.platform === 'win32' && bundlePath) {
    const offered = resolvePlatformUpdate(lastManifest, 'win32', process.arch)
    if (!offered) {
      status = { ...status, stage: 'error', error: 'No Windows update package is available in the release manifest.' }
      return status
    }

    void existingDownload(updateDownloadDir(), offered.url, offered.sha256).then(async (verifiedZip) => {
      if (!verifiedZip)
        throw new Error('Downloaded Windows update failed SHA-256 verification. Please download it again.')

      if (/\.zip$/i.test(verifiedZip)) {
        const spec = windowsApplyZipCommand(verifiedZip, bundlePath, process.ppid)
        await spawnDetachedAndQuit(spec.command, spec.args, spec.env)
        return
      }

      const instance = await getUpdater()
      await instance.installUpdate(true)
    }).catch((error) => {
      status = { ...status, stage: 'error', error: describe(error) }
    })

    return status
  }

  void getUpdater().then(instance => instance.installUpdate(true)).catch((error) => {
    status = { ...status, stage: 'error', error: describe(error) }
  })

  return status
}
