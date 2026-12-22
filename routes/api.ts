import { getSystemStatus, invalidateSystemStatusDiskCache, readMemory } from '../app/Support/Monitor/system-status';
import type { Router } from '@stacksjs/bun-router';
import * as fs from 'node:fs';
import * as path from 'node:path';
import process from 'node:process';
import {
  isPathSafe,
  isWithin,
  isWindows,
  capabilities,
  classifyByGit,
  EDITION,
  execFile,
  HOME_GRANTED,
  realHomeFolder,
  safeLstat,
  SANDBOX_LIMITS,
  SANDBOXED,
  sandboxLimit,
  isWithinHome,
  refusesDeletion,
  PLATFORM,
  getDirSize,
  measureDirSize,
  measureDirSizes,
  HOME,
  sanitizePackageName,
  sanitizePid,
  sanitizeStringArray,
  TtlCache,
} from '@system-cleaner/core';
import { invalidateUpdatesCaches, getCachedUpdates, getUpdatesSummary, runUpdatesCheck } from './updates-check';
import {
  getStartupItemsCached,
  getExtensionsCached,
  getSystemDiskInfoCached,
  getCleanupTargetsCached,
  safeCleanTargets,
  getDashboardStatsCached,
  getExtensionSizesCached,
  invalidateExtensionsCache,
  invalidateStartupCache,
  invalidateCleanupTargetsCache,
  invalidateDiskInfoCache,
} from './data-service';
import type { ScanSession } from '../app/Workers/scan-jobs';
import type { DiskEntry } from '@system-cleaner/core';
import { diskChanges } from '../app/Support/Cleanup/disk-changes';
import { diskSuggestions } from '../app/Support/Cleanup/disk-suggestions';
import { DAY_MS, overlapsProtectedPath, removeAIWorktree, WORKTREE_BATCH } from '../app/Support/Cleanup/disk-worktrees';
import { activityReport, recordScreenVisit } from '../app/Support/Activity/history';
import { measurementStream } from '../app/Support/measurement-stream';
import { lastScanResult, runDiskScan, runDuplicateScan, runLargeFileScan, runSimilarScan, scanJobs, scanProgress } from '../app/Workers/scan-pool';
import { findAppBundle, findAppBundleForCask, getSystemInfoSync, ICON_SIZES, listApplicationEntries, readAppVersion, renderAppIcon } from '@system-cleaner/core';
import * as nodeOs from 'node:os';
import {
  cleanDirectory,
  cleanDsStoreFiles,
  cleanIncompleteDownloads,
  cleanPrivacyItems,
  dedupeNestedPaths,
  isGeckoBrowser,
  emptyTrash,
  findDsStoreFiles,
  findIncompleteDownloads,
  findOrphanedAppData,
  deleteLocalSnapshots,
  listLocalSnapshots,
  listAppPermissions,
  resetPermission,
  settingsAnchorFor,
  extensionsPage,
  isWebStoreId,
  MAINTENANCE_TASKS,
  previewKeptCookies,
  removeExtensions,
  runMaintenanceTask,
  runningBrowsers,
  scanPrivacyItemsAsync,
} from '@system-cleaner/clean';
import {
  killProcess,
  discoverWindowsPrograms,
  launchWindowsUninstaller,
  toggleStartupItem,
  removeStartupItem,
  removeStartupItems,
  // Deliberately not the cached list: the cache is keyed on nothing but time,
  // and this is the guard deciding what may be deleted. It has to look now.
  discoverStartupItems,
} from '@system-cleaner/uninstall';
import { categoryPresentation, findProjectArtifacts, moveToTrash, renderImageThumbnail, shredPaths, THUMBNAIL_SIZES } from '@system-cleaner/disk';
import { getProcessOverview, getTopProcesses, sampleCpuUsage, summarizeProcesses } from '@system-cleaner/monitor';
import { recordSystemActivity } from '../app/Support/System/activity-chart';
import { isLocalAgent } from '../app/Support/Runtime/local-agent';
import { invalidateVpnCache, readVpnStatus } from '../app/Support/Vpn/status';
import {
  connect as vpnConnect,
  disconnect as vpnDisconnect,
  DNS_LABELS,
  generateIdentity as generateVpnIdentity,
  hasPendingVpnRestore,
  readManagedConnection,
  readManagedIdentity,
  readTunnelLog,
  runVpnOperation,
  vpnOperation,
} from '../app/Support/Vpn/control';
import { installVpnCore, VPN_CORE_RELEASE } from '../app/Support/Vpn/install';
import {
  findCompanionApp,
  openCompanionApp,
  readProtectionEnginesStatus,
  runHostSecurityAudit,
  runMalwareScan,
  runWafCheck,
} from '../app/Support/Protection/engines';
import {
  bulkDelete,
  cleanupHistory,
  listProtectedPaths,
  protectPath,
  protectedPathSet,
  unprotectPath,
  MAX_BULK_PATHS,
} from '../app/Support/Cleanup/bulk-delete';
import {
  appSizes,
  listInstalledApps,
  scanApp,
  uninstall,
} from '../app/Support/Cleanup/uninstall';
import {
  readSchedule,
  runScheduledClean,
  saveSchedule,
} from '../app/Support/Cleanup/schedule';
import {
  checkForUpdate,
  downloadUpdate,
  installUpdate,
  updateStatus,
} from '../app/Support/Update/self-update';
import { bugReportsEnabled, cleanupStats, historyEnabled, recordRemoval, setBugReportsEnabled, setHistoryEnabled } from '../app/Support/Cleanup/history';
import { bugHQStatus, captureBugHQError, startBugHQSession, submitBugHQReport } from '../app/Support/BugHQ/client';
import { deleteKeptCookie, ensureKeptCookie, listKeptCookieRows } from '../app/Support/Database/store';

/**
 * Safely parse a JSON request body. Returns the parsed object or `null`
 * if the body is malformed; callers turn `null` into a 400. Without this,
 * malformed-JSON requests silently fell through to handler defaults.
 */
async function readJsonBody<T>(req: Request): Promise<T | null> {
  try { return await req.json() as T }
  catch { return null }
}

const badJson = () => Response.json({ success: false, error: 'Invalid JSON body' }, { status: 400 });
const badRequest = (msg: string, status = 400) =>
  Response.json({ success: false, error: msg }, { status });

/** Desktop actions that change the host are sent as JSON from the loopback UI. */
function isLoopbackJsonRequest(req: Request): boolean {
  const url = new URL(req.url);
  const origin = req.headers.get('origin');
  const contentType = req.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  return ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) &&
    (!origin || origin === url.origin) && contentType === 'application/json';
}

/**
 * A scan of the home folder, asked before the App Store edition has it. The
 * agent would walk its own container and answer 0 B, which reads as a clean
 * Mac; answering "needs access" lets the Overview say so instead. A 200, so
 * the page's fetch helpers read the body rather than treating it as an outage.
 */
function awaitHomeGrant(): Response | null {
  if (HOME_GRANTED) return null;
  return Response.json({
    success: false,
    needsHome: true,
    error: 'Choose your home folder first. Until then SystemCleaner can only see its own App Store container.',
  });
}

/**
 * Refuse an action the App Sandbox rules out, with the sentence the screen
 * shows. The screens already hide these in the App Store edition; this is the
 * same answer for anything that calls the API directly, rather than a command
 * that fails halfway with an error from inside the sandbox.
 */
function refuseInSandbox(feature: string): Response | null {
  const reason = sandboxLimit(feature);
  return reason ? Response.json({ success: false, unavailable: true, error: reason }, { status: 403 }) : null;
}

/**
 * Verify that a path is absolute and resolves under one of the allowed
 * roots. We don't reuse `isPathSafe` here because that helper rejects
 * symlinks and sensitive segments — fine for delete operations, wrong
 * for things like "open this in Finder".
 */
const MAC_OPEN = '/usr/bin/open';
const REVEAL_ALLOWED_ROOTS = isWindows
  ? [
      HOME,
      process.env.ProgramFiles || 'C:\\Program Files',
      process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
      process.env.PROGRAMDATA || 'C:\\ProgramData',
      process.env.TEMP || path.join(HOME, 'AppData', 'Local', 'Temp'),
    ]
  : [HOME, '/Applications', '/Volumes', '/Library', '/System/Library', '/Users/Shared', '/private/var', '/private/tmp', '/tmp', '/opt'];

function pathInAllowedRoots(p: string, roots: string[]): boolean {
  if (!path.isAbsolute(p) || p.includes('\0')) return false;
  const resolved = path.resolve(p);
  return roots.some((root) => {
    const resolvedRoot = path.resolve(root);
    return resolvedRoot === HOME ? isWithinHome(resolved) : isWithin(resolved, resolvedRoot);
  });
}

function isAllowedScanRoot(resolved: string, allowRootSlash = false): boolean {
  if (isWithinHome(resolved)) return true;
  if (!isWindows && resolved.startsWith('/Volumes/')) return true;
  if (allowRootSlash && !isWindows && resolved === '/') return true;
  return false;
}

/**
 * Single-flight gate for /disk-scan. Without it, every request spawned a
 * new Worker; an attacker (or a panicky frontend) could exhaust I/O by
 * firing parallel scans. One in-flight scan at a time is enough.
 */
let diskScanInFlight = false;

const systemAppsListCache = new TtlCache<{ name: string, sizeBytes: number | null }[]>(15 * 60_000);
const systemAppsSizesCache = new TtlCache<{ name: string, sizeBytes: number }[]>(15 * 60_000);
const dashboardStatsCache = new TtlCache<Record<string, unknown>>(30_000);
const dirSizesCache = new TtlCache<Record<string, number>>(5 * 60_000);

/**
 * Bumped by every invalidation, so a walk can tell whether what it measured
 * still describes the disk.
 *
 * Clearing the map is not enough by itself. `/dir-sizes` reads the cache,
 * spends tens of seconds walking ~76 directories, then writes what it found.
 * A delete landing inside that window clears an entry the walk is not holding
 * and cannot reach the numbers already in flight, so the walk stores its
 * pre-delete measurement afterwards under a fresh five-minute TTL - restoring
 * the stale total the clear existed to prevent. Comparing the generation
 * before storing drops exactly those results.
 */
let sizeCacheGeneration = 0;

/**
 * Forget every measured size, because something on disk just stopped existing.
 *
 * `/dir-sizes` keys on the sorted path list, and the cleanup screen sends the
 * same ~76 paths every time, so one entry answers every rescan for five
 * minutes. Deleting a directory and immediately asking again therefore
 * returned the size measured *before* the delete: the row kept its old number,
 * the total never moved, and the screen looked like the button had done
 * nothing. It had — `~/.bun/install/cache` and `~/.cache/codex-runtimes` were
 * both empty on disk while the UI still showed 245 MB and 1.7 GB.
 *
 * Clearing wholesale rather than evicting one path is deliberate: the key is a
 * whole path list, so there is no entry that corresponds to the one directory
 * that changed. The next scan re-walks, which is the point.
 */
/**
 * Refuse a delete that would destroy files git is tracking.
 *
 * The scanner marks such directories `blocked` and the screen will not offer
 * them, but the screen is not the only caller: `buddy purge --all` selects
 * every artifact and deletes it with no prompt at all, and `/clean-dir`,
 * `/delete-path` and `/shred-paths` each take a path straight from the client.
 * A gate that lives only in the UI is a gate on the one path that already has
 * a confirmation dialog.
 *
 * Only `tracked` refuses. `unversioned` is allowed through deliberately -
 * outside a repository there is nothing to appeal to, and refusing everything
 * there would block `~/Library/Caches`, which is the app's main job.
 */
async function refuseIfTracked(target: string): Promise<Response | null> {
  const disposition = await classifyByGit([target]) ;
  const verdict = disposition.get(target) ?? 'unknown';
  if (!refusesDeletion(verdict)) return null;
  return badRequest(
    verdict === 'tracked'
      ? 'Git tracks files here, so this is not build output. Deleting it would destroy committed work.'
      : 'This is inside a git repository and git could not be asked whether these files are tracked, so it is not safe to delete.',
    409,
  );
}

function invalidateSizeCaches(): void {
  dirSizesCache.clear();
  sizeCacheGeneration++;
  diskChanges.mark();
  // Every total derived from what is on disk goes with it: the overview's
  // junk figure, Maintenance's junk scan, developer artifacts, leftovers,
  // installed app sizes, and the dashboard's free space and startup count.
  safeToCleanCache.clear();
  junkScanCache.clear();
  dashboardStatsCache.clear();
  projectArtifactsCache.clear();
  orphanCache.clear();
  systemAppsListCache.clear();
  systemAppsSizesCache.clear();
  // Free space is a measurement of the same thing these caches describe, and
  // every caller here has just deleted something. Leaving it cached is how
  // Quick Clean reported "freed 20 GB" over a Disk Free card still showing
  // the figure from before the clean.
  invalidateCleanupTargetsCache();
  invalidateDiskInfoCache();
  invalidateSystemStatusDiskCache();
}
// A full orphan sweep reads every bundle id under ~/Library and sizes what it
// finds, which is seconds of work for an answer that changes when an app is
// uninstalled and not otherwise.
const orphanCache = new TtlCache<{ items: unknown[], totalBytes: number }>(5 * 60_000);
// Walking every project root and sizing what it finds is ~8s of disk work for
// an answer that only moves when a build runs. Long TTL, with an explicit
// refresh for the person who just deleted something and wants to see it gone.
const projectArtifactsCache = new TtlCache<{ artifacts: unknown[], totalBytes: number, safeBytes: number }>(10 * 60_000);

/**
 * The safe sweep's total. Three screens ask for it (the overview, Cleanup and
 * Storage's quick wins) and measuring it walks every cache directory for
 * several seconds, so it is kept briefly and dropped the moment anything is
 * cleaned.
 */
const safeToCleanCache = new TtlCache<{ bytes: number, count: number }>(2 * 60_000);

/** Maintenance's junk scan: .DS_Store files and abandoned downloads. */
const junkScanCache = new TtlCache<Record<string, unknown>>(2 * 60_000);

/** App TCC permissions, browser privacy scan, and APFS local snapshots. */
const permissionsCache = new TtlCache<Record<string, unknown>>(60_000);
const privacyScanCache = new TtlCache<Record<string, unknown>>(45_000);
const snapshotsCache = new TtlCache<Record<string, unknown>>(60_000);

/**
 * One run of an expensive scan, however many callers ask during it.
 *
 * The app now warms slow screens before you open them, so the warm-up and the
 * screen itself can ask for the same twelve-second walk a moment apart. The
 * second caller waits on the first walk instead of starting another one.
 */
const inflight = new Map<string, Promise<unknown>>();
function coalesce<T>(key: string, work: () => Promise<T>): Promise<T> {
  const running = inflight.get(key) as Promise<T> | undefined;
  if (running) return running;
  const promise = work().finally(() => inflight.delete(key));
  inflight.set(key, promise);
  return promise;
}

/**
 * The account picture and name.
 *
 * An hour, because this changes when the user changes it in System Settings
 * and not otherwise, and the two `dscl` calls behind it are the slowest thing
 * on a bar that renders on every screen.
 */
const userProfileCache = new TtlCache<{
  shortName: string;
  fullName: string;
  hostName: string;
  picture: string | null;
}>(60 * 60_000);

/** An account picture is a thumbnail. Anything past this is not one, and is not worth inlining into a data URI. */
const MAX_AVATAR_BYTES = 4 * 1024 * 1024;

/** Longest edge of the avatar we serve. The chip draws it at 24px; this covers 3x and nothing beyond. */
const AVATAR_PX = 128;

/**
 * API routes for SystemCleaner.
 *
 * This file is auto-discovered by bun-router from routes/api.ts.
 * The filename 'api' becomes the route prefix: /api/*
 *
 * So router.post('/disk-scan', ...) becomes POST /api/disk-scan
 */
export default async function (router: Router) {
  // Every route below acts on the machine this process runs on. On the public
  // systemcleaner.app deployment that machine is a shared web server, so the
  // control plane is simply not registered there — an unregistered route 404s,
  // which is a stronger guarantee than a handler that remembers to check.
  if (!isLocalAgent())
    return;

  // ── System info (lightweight, for shell sidebar) ─────────────

  await router.get('/system-info', async () => {
    const { getSystemInfoSync } = await import('@system-cleaner/core');
    const info = getSystemInfoSync();
    return Response.json({
      username: info.username,
      macosVersion: info.macosVersion,
    });
  });

  /**
   * The real icon of an installed app, as a PNG.
   *
   * A GET with query parameters rather than the POST every other endpoint
   * uses, because the browser fetches this through `<img src>`.
   *
   * `?cask=` looks the bundle up by Homebrew cask token; `?name=` by display
   * name. A 404 is the expected answer for a package with no `.app` at all —
   * a CLI formula, say — and the UI falls back to a glyph.
   */
  await router.get('/app-icon', async (req: Request) => {
    const url = new URL(req.url);
    const name = url.searchParams.get('name');
    const cask = url.searchParams.get('cask');
    const requested = Number.parseInt(url.searchParams.get('size') || '64', 10);

    if (!name && !cask) return badRequest('name or cask is required');

    // Only the sizes the UI asks for: an unbounded size would let a page ask
    // for a 20000px render and spend the machine's CPU doing it.
    const size = (ICON_SIZES as readonly number[]).includes(requested)
      ? requested as typeof ICON_SIZES[number]
      : 64;

    // The lookup is by display name, and `findAppBundle` only ever returns a
    // path it enumerated from /Applications itself — a caller cannot steer it
    // at an arbitrary file.
    const appPath = cask ? findAppBundleForCask(cask) : findAppBundle(name!);
    if (!appPath) return new Response('No such app', { status: 404 });

    const png = await renderAppIcon(appPath, size);
    if (!png) return new Response('No icon in bundle', { status: 404 });

    return new Response(Bun.file(png), {
      headers: {
        'Content-Type': 'image/png',
        // The cache key already includes the bundle's mtime, so a long-lived
        // client cache cannot serve a stale icon after an app updates.
        'Cache-Control': 'public, max-age=86400',
      },
    });
  });

  await router.post('/disk-scan', async (req: Request) => {
    if (diskScanInFlight) {
      return Response.json(
        { success: false, error: 'A disk scan is already in progress' },
        { status: 409 },
      );
    }

    const body = await readJsonBody<{ path?: string, maxDepth?: number, backgroundRefresh?: boolean }>(req);
    if (body === null) return badJson();

    // A relative path resolves against HOME, not the process CWD — which for
    // the packaged app is `/`, so `Code` became `/Code`, failed the check, and
    // silently fell back to scanning the whole home directory. Same rule as
    // `/large-files`, which the UI already relies on.
    let scanRoot = HOME;
    let maxDepth = 6;
    if (body.path && typeof body.path === 'string') {
      const resolved = path.isAbsolute(body.path)
        ? path.resolve(body.path)
        : path.resolve(HOME, body.path);
      if (isAllowedScanRoot(resolved, true)) {
        scanRoot = resolved;
      }
      else {
        return badRequest('Scan root must be your home directory or an external volume', 403);
      }
    }
    if (typeof body.maxDepth === 'number' && body.maxDepth >= 2 && body.maxDepth <= 10) {
      maxDepth = body.maxDepth;
    }

    // Long, because the honest answer takes this long. Measuring a 294 GB home
    // directory — every inode of it — ran 46s here with sixteen `du` processes
    // in parallel, and a slower disk or a colder cache is well past that. The
    // old 45s budget did not make the scan faster; it made it stop early and
    // report a third of the disk as the whole of it.
    //
    // The gap between the two is deliberate and wide: the scanner returns
    // whatever it has measured when its own budget runs out, and killing it at
    // the hard timeout throws that away. The hard timeout is the backstop for a
    // scan wedged in a blocking syscall, not the normal path.
    const HARD_TIMEOUT_MS = 240_000;
    const WORKER_TIMEOUT_MS = 180_000;

    diskScanInFlight = true;
    try {
      const result = await runDiskScan(
        { home: scanRoot, maxDepth, timeoutMs: WORKER_TIMEOUT_MS },
        HARD_TIMEOUT_MS,
        { path: body.path || '', maxDepth, diskRevision: diskChanges.revision, backgroundRefresh: body.backgroundRefresh === true },
      );
      if (result && result.success === false && typeof result.error === 'string' && result.error && !/cancelled/i.test(result.error)) {
        void captureBugHQError({
          type: 'DiskScanError',
          message: result.error,
          source: 'agent',
          route: '/api/disk-scan',
        }).catch(() => {});
      }
      return Response.json(result);
    }
    catch (err: any) {
      const msg = err?.message || 'Scan failed';
      void captureBugHQError({
        type: err instanceof Error ? err.name : 'DiskScanError',
        message: msg,
        stack: err instanceof Error ? err.stack : undefined,
        source: 'agent',
        route: '/api/disk-scan',
      }).catch(() => {});
      return Response.json({ success: false, error: msg });
    }
    finally {
      diskScanInFlight = false;
    }
  });

  /**
   * How far the running scan has got.
   *
   * The Disk Usage and Large Files screens poll this while they wait. A
   * full-home walk runs for tens of seconds, and a spinner that never moves is
   * indistinguishable from a hang — which is exactly how the disk scan read
   * before this existed.
   */
  /**
   * The most recent finished scan, for a screen that was not watching when it
   * landed. Navigating away tears down the page and the request with it, so
   * without this a scan that completed while the user was elsewhere was simply
   * lost and the screen sat on a spinner forever.
   */
  async function presentScanResult(result: { success: boolean, files?: import('@system-cleaner/disk').LargeFile[] }) {
    if (!result.files) return result;
    const protectedPaths = await protectedPathSet();
    return { ...result, files: result.files.map(file => ({ ...file, ...categoryPresentation(file.category), protected: protectedPaths.has(file.path) })) };
  }

  await router.post('/last-scan', async (req: Request) => {
    const body = await readJsonBody<{ kind?: string }>(req);
    const kind = body?.kind === 'large-files' || body?.kind === 'duplicates' || body?.kind === 'similar'
      ? body.kind
      : 'tree';
    const held = lastScanResult(kind);

    if (!held) return Response.json({ success: true, result: null });

    return Response.json({
      success: true,
      kind,
      ageMs: Date.now() - held.at,
      result: await presentScanResult(held.result),
    });
  });

  async function presentScanSession(session: ScanSession) {
    return { ...session,
      result: session.result ? await presentScanResult(session.result) : undefined,
      progress: { ...session.progress, snapshot: session.progress.snapshot ? await presentScanResult(session.progress.snapshot) : undefined },
    };
  }

  await router.post('/scan-state', async (req: Request) => {
    const body = await readJsonBody<{ knownResults?: unknown }>(req);
    const knownResults: Record<string, string> | undefined
      = body?.knownResults && typeof body.knownResults === 'object' && !Array.isArray(body.knownResults)
        ? Object.fromEntries(
            Object.entries(body.knownResults as Record<string, unknown>)
              .filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].length > 0),
          )
        : undefined;
    const scans = await Promise.all(scanJobs.sessions(knownResults).map(presentScanSession));
    return Response.json({ success: true, scans }, { headers: { 'Cache-Control': 'private, no-store' } });
  });

  await router.post('/cancel-scan', async (req: Request) => {
    const body = await readJsonBody<{ id?: unknown }>(req);
    if (!body || typeof body.id !== 'string' || !body.id) return badRequest('A scan ID is required');
    const scan = await scanJobs.cancel(body.id);
    if (!scan) return badRequest('This scan has been replaced. Refresh its status before cancelling.', 409);
    return Response.json({ success: true, scan: await presentScanSession(scan) }, { headers: { 'Cache-Control': 'private, no-store' } });
  });

  await router.post('/scan-progress', async () => {
    const progress = scanProgress();
    if (!progress) return Response.json({ success: true, scanning: false }, { headers: { 'Cache-Control': 'private, no-store' } });

    return Response.json({
      success: true,
      scanning: true,
      scanned: progress.scanned,
      path: progress.path,
      measuredBytes: progress.measuredBytes,
      snapshot: progress.snapshot ? await presentScanResult(progress.snapshot) : undefined,
      kind: progress.kind,
      elapsedMs: Date.now() - progress.startedAt,
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  });

  await router.post('/disk-changes', async (req: Request) => {
    const body = await readJsonBody<{ since?: number }>(req);
    if (!body) return badJson();
    const since = Number.isSafeInteger(body.since) && body.since! >= 0 ? body.since! : 0;
    return Response.json({ success: true, ...diskChanges.read(since) }, { headers: { 'Cache-Control': 'private, no-store' } });
  });

  await router.post('/disk-suggestions', async () => {
    const tree = lastScanResult('tree')?.result.tree as DiskEntry | undefined;
    return Response.json({ success: true, suggestions: diskSuggestions(tree, await protectedPathSet()) },
      { headers: { 'Cache-Control': 'private, no-store' } });
  });

  await router.post('/disk-remove-worktrees', async (req: Request) => {
    const body = await readJsonBody<{ paths?: unknown, days?: number }>(req);
    if (!body) return badJson();
    const targets = sanitizeStringArray(body.paths, WORKTREE_BATCH);
    const days = body.days ?? 0;
    if (!targets || !Number.isSafeInteger(days) || days < 0 || days > 3650)
      return badRequest('Provide worktree paths and an age between 0 and 3650 days');
    const cutoff = Date.now() - days * DAY_MS;
    const protectedPaths = await protectedPathSet();
    const outcomes = await Promise.all([...new Set(targets)].map(async (target) => {
      const result = await removeAIWorktree(target, cutoff, protectedPaths);
      if (result.removed) diskChanges.mark(target);
      return { path: target, ...result };
    }));
    const removed = outcomes.filter(item => item.removed);
    const failedCount = outcomes.filter(item => item.failed).length;
    if (removed.length) scanJobs.pruneDeletedPaths(removed.map(item => item.path));
    if (removed.length || failedCount) invalidateSizeCaches();
    const removedBytes = removed.reduce((total, item) => total + (item.removedBytes ?? 0), 0);
    const historyError = removed.length ? await recordRemoval({
      source: 'ai-worktrees',
      mode: 'permanent',
      itemCount: removed.length,
      failedCount,
      freedBytes: removedBytes,
    }) : undefined;
    return Response.json({ success: true, outcomes, removedBytes, historyError });
  });

  await router.post('/delete-path', async (req: Request) => {
    const body = await readJsonBody<{ path: string, mode?: unknown }>(req);
    if (body === null) return badJson();
    const { path: target } = body;
    if (typeof target !== 'string' || !target) return badRequest('No path provided');
    const mode = body.mode === 'trash' ? 'trash' : 'permanent';

    const check = isPathSafe(target);
    if (!check.safe) return badRequest(check.reason || 'Unsafe path', 403);

    const resolved = path.resolve(target);
    if (overlapsProtectedPath(resolved, await protectedPathSet())) return badRequest('This path contains or belongs to a protected item', 403);
    let size = 0;
    try {
      const st = await fs.promises.lstat(resolved);
      size = st.isDirectory() ? await getDirSize(resolved, 5_000) : st.size;
    }
    catch {
      return badRequest('Path does not exist', 404);
    }
    const trackedHere = await refuseIfTracked(resolved);
    if (trackedHere) return trackedHere;

    // Invalidate on both paths. A recursive delete is not atomic: one
    // undeletable entry throws after the other nine are already gone, so the
    // error path can have freed gigabytes. Leaving the size cached there keeps
    // the directory at its old figure for five minutes.
    if (mode === 'trash') {
      const outcome = await moveToTrash(resolved);
      if (!outcome.success) {
        invalidateSizeCaches();
        return badRequest(outcome.error || 'Could not move to Trash', 500);
      }
    }
    else {
      try {
        await fs.promises.rm(resolved, { recursive: true, force: true });
      }
      catch (err: any) {
        invalidateSizeCaches();
        return badRequest(err.message || 'Delete failed', 500);
      }
    }
    diskChanges.mark(resolved);
    scanJobs.pruneDeletedPaths([resolved]);
    invalidateSizeCaches();
    const historyError = await recordRemoval({
      source: 'disk',
      mode,
      itemCount: 1,
      failedCount: 0,
      freedBytes: size,
    });
    return Response.json({ success: true, mode, freedBytes: size, historyError });
  });

  await router.post('/reveal-in-finder', async (req: Request) => {
    const body = await readJsonBody<{ path: string }>(req);
    if (body === null) return badJson();
    const { path: target } = body;
    if (typeof target !== 'string' || !target) return badRequest('No path');

    // Require absolute paths without NUL bytes so relative input like "../../etc"
    // cannot be resolved against the server's CWD into something out of scope.
    if (!path.isAbsolute(target) || target.includes('\0')) return badRequest('Path must be absolute', 400);

    if (!pathInAllowedRoots(target, REVEAL_ALLOWED_ROOTS)) {
      return badRequest('Outside allowed scope', 403);
    }

    const resolved = path.resolve(target);
    // Use lstat so broken symlinks can still be revealed in Finder.
    const stat = safeLstat(resolved);
    if (!stat) return badRequest('This item no longer exists. Rescan to refresh the list.', 404);
    try {
      const command = process.platform === 'win32'
        ? ['explorer.exe', `/select,${resolved}`]
        : process.platform === 'darwin'
          ? [MAC_OPEN, '-R', resolved]
          : ['xdg-open', stat.isDirectory() ? resolved : path.dirname(resolved)];
      const result = await execFile(command, { timeout: 10_000 });
      if (!result.ok) return badRequest(result.stderr || 'Could not reveal this item in Finder', 500);
      return Response.json({ success: true });
    }
    catch (error) {
      return badRequest(error instanceof Error ? error.message : 'Could not open Finder', 500);
    }
  });

  await router.post('/clean-dir', async (req: Request) => {
    const body = await readJsonBody<{ path: string }>(req);
    if (body === null) return badJson();
    const { path: target } = body;
    if (typeof target !== 'string' || !target) return badRequest('No path provided');

    // Route-level gate: only allow cleaning paths under HOME from the web
    // UI. The CLI can target /Library and /private/var/* via cleanDirectory
    // directly; the HTTP surface stays narrower.
    if (!pathInAllowedRoots(target, [HOME])) {
      return badRequest('Path must be under your home directory', 403);
    }

    const resolvedTarget = path.resolve(target);
    if (overlapsProtectedPath(resolvedTarget, await protectedPathSet())) {
      return badRequest('This path contains or belongs to a protected item', 403);
    }

    const tracked = await refuseIfTracked(resolvedTarget);
    if (tracked) return tracked;

    const result = await cleanDirectory(target);
    invalidateSizeCaches();
    const historyError = result.freedBytes > 0 ? await recordRemoval({
      source: 'quick-clean',
      mode: 'permanent',
      itemCount: 1,
      failedCount: result.errors.length,
      freedBytes: result.freedBytes,
    }) : undefined;
    return Response.json({
      historyError,
      success: result.errors.length === 0,
      freedBytes: result.freedBytes,
      // False when the directory could not be sized in time. The clean still
      // happened, so the UI says "Cleaned" rather than "0 B freed", which reads
      // as a failure.
      measured: result.measured,
      // What the filesystem actually gave back, and whether something is
      // still holding the deleted files open. A log a running service writes
      // to keeps its blocks until that service restarts, so the delete
      // succeeds and the disk does not move - which is indistinguishable from
      // the app lying unless it says so.
      reclaimedBytes: result.reclaimedBytes,
      heldOpen: result.heldOpen,
      protectedSkipped: result.protectedSkipped || undefined,
      permissionDenied: result.permissionDenied || undefined,
      errors: result.errors.length ? result.errors : undefined,
    });
  });

  await router.post('/kill-process', async (req: Request) => {
    const limited = refuseInSandbox('processControl');
    if (limited) return limited;
    const body = await readJsonBody<{ pid: unknown, name?: unknown }>(req);
    if (body === null) return badJson();
    const pid = sanitizePid(body.pid);
    if (pid === null) return badRequest('Invalid PID');

    const result = await killProcess(pid, typeof body.name === 'string' ? body.name : undefined);
    // A refused kill (someone else's process, a protected daemon) is a 403,
    // not a 200 carrying `success: false`. Every other guarded endpoint here
    // answers with a status code, and the client's error handling keys off it.
    return Response.json({ ...result, pid }, { status: result.success ? 200 : 403 });
  });

  await router.post('/toggle-startup', async (req: Request) => {
    const limited = refuseInSandbox('startupItems');
    if (limited) return limited;
    const body = await readJsonBody<{ filepath: string, action: 'enable' | 'disable' }>(req);
    if (body === null) return badJson();
    const { filepath, action } = body;
    if (typeof filepath !== 'string' || !filepath) return badRequest('No filepath provided');
    if (action !== 'enable' && action !== 'disable') return badRequest('Invalid action');

    // The package validates again, but enforce the prefix here so an
    // attacker can't reach the (now AppleScript-escaped) launchctl path
    // with a shell-poisoned filepath that snuck past the JSON parser.
    if (!pathInAllowedRoots(filepath, [
      path.join(HOME, 'Library/LaunchAgents'),
      '/Library/LaunchAgents',
      '/Library/LaunchDaemons',
    ])) {
      return badRequest('filepath must point to a launch agent/daemon plist', 403);
    }

    const result = await toggleStartupItem(filepath, action);
    invalidateStartupCache();
    dashboardStatsCache.clear();
    return Response.json({ ...result, action });
  });

  await router.post('/remove-startup', async (req: Request) => {
    const limited = refuseInSandbox('startupItems');
    if (limited) return limited;
    const body = await readJsonBody<{ filepath: string }>(req);
    if (body === null) return badJson();
    const { filepath } = body;
    if (typeof filepath !== 'string' || !filepath) return badRequest('No filepath provided');

    if (!pathInAllowedRoots(filepath, [
      path.join(HOME, 'Library/LaunchAgents'),
      '/Library/LaunchAgents',
      '/Library/LaunchDaemons',
    ])) {
      return badRequest('filepath must point to a launch agent/daemon plist', 403);
    }

    const result = await removeStartupItem(filepath);
    invalidateStartupCache();
    dashboardStatsCache.clear();
    return Response.json(result);
  });

  /**
   * Remove the startup entries whose program is gone.
   *
   * Scoped to dead entries on the server rather than trusting the list the
   * client sends, the same way `/clean-orphans` intersects with a fresh scan.
   * The client's selection is honoured but cannot widen: an entry that is
   * running fine is dropped from the batch even if it is named, so the one
   * bulk delete on this screen cannot be talked into unloading a live daemon.
   */
  await router.post('/remove-dead-startup', async (req: Request) => {
    const limited = refuseInSandbox('startupItems');
    if (limited) return limited;
    const body = await readJsonBody<{ filepaths: unknown }>(req);
    if (body === null) return badJson();

    const requested = sanitizeStringArray(body.filepaths, MAX_BULK_PATHS);
    if (requested === null) return badRequest('filepaths must be a non-empty string array');

    const dead = new Set(
      (await discoverStartupItems())
        .filter(item => item.targetMissing)
        .map(item => path.resolve(item.filepath)),
    );
    const targets = requested.map(p => path.resolve(p)).filter(p => dead.has(p));
    if (targets.length === 0) return badRequest('None of those startup items point at a missing program', 403);

    const outcome = await removeStartupItems(targets);
    invalidateStartupCache();
    dashboardStatsCache.clear();

    return Response.json({ success: outcome.failed.length === 0, ...outcome });
  });

  /**
   * What this build can actually do on the machine it is running on.
   *
   * Screens ask once and render a reason instead of an empty table. Without
   * it a platform with no implementation reports "0 B recoverable", which a
   * user reads as "already clean" rather than "cannot see" - the worst
   * available answer from a tool whose entire claim is what it can reclaim.
   *
   * See stacksjs/system-cleaner#23.
   */
  await router.post('/platform', async () => {
    return Response.json({
      success: true,
      platform: PLATFORM,
      nativeTray: PLATFORM === 'macos' && !SANDBOXED && process.env.SYSTEM_CLEANER_DESKTOP_SESSION === '1',
      capabilities,
      // The App Store edition: which build this is, whether the person has
      // granted their home folder yet, and why each missing feature is
      // missing. `limits` is empty outside the sandbox.
      edition: EDITION,
      sandbox: {
        sandboxed: SANDBOXED,
        homeGranted: HOME_GRANTED,
        home: realHomeFolder(),
        limits: SANDBOXED ? SANDBOX_LIMITS : {},
      },
    });
  });

  await router.post('/dir-sizes', async (req: Request) => {
    const body = await readJsonBody<{ paths: unknown, stream?: boolean }>(req);
    if (body === null) return badJson();
    const paths = sanitizeStringArray(body.paths, 1024);
    if (paths === null) return badRequest('paths must be a non-empty string array (≤1024)');

    const measure = async (publish?: (sizes: Record<string, number>) => void, signal?: AbortSignal) => {
      const cacheKey = paths.slice().sort().join('\0');
      const cached = dirSizesCache.get(cacheKey);
      if (cached) return { success: true, sizes: cached, cached: true };

      const generation = sizeCacheGeneration;
      const results: Record<string, number> = {};
      // Folders too slow to size. Their number here is a floor, usually zero,
      // and they are the ones most worth knowing about.
      const unmeasured: string[] = [];
      // Bound parallelism so we don't fire 1024 simultaneous `du` walks.
      const CONCURRENCY = 8;
      for (let i = 0; i < paths.length; i += CONCURRENCY) {
        if (signal?.aborted) break;
        const slice = paths.slice(i, i + CONCURRENCY);
        await Promise.all(
          slice.map(async (p) => {
            if (signal?.aborted) return;
            const resolved = path.resolve(p);
            if (!isWithinHome(resolved)) return;
            try {
              const size = await measureDirSize(resolved);
              results[p] = size.bytes;
              if (size.reason === 'timeout') unmeasured.push(p);
            }
            catch {
              results[p] = 0;
            }
            publish?.({ [p]: results[p] });
          }),
        );
      }
      const current = !signal?.aborted && sizeCacheGeneration === generation;
      if (current && unmeasured.length === 0) dirSizesCache.set(cacheKey, results);
      return { success: true, sizes: results, unmeasured, cached: false, stale: !current };
    };
    if (body.stream === true) return measurementStream((publish, signal) => measure(publish, signal));
    return Response.json(await measure());
  });

  await router.post('/empty-trash', async () => {
    const limited = refuseInSandbox('trash');
    if (limited) return limited;
    const result = await emptyTrash();
    invalidateSizeCaches();
    const historyError = result.freedBytes > 0 ? await recordRemoval({
      source: 'trash',
      mode: 'permanent',
      itemCount: 1,
      failedCount: result.errors.length,
      freedBytes: result.freedBytes,
    }) : undefined;
    return Response.json({
      historyError,
      success: result.success,
      freedBytes: result.freedBytes,
      heldOpen: result.heldOpen,
      errors: result.errors,
      skipped: result.skipped,
    });
  });

  // ── Large files: find, protect, bulk-delete ──────────────────

  /**
   * Single-flight gate, same reasoning as `/disk-scan`: one full-home walk at
   * a time is plenty, and the two share a worker anyway.
   */
  let largeFileScanInFlight = false;

  await router.post('/large-files', async (req: Request) => {
    if (largeFileScanInFlight) {
      return Response.json(
        { success: false, error: 'A scan is already in progress' },
        { status: 409 },
      );
    }

    const body = await readJsonBody<{
      path?: unknown
      minSizeMB?: unknown
      limit?: unknown
      categories?: unknown
      includeDependencies?: unknown
    }>(req);
    if (body === null) return badJson();

    // A relative path is resolved against HOME rather than the server's CWD,
    // so the UI can send 'Downloads' without knowing where home is.
    let root = HOME;
    if (typeof body.path === 'string' && body.path) {
      const resolved = path.isAbsolute(body.path)
        ? path.resolve(body.path)
        : path.resolve(HOME, body.path);
      if (isAllowedScanRoot(resolved)) {
        root = resolved;
      }
      else {
        return badRequest('Scan root must be your home directory or an external volume', 403);
      }
    }

    // Floor of 1 MB: below that the walk returns tens of thousands of rows the
    // UI cannot usefully render and the user cannot usefully review.
    const minSizeMB = typeof body.minSizeMB === 'number' && body.minSizeMB >= 1 && body.minSizeMB <= 1_000_000
      ? body.minSizeMB
      : 100;
    const limit = typeof body.limit === 'number' && body.limit >= 10 && body.limit <= 1000
      ? Math.floor(body.limit)
      : 200;
    const categories = sanitizeStringArray(body.categories, 32) ?? undefined;
    const includeDependencies = body.includeDependencies === true;

    // The worker gets 45s to walk and return whatever it found; the pool waits
    // 60s before terminating it outright. The gap matters: a `readdirSync` on a
    // dataless cloud placeholder blocks in the kernel, where the scan's own
    // deadline cannot reach it, and terminating the worker is the only way back.
    const HARD_TIMEOUT_MS = 60_000;
    const WORKER_TIMEOUT_MS = 45_000;

    largeFileScanInFlight = true;
    try {
      const [result, protectedPaths] = await Promise.all([
        runLargeFileScan(
          {
            roots: [root],
            minSizeBytes: Math.round(minSizeMB * 1024 * 1024),
            limit,
            timeoutMs: WORKER_TIMEOUT_MS,
            categories,
            includeDependencies,
          },
          HARD_TIMEOUT_MS,
          { path: body.path || '', minSizeMB, includeDependencies },
        ),
        protectedPathSet(),
      ]);

      if (!result.success) {
        const rawError = result.error || 'Scan failed';
        const message = /exceeded/.test(rawError)
          ? `${rawError}. Pick a single folder under "Search in" to scan it completely.`
          : rawError;
        return Response.json({ success: false, error: message });
      }

      return Response.json({
        success: true,
        root,
        minSizeMB,
        scanned: result.scanned,
        matched: result.matched,
        totalBytes: result.totalBytes,
        truncated: result.truncated,
        unreadableFolders: Number(result.unreadableFolders || 0),
        scanTime: result.scanTime,
        cancelled: result.cancelled,
        scanId: result.scanId,
        // The protected flag is joined here rather than in the worker: the
        // worker has no database, and the list is small enough that a set
        // lookup per row costs nothing.
        files: (result.files ?? []).map(file => ({
          ...file,
          ...categoryPresentation(file.category),
          protected: protectedPaths.has(file.path),
        })),
      });
    }
    catch (err: any) {
      // A terminated worker has no partial result to hand back, so the message
      // has to carry the next step rather than just the failure.
      const message = /exceeded/.test(err?.message ?? '')
        ? `${err.message}. Pick a single folder under "Search in" to scan it completely.`
        : err?.message || 'Scan failed';
      return Response.json({ success: false, error: message });
    }
    finally {
      largeFileScanInFlight = false;
    }
  });

  await router.post('/bulk-delete', async (req: Request) => {
    const body = await readJsonBody<{ paths: unknown, mode?: unknown, source?: unknown }>(req);
    if (body === null) return badJson();

    const paths = sanitizeStringArray(body.paths, MAX_BULK_PATHS);
    if (paths === null)
      return badRequest(`paths must be a non-empty string array (≤${MAX_BULK_PATHS})`);

    // Permanent deletion has to be asked for by name. Defaulting to it would
    // turn a mis-click into an unrecoverable one.
    const mode = body.mode === 'permanent' ? 'permanent' : 'trash';
    const source = typeof body.source === 'string' && /^[a-z-]{1,32}$/.test(body.source)
      ? body.source
      : 'large-files';

    const result = await bulkDelete(paths, mode, source);
    if (result.succeeded.length > 0) scanJobs.pruneDeletedPaths(result.succeeded);
    invalidateSizeCaches();
    return Response.json({
      success: result.failed.length === 0,
      mode,
      ...result,
    });
  });

  await router.post('/protected-paths', async () => {
    return Response.json({ success: true, paths: await listProtectedPaths() });
  });

  await router.post('/protect-path', async (req: Request) => {
    const body = await readJsonBody<{ path: unknown, reason?: unknown }>(req);
    if (body === null) return badJson();
    if (typeof body.path !== 'string' || !body.path) return badRequest('No path provided');
    if (!path.isAbsolute(body.path)) return badRequest('Path must be absolute');

    const reason = typeof body.reason === 'string' ? body.reason.slice(0, 255) : undefined;
    return Response.json({ success: true, ...await protectPath(body.path, reason) });
  });

  await router.post('/unprotect-path', async (req: Request) => {
    const body = await readJsonBody<{ path: unknown }>(req);
    if (body === null) return badJson();
    if (typeof body.path !== 'string' || !body.path) return badRequest('No path provided');

    return Response.json({ success: true, ...await unprotectPath(body.path) });
  });

  await router.post('/activity-history', async (req: Request) => {
    const body = await readJsonBody<{ year?: unknown, kind?: unknown, page?: unknown }>(req);
    if (!body) return badJson();
    const currentYear = new Date().getFullYear();
    const year = body.year ?? currentYear;
    const page = body.page ?? 1;
    const kind = body.kind ?? 'all';
    if (typeof year !== 'number' || !Number.isSafeInteger(year) || year < 1970 || year > currentYear + 1
      || typeof page !== 'number' || !Number.isSafeInteger(page) || page < 1 || page > 10_000
      || (kind !== 'all' && kind !== 'session' && kind !== 'action' && kind !== 'visit'))
      return badRequest('Invalid activity filters');
    return Response.json({ success: true, ...await activityReport(year, kind, page) },
      { headers: { 'Cache-Control': 'private, no-store' } });
  });

  await router.post('/activity-visit', async (req: Request) => {
    const body = await readJsonBody<{ route?: unknown, initial?: unknown }>(req);
    if (!body || typeof body.route !== 'string' || body.route.length > 80) return badRequest('Unknown app screen');
    if (!await recordScreenVisit(body.route, body.initial === true)) return badRequest('Unknown app screen');
    return Response.json({ success: true });
  });

  await router.post('/cleanup-stats', async () => {
    return Response.json({ success: true, ...await cleanupStats() }, { headers: { 'Cache-Control': 'private, no-store' } });
  });

  await router.post('/cleanup-history', async () => {
    return Response.json({ success: true, ...await cleanupHistory() });
  });

  /**
   * The Settings switches whose effect happens in here rather than in a
   * window. Read on its own and written on its own, so Settings never has to
   * send back a value it did not mean to change.
   */
  await router.post('/app-preferences', async () => {
    const [recordHistory, shareBugReports] = await Promise.all([
      historyEnabled(),
      bugReportsEnabled(),
    ]);
    return Response.json({ success: true, recordHistory, shareBugReports });
  });

  await router.post('/app-preferences-save', async (req: Request) => {
    const body = await readJsonBody<{ recordHistory?: unknown, shareBugReports?: unknown }>(req);
    if (body === null) return badJson();
    const hasHistory = body.recordHistory !== undefined;
    const hasBugReports = body.shareBugReports !== undefined;
    if (!hasHistory && !hasBugReports)
      return badRequest('Provide recordHistory or shareBugReports');
    if (hasHistory && typeof body.recordHistory !== 'boolean')
      return badRequest('recordHistory must be true or false');
    if (hasBugReports && typeof body.shareBugReports !== 'boolean')
      return badRequest('shareBugReports must be true or false');

    const recordHistory = hasHistory
      ? await setHistoryEnabled(body.recordHistory as boolean)
      : await historyEnabled();
    const shareBugReports = hasBugReports
      ? await setBugReportsEnabled(body.shareBugReports as boolean)
      : await bugReportsEnabled();

    if (hasBugReports && shareBugReports)
      void startBugHQSession().catch(() => {});

    return Response.json({ success: true, recordHistory, shareBugReports });
  });

  // ── BugHQ opt-in diagnostic & error reporting ────────────────

  await router.post('/bughq-status', async () => {
    return Response.json({ success: true, ...await bugHQStatus() });
  });

  await router.post('/bughq-report', async (req: Request) => {
    const body = await readJsonBody<{
      title?: unknown
      category?: unknown
      summary?: unknown
      issues?: unknown
      note?: unknown
      extra?: unknown
      consent?: unknown
    }>(req);
    if (body === null) return badJson();
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    if (!title) return badRequest('Report title is required');
    const consent = body.consent === 'once' || body.consent === 'always' ? body.consent : 'auto';
    const issues = Array.isArray(body.issues)
      ? body.issues.filter((x): x is string => typeof x === 'string').slice(0, 50)
      : [];

    const result = await submitBugHQReport({
      title,
      category: typeof body.category === 'string' ? body.category : undefined,
      summary: typeof body.summary === 'string' ? body.summary : undefined,
      issues,
      note: typeof body.note === 'string' ? body.note : undefined,
      extra: body.extra && typeof body.extra === 'object' && !Array.isArray(body.extra)
        ? body.extra as Record<string, unknown>
        : undefined,
      consent,
    });
    return Response.json(result);
  });

  await router.post('/bughq-error', async (req: Request) => {
    const body = await readJsonBody<{
      type?: unknown
      message?: unknown
      stack?: unknown
      level?: unknown
      route?: unknown
      extra?: unknown
    }>(req);
    if (body === null) return badJson();
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    if (!message) return badRequest('Error message is required');
    const level = body.level === 'warning' || body.level === 'fatal' ? body.level : 'error';

    const result = await captureBugHQError({
      type: typeof body.type === 'string' ? body.type : 'Error',
      message,
      stack: typeof body.stack === 'string' ? body.stack : undefined,
      level,
      source: 'webview',
      route: typeof body.route === 'string' ? body.route : undefined,
      extra: body.extra && typeof body.extra === 'object' && !Array.isArray(body.extra)
        ? body.extra as Record<string, unknown>
        : undefined,
    });
    return Response.json(result);
  });

  // ── Live process data ───────────────────────────────────────

  await router.post('/live-processes', async () => {
    const { top, totalCpuPercent } = await getProcessOverview(20);
    return Response.json({
      processes: top.map((p) => ({
        id: `proc-${p.pid}`,
        pid: p.pid,
        name: p.name,
        fullCommand: p.fullCommand,
        user: p.user,
        cpu: p.cpuPercent,
        memMB: p.memoryMB,
        isSystem: p.isSystem,
      })),
      // CPU covers everything running; memory covers the rows listed. Resident
      // sizes count shared pages once per process, so a total over all of them
      // can come out larger than the memory in the Mac.
      totalCPU: totalCpuPercent,
      totalMemUsed: summarizeProcesses(top).totalMemoryMB,
    });
  });

  // ── Brew update endpoints ──────────────────────────────────

  await router.post('/brew-update', async (req: Request) => {
    const limited = refuseInSandbox('homebrew');
    if (limited) return limited;
    const body = await readJsonBody<{ name: unknown, type: unknown }>(req);
    if (body === null) return badJson();

    const name = sanitizePackageName(body.name);
    if (name === null) return badRequest('Invalid package name');
    if (body.type !== 'formula' && body.type !== 'cask') return badRequest('Invalid package type');

    try {
      // argv form — no shell expansion, name can never become its own command.
      const upgradeArgs = body.type === 'cask'
        ? ['brew', 'upgrade', '--cask', name]
        : ['brew', 'upgrade', name];
      const upgrade = await execFile(upgradeArgs, { timeout: 300_000 });
      const output = [upgrade.stdout, upgrade.stderr].filter(Boolean).join('\n').trim();

      if (!upgrade.ok) {
        return Response.json({ success: false, error: output.split('\n').pop() || 'Upgrade failed' });
      }

      const verArgs = body.type === 'cask'
        ? ['brew', 'info', '--cask', '--json=v2', name]
        : ['brew', 'info', '--json=v2', name];
      const verRes = await execFile(verArgs, { timeout: 20_000 });
      let version = 'latest';
      try {
        const info = JSON.parse(verRes.stdout);
        if (body.type === 'cask') {
          version = info.casks?.[0]?.version?.split(',')?.[0] || 'latest';
        }
        else {
          version = info.formulae?.[0]?.versions?.stable || 'latest';
        }
      }
      catch {}

      return Response.json({ success: true, version });
    }
    catch (err: any) {
      return Response.json({ success: false, error: err.message || 'Upgrade failed' });
    }
    finally {
      invalidateUpdatesCaches();
    }
  });

  await router.post('/brew-update-all', async () => {
    const limited = refuseInSandbox('homebrew');
    if (limited) return limited;
    try {
      const upgrade = await execFile(['brew', 'upgrade'], { timeout: 600_000 });
      const output = [upgrade.stdout, upgrade.stderr].filter(Boolean).join('\n').trim();

      return Response.json({
        success: upgrade.ok,
        output: output.split('\n').slice(-5).join('\n'),
        error: !upgrade.ok ? (output.split('\n').pop() || 'Some packages failed to update') : undefined,
      });
    }
    catch (err: any) {
      return Response.json({ success: false, error: err.message || 'Upgrade failed' });
    }
    finally {
      invalidateUpdatesCaches();
    }
  });

  // ── Pantry update endpoint ─────────────────────────────────

  await router.post('/pantry-update', async (req: Request) => {
    const limited = refuseInSandbox('homebrew');
    if (limited) return limited;
    const body = await readJsonBody<{ name: unknown }>(req);
    if (body === null) return badJson();

    const name = sanitizePackageName(body.name);
    if (name === null) return badRequest('Invalid package name');

    try {
      // argv form (no shell). Stderr is captured separately so the failure
      // line doesn't get lost in the success-path "tail".
      const update = await execFile(['pantry', 'update', name], { timeout: 300_000 });
      const output = [update.stdout, update.stderr].filter(Boolean).join('\n').trim();

      return Response.json({
        success: update.ok,
        output: output.split('\n').slice(-3).join('\n'),
        error: !update.ok ? (output.split('\n').pop() || 'Update failed') : undefined,
      });
    }
    catch (err: any) {
      return Response.json({ success: false, error: err.message || 'Update failed' });
    }
    finally {
      invalidateUpdatesCaches();
    }
  });

  // ── Desktop app update endpoint ──────────────────────────────

  await router.post('/app-update', async (req: Request) => {
    const limited = refuseInSandbox('homebrew');
    if (limited) return limited;
    const body = await readJsonBody<{ name?: unknown, caskToken: unknown }>(req);
    if (body === null) return badJson();

    const safeCaskToken = sanitizePackageName(body.caskToken);
    if (safeCaskToken === null) return badRequest('Invalid cask token');

    try {
      // argv form, no shell.
      const runBrew = async (action: 'upgrade' | 'install') => {
        const res = await execFile(['brew', action, '--cask', safeCaskToken], { timeout: 300_000 });
        return { output: [res.stdout, res.stderr].filter(Boolean).join('\n').trim(), exitCode: res.exitCode };
      };

      let { output, exitCode } = await runBrew('upgrade');
      if (exitCode !== 0 && (output.includes('not installed') || output.includes('No available'))) {
        ({ output, exitCode } = await runBrew('install'));
      }

      if (exitCode !== 0) {
        return Response.json({
          success: false,
          error: output.split('\n').pop() || 'Update failed',
        });
      }

      const verRes = await execFile(['brew', 'info', '--cask', '--json=v2', safeCaskToken], { timeout: 20_000 });
      let version = 'latest';
      try {
        const info = JSON.parse(verRes.stdout);
        version = info.casks?.[0]?.version?.split(',')?.[0] || 'latest';
      }
      catch {}

      systemAppsListCache.clear();
      systemAppsSizesCache.clear();
      return Response.json({ success: true, version });
    }
    catch (err: any) {
      return Response.json({ success: false, error: err.message || 'Update failed' });
    }
    finally {
      invalidateUpdatesCaches();
    }
  });

  // ── Dashboard stats (cached, client-fetched) ─────────────────

  /**
   * Facts about this Mac that do not change often enough to recompute per
   * request, but which the prerendered HTML cannot know.
   */
  function getHostSnapshot(memory: { totalBytes: number, usedBytes: number, availableBytes: number }) {
    const info = getSystemInfoSync();
    const uptimeHours = Math.round(info.uptimeSeconds / 3600);
    const uptimeDays = Math.floor(uptimeHours / 24);

    return {
      hostname: info.hostname,
      macosVersion: info.macosVersion,
      cpuLabel: info.cpuModel.split(' ').slice(0, 3).join(' '),
      cpuCores: info.cpuCores,
      // All three to one decimal, from the same bytes. `Math.round` on the
      // total alone rendered "19.1 / 19 GB" on a 19.3 GB machine — a used
      // figure larger than the capacity it is measured against, which reads as
      // a broken number rather than as a rounding choice.
      totalMemGB: (memory.totalBytes / 1e9).toFixed(1),
      usedMemGB: (memory.usedBytes / 1e9).toFixed(1),
      freeMemGB: (memory.availableBytes / 1e9).toFixed(1),
      uptimeStr: uptimeDays > 0 ? `${uptimeDays}d ${uptimeHours % 24}h` : `${uptimeHours}h`,
    };
  }

  await router.post('/system-status', async () => {
    return Response.json({ success: true, ...await getSystemStatus() }, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  });

  await router.post('/dashboard-stats', async () => {
    const cached = dashboardStatsCache.get('stats');
    if (cached) {
      return Response.json({
        success: true,
        ...cached,
        cached: true,
      });
    }

    const payload = await coalesce('dashboard-stats', async () => {
      const [procs, cpu, memory] = await Promise.all([
        SANDBOXED ? Promise.resolve([]) : getTopProcesses(8),
        sampleCpuUsage(),
        readMemory(),
      ]);
      const base = await getDashboardStatsCached();
      const host = getHostSnapshot(memory);
      const memPercent = memory.usedPercent;
      const cpuAvgPercent = cpu.usagePercent;

      let dUsedPct = 0;
      let diskTotalBytes = 0;
      let diskFreeBytes = 0;
      try {
        const { getPrimaryDiskInfo } = await import('@system-cleaner/core');
        const boot = await getPrimaryDiskInfo();
        if (boot) {
          diskTotalBytes = boot.totalBytes;
          diskFreeBytes = boot.freeBytes;
          dUsedPct = boot.usedPercent;
        }
      }
      catch {}

      const { scoreLoad } = await import('@system-cleaner/monitor');
      const healthScore = scoreLoad({
        cpuPercent: cpuAvgPercent,
        memoryPercent: memPercent,
        diskPercent: dUsedPct,
        startupItemCount: SANDBOXED ? 0 : base.enabledStartup,
      }).score;

      const { formatBytes } = await import('@system-cleaner/core');
      const diskTotal = diskTotalBytes > 0 ? formatBytes(diskTotalBytes) : '-';
      const diskUsed = diskTotalBytes > 0 ? formatBytes(diskTotalBytes - diskFreeBytes) : '-';
      const diskAvail = diskTotalBytes > 0 ? formatBytes(diskFreeBytes) : '-';
      const diskPercent = dUsedPct;

      const startup = SANDBOXED
        ? { enabledStartup: null, disabledStartup: null, totalStartup: null }
        : {};
      const next = {
        ...base,
        ...startup,
        ...host,
        healthScore,
        memPercent,
        dUsedPct,
        diskTotal,
        diskUsed,
        diskAvail,
        diskPercent,
        cpuAvgPercent,
        processes: procs.map(p => ({
          id: `proc-${p.pid}`,
          pid: p.pid,
          name: p.name,
          fullCommand: p.fullCommand,
          user: p.user,
          cpu: p.cpuPercent,
          memMB: p.memoryMB,
          isSystem: p.isSystem,
        })),
        systemHistory: recordSystemActivity(cpuAvgPercent, memPercent),
        cached: false,
      };
      dashboardStatsCache.set('stats', next);
      return next;
    });

    return Response.json({
      success: true,
      ...payload,
    });
  });

  await router.post('/startup-items', async (req: Request) => {
    let refresh = false;
    try {
      const text = await req.text();
      if (text.trim()) {
        const parsed = JSON.parse(text) as { refresh?: unknown };
        refresh = parsed?.refresh === true;
      }
    }
    catch { /* empty or non-JSON body defaults to cached lookup */ }
    if (refresh) invalidateStartupCache();
    const { items, cached } = await getStartupItemsCached();
    return Response.json({ success: true, items, cached });
  });

  await router.post('/extensions-list', async (req: Request) => {
    const body = await readJsonBody<{ sizes?: unknown, refresh?: unknown, stream?: boolean }>(req);

    // Rescan means rescan. The list and size caches hold for a minute and five
    // minutes respectively, which is right for navigating between screens and
    // wrong for the one control whose entire purpose is to go and look again.
    if (body?.refresh === true)
      invalidateExtensionsCache();

    if (body?.stream === true) return measurementStream(async (publish, signal) => ({ success: true, sizes: (await getExtensionSizesCached(publish, signal)).sizes, running: await runningBrowsers() }));

    const { extensions, cached } = getExtensionsCached();

    // Sizes are a second request for the same reason as `/installed-apps`:
    // walking every version directory of every extension takes seconds, and
    // the list is worth reading before the numbers land.
    const sizes = body?.sizes === true ? (await getExtensionSizesCached()).sizes : null;
    const running = body?.sizes === true ? await runningBrowsers() : [];

    return Response.json({
      success: true,
      extensions: extensions.map(extension => ({
        ...extension,
        sizeBytes: sizes ? sizes[extension.id] ?? 0 : null,
        // A Web Store extension in a sync account comes back at the next
        // launch. The UI has to be able to say which ones those are.
        mayReturn: !isGeckoBrowser(extension.browser) && isWebStoreId(extension.extId),
      })),
      running,
      sizesPending: sizes === null,
      cached,
    });
  });

  await router.post('/remove-extensions', async (req: Request) => {
    const body = await readJsonBody<{ ids: unknown }>(req);
    if (body === null) return badJson();

    const ids = sanitizeStringArray(body.ids, 200);
    if (ids === null) return badRequest('ids must be a non-empty string array');

    const outcome = await removeExtensions(ids);

    // Before the history write, not after. The extensions are already gone by
    // here, and a rejected insert - locked database, unapplied migration, full
    // disk - must not take the invalidation down with it.
    invalidateSizeCaches();
    privacyScanCache.clear();

    let historyError: string | undefined;
    if (outcome.removed.length > 0) {
      invalidateExtensionsCache();
      historyError = await recordRemoval({
        source: 'extensions',
        mode: 'permanent',
        itemCount: outcome.removed.length,
        failedCount: outcome.failed.length,
        freedBytes: outcome.freedBytes,
      });
    }

    return Response.json({ success: outcome.failed.length === 0, historyError, ...outcome });
  });

  /**
   * Open the browser's own extensions page.
   *
   * The reliable way to uninstall a synced extension, and the only way to
   * revoke its sync entry — so it sits next to the delete button rather than
   * being something the user has to know.
   */
  await router.post('/open-extensions-page', async (req: Request) => {
    const body = await readJsonBody<{ browser: unknown }>(req);
    if (body === null) return badJson();
    if (typeof body.browser !== 'string') return badRequest('No browser provided');

    const page = extensionsPage(body.browser);
    if (!page) return badRequest('Unknown browser', 404);

    try {
      const result = await execFile([MAC_OPEN, '-a', page.app, page.url], { timeout: 10_000 });
      if (!result.ok)
        return Response.json({ success: false, error: `Could not open ${page.app}` });
    }
    catch {
      return Response.json({ success: false, error: `Could not open ${page.app}` });
    }

    return Response.json({ success: true, ...page });
  });

  await router.post('/system-disk-info', async (req: Request) => {
    if (new URL(req.url).searchParams.get('refresh') === '1') invalidateDiskInfoCache();
    const info = await getSystemDiskInfoCached();
    return Response.json({ success: true, ...info });
  });

  /**
   * Who this Mac belongs to.
   *
   * The account picture lives in one of two places and neither is a file path
   * you can guess. `Picture` is a path, set when the picture came from
   * /Library/User Pictures or was dragged in from a file. `JPEGPhoto` is the
   * bytes themselves, in the directory, which is what you get when the picture
   * came from a photo, from Photo Booth, or synced down from the Apple ID —
   * and it is the common case on a Mac signed into iCloud. Reading only one of
   * them finds a picture on some Macs and not others, which is worse than
   * finding none: it looks broken rather than unset.
   *
   * `dscl` prints JPEGPhoto as an indented hex dump across many lines, so the
   * bytes have to be rebuilt from it. Everything here is argv-form with no
   * shell, and every step is allowed to fail: an account with no picture is
   * ordinary, and the caller draws an initial instead.
   */
  await router.post('/user-profile', async () => {
    const cached = userProfileCache.get('profile');
    if (cached) return Response.json({ success: true, ...cached, cached: true });

    const profile = await coalesce('user-profile', async () => {
      const user = nodeOs.userInfo().username;
      if (process.platform !== 'darwin') {
        const fallback = { shortName: user, fullName: user, hostName: nodeOs.hostname(), picture: null };
        userProfileCache.set('profile', fallback);
        return fallback;
      }

      const { execFile } = await import('@system-cleaner/core');
      const [dsclRes, hostRes] = await Promise.all([
        execFile(['dscl', '.', '-read', `/Users/${user}`, 'RealName', 'JPEGPhoto', 'Picture'], { timeout: 5_000 }),
        execFile(['scutil', '--get', 'ComputerName'], { timeout: 5_000 }),
      ]);

      // Parse top-level `Key:` sections from a single `dscl -read` invocation.
      const sections: Record<string, string[]> = {};
      let activeKey = '';
      if (dsclRes.ok && dsclRes.stdout) {
        for (const line of dsclRes.stdout.split('\n')) {
          const header = line.match(/^(RealName|JPEGPhoto|Picture):(.*)$/);
          if (header) {
            activeKey = header[1];
            sections[activeKey] = [];
            const inline = header[2].trim();
            if (inline) sections[activeKey].push(inline);
          }
          else if (activeKey) {
            const trimmed = line.trim();
            if (trimmed) sections[activeKey].push(trimmed);
          }
        }
      }

      const fullName = (sections.RealName || []).join(' ');
      const hostName = hostRes.ok ? hostRes.stdout.trim() : '';

      const avatarFrom = async (source: string): Promise<string | null> => {
        const out = path.join(nodeOs.tmpdir(), `system-cleaner-avatar-${crypto.randomUUID()}.png`);
        try {
          const res = await execFile(['sips', '-Z', String(AVATAR_PX), '-s', 'format', 'png', source, '--out', out], { timeout: 5_000 });
          if (!res.ok || !fs.existsSync(out)) return null;

          const bytes = await Bun.file(out).arrayBuffer();
          return bytes.byteLength > 0 && bytes.byteLength <= MAX_AVATAR_BYTES
            ? `data:image/png;base64,${Buffer.from(bytes).toString('base64')}`
            : null;
        }
        catch {
          return null;
        }
        finally {
          try {
            fs.rmSync(out, { force: true });
          }
          catch { /* a temp file we could not remove is not worth failing over */ }
        }
      };

      let picture: string | null = null;
      const jpegHex = (sections.JPEGPhoto || []).join('').replace(/\s+/g, '');
      if (jpegHex.length >= 2 && jpegHex.length % 2 === 0 && jpegHex.length / 2 <= MAX_AVATAR_BYTES && /^[0-9a-f]+$/i.test(jpegHex)) {
        const source = path.join(nodeOs.tmpdir(), `system-cleaner-avatar-src-${crypto.randomUUID()}.jpg`);
        try {
          await Bun.write(source, Buffer.from(jpegHex, 'hex'));
          picture = await avatarFrom(source);
        }
        catch {
          picture = null;
        }
        finally {
          try {
            fs.rmSync(source, { force: true });
          }
          catch { /* see above */ }
        }
      }

      if (!picture) {
        const picturePath = (sections.Picture || []).join(' ').replace(/^"|"$/g, '');
        if (picturePath && fs.existsSync(picturePath))
          picture = await avatarFrom(picturePath);
      }

      const next = { shortName: user, fullName: fullName || user, hostName: hostName || '', picture };
      userProfileCache.set('profile', next);
      return next;
    });

    return Response.json({ success: true, ...profile, cached: false });
  });

  await router.post('/cleanup-targets', async (req: Request) => {
    let refresh = false;
    try {
      const text = await req.text();
      if (text.trim()) {
        const parsed = JSON.parse(text) as { refresh?: unknown };
        refresh = parsed?.refresh === true;
      }
    }
    catch { /* empty or non-JSON body defaults to cached lookup */ }
    const { targets, protectedTargets, protectedCount, cached } = getCleanupTargetsCached(refresh);
    return Response.json({ success: true, targets, protectedTargets, protectedCount, cached });
  });

  /**
   * How much the safe sweep would free, in one call.
   *
   * The Quick Clean screen gets here in two round trips — the target list,
   * then `/dir-sizes` for their paths — which is right for a screen that
   * renders the rows as they resolve and wrong for a menu bar title that is
   * either a number or nothing. This answers with the total.
   *
   * It is a measurement, so it does not go through `refuseIfTracked`: that
   * gate belongs on the delete, and a path the sweep would skip still takes
   * up the space this is reporting. `/clean-safe` applies it and reports what
   * it actually removed, which is where the two numbers are allowed to differ.
   */
  await router.post('/safe-to-clean', async () => {
    const waiting = awaitHomeGrant();
    if (waiting) return waiting;
    const hit = safeToCleanCache.get('total');
    if (hit) return Response.json({ success: true, ...hit, cached: true });

    // A measurement that started before a clean finished describes the disk
    // as it was, so it is neither joined nor kept by anyone asking afterwards.
    const generation = sizeCacheGeneration;
    const total = await coalesce(`safe-to-clean:${generation}`, async () => {
      const rawTargets = safeCleanTargets()
        .map(t => path.resolve(t.path))
        .filter(p => isWithinHome(p));
      const { roots: targets } = dedupeNestedPaths(rawTargets, p => p);

      // `measureDirSizes`, not a `Promise.all` over `measureDirSize`. Each measure is a
      // `du` with a 15-second timeout that returns 0 (not an error) when it
      // runs out, so firing all of them at once makes them contend, time out,
      // and silently read as empty. That is how this endpoint came to answer
      // 28 MB, then 124 MB, for a machine that had not changed: the total was
      // a function of how many walks happened to finish. The batching here is
      // the same bound `/dir-sizes` applies for the same reason.
      const { sizes, unmeasured } = await measureDirSizes(targets);
      const measured = targets.map(p => sizes[p] ?? 0);
      return {
        bytes: measured.reduce((sum, n) => sum + n, 0),
        count: measured.filter(n => n > 0).length,
        // Some folder ran out of time, so the total is a floor.
        partial: Object.values(unmeasured).includes('timeout'),
      };
    });

    if (generation === sizeCacheGeneration && !total.partial) safeToCleanCache.set('total', total);
    return Response.json({ success: true, ...total, cached: false });
  });

  /**
   * Run the safe sweep.
   *
   * The same per-path guards as `/clean-dir` — under HOME, and refused if the
   * path is tracked by git — applied to each target rather than trusting a
   * list that came in over the wire. Nothing is read from the request at all:
   * the set is derived here, so the endpoint cannot be pointed somewhere else.
   */
  await router.post('/clean-safe', async () => {
    const allTargets = safeCleanTargets();
    const { roots: targets, covered } = dedupeNestedPaths(allTargets, t => t.path);
    const protectedPaths = await protectedPathSet();

    let freedBytes = 0;
    const cleaned: string[] = [];
    const cleanedIds = new Set<string>();
    const skipped: string[] = [];

    for (const target of targets) {
      const resolved = path.resolve(target.path);
      if (!pathInAllowedRoots(resolved, [HOME])) {
        skipped.push(target.name);
        continue;
      }
      if (overlapsProtectedPath(resolved, protectedPaths)) {
        skipped.push(target.name);
        continue;
      }
      if (await refuseIfTracked(resolved)) {
        skipped.push(target.name);
        continue;
      }

      try {
        const result = await cleanDirectory(resolved);
        freedBytes += result.freedBytes;
        // `reclaimedBytes` is deliberately not summed. It is a free-space
        // delta measured around one clean, so adding a dozen of them accrues
        // every unrelated write the machine made in between, and it is null
        // whenever the volume could not be read. `freedBytes` is what was
        // deleted, which is the honest thing to report for a batch.
        if (result.errors.length === 0) {
          cleaned.push(target.name);
          cleanedIds.add(target.id);
        }
        else {
          skipped.push(target.name);
        }
      }
      catch {
        skipped.push(target.name);
      }
    }

    for (const entry of covered) {
      if (cleanedIds.has(entry.coveredBy.id))
        cleaned.push(entry.item.name);
    }

    invalidateSizeCaches();
    const historyError = freedBytes > 0 ? await recordRemoval({
      source: 'quick-clean',
      mode: 'permanent',
      itemCount: Math.max(1, cleaned.length),
      failedCount: skipped.length,
      freedBytes,
    }) : undefined;

    return Response.json({
      success: true,
      freedBytes,
      historyError,
      cleaned: cleaned.length,
      skipped: skipped.length,
    });
  });

  // Developer junk: the build output, vendored runtimes and dependency trees
  // that live *inside* repositories rather than at a fixed cache path.
  //
  // The clean-target table cannot express these — it maps a known path to a
  // known meaning, and these are discovered by walking project roots. On the
  // machine this was written against the fixed table offered 6.3 GB while 50.8
  // GB sat in 162 of these directories.
  await router.post('/project-artifacts', async (req: Request) => {
    const body = await readJsonBody<{ refresh?: unknown, stream?: unknown }>(req);
    if (body === null) return badJson();

    const formatArtifact = (a: Awaited<ReturnType<typeof findProjectArtifacts>>[number]) => ({
      path: a.path,
      name: path.basename(a.path),
      project: a.projectName,
      type: a.type,
      label: a.label,
      risk: a.risk,
      sizeBytes: a.sizeBytes,
      sizeFormatted: a.sizeFormatted,
      unmeasured: a.unmeasured === true,
    });

    if (body.refresh !== true) {
      const hit = projectArtifactsCache.get('artifacts');
      if (hit) {
        if (body.stream === true) {
          return new Response(`${JSON.stringify({ success: true, ...hit, cached: true, complete: true })}\n`, {
            headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'private, no-store' },
          });
        }
        return Response.json({ success: true, ...hit, cached: true });
      }
    }

    if (body.stream === true) {
      const encoder = new TextEncoder();
      const abortController = new AbortController();
      let closed = false;
      return new Response(new ReadableStream({
        async start(controller) {
          const send = (record: Record<string, unknown>) => {
            if (closed || abortController.signal.aborted) return;
            try {
              controller.enqueue(encoder.encode(`${JSON.stringify(record)}\n`));
            }
            catch {
              closed = true;
              abortController.abort();
            }
          };
          try {
            let totalBytes = 0;
            let safeBytes = 0;
            const found = await findProjectArtifacts(undefined, undefined, undefined, {
              signal: abortController.signal,
              onProgress: info => send({
                progress: {
                  root: info.root.startsWith(`${HOME}/`) ? `~${info.root.slice(HOME.length)}` : info.root,
                  visited: info.visited,
                  found: info.found,
                },
              }),
              onBatch: (batch) => {
                const formatted = batch.map(formatArtifact);
                for (const item of formatted) {
                  totalBytes += item.sizeBytes;
                  if (item.risk === 'safe') safeBytes += item.sizeBytes;
                }
                send({ batch: formatted, totalBytes, safeBytes });
              },
            });
            const artifacts = found.map(formatArtifact);
            const payload = {
              artifacts,
              totalBytes: found.reduce((n, a) => n + a.sizeBytes, 0),
              safeBytes: found.filter(a => a.risk === 'safe').reduce((n, a) => n + a.sizeBytes, 0),
            };
            if (!abortController.signal.aborted)
              projectArtifactsCache.set('artifacts', payload);
            send({ success: true, ...payload, cached: false, complete: true });
          }
          catch (err) {
            send({ success: false, complete: true, error: err instanceof Error ? err.message : 'Scan failed' });
          }
          finally {
            if (!closed) {
              closed = true;
              try {
                controller.close();
              }
              catch {}
            }
          }
        },
        cancel() {
          closed = true;
          abortController.abort();
        },
      }), { headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'private, no-store' } });
    }

    const found = await coalesce('project-artifacts', () => findProjectArtifacts());
    const artifacts = found.map(formatArtifact);
    const totalBytes = found.reduce((n, a) => n + a.sizeBytes, 0);
    const safeBytes = found.filter(a => a.risk === 'safe').reduce((n, a) => n + a.sizeBytes, 0);

    const payload = { artifacts, totalBytes, safeBytes };
    projectArtifactsCache.set('artifacts', payload);
    return Response.json({ success: true, ...payload, cached: false });
  });

  await router.post('/system-apps', async (req: Request) => {
    const body = await readJsonBody<{ sizes?: unknown }>(req);
    const wantSizes = body?.sizes === true;

    if (!wantSizes) {
      const cached = systemAppsListCache.get('apps');
      if (cached) return Response.json({ success: true, apps: cached, sizesPending: true, cached: true });

      // `appPath` and `version` ride along with the name. Both are already on
      // hand — `listApplicationEntries` built the path to read the bundle, and
      // the plist is one file read — and without them the UI can list an app
      // but not say anything about it or act on it.
      const apps = listApplicationEntries()
        .map(({ name, appPath, plistPath }) => ({
          name,
          appPath,
          version: readAppVersion(plistPath),
          sizeBytes: null as number | null,
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
      systemAppsListCache.set('apps', apps);
      return Response.json({ success: true, apps, sizesPending: true, cached: false });
    }

    const cached = systemAppsSizesCache.get('apps');
    if (cached) return Response.json({ success: true, apps: cached, sizesPending: false, cached: true });

    const apps: { name: string, appPath: string, version: string, sizeBytes: number }[] = [];
    const appDirs = ['/Applications', path.join(HOME, 'Applications')];
    const seen = new Set<string>();
    try {
      for (const dir of appDirs) {
        let entries: string[] = [];
        try {
          entries = fs.readdirSync(dir).filter((e: string) => e.endsWith('.app')).sort();
        }
        catch {
          continue;
        }
        const BATCH = 10;
        for (let i = 0; i < entries.length; i += BATCH) {
          const batch = entries.slice(i, i + BATCH).filter((entry) => {
            const name = entry.replace(/\.app$/, '');
            if (seen.has(name)) return false;
            seen.add(name);
            return true;
          });
          const results = await Promise.all(
            batch.map(async (entry: string) => {
              const name = entry.replace(/\.app$/, '');
              const appPath = path.resolve(dir, entry);
              let sizeBytes = 0;
              try {
                sizeBytes = await getDirSize(appPath);
              }
              catch {}
              return {
                name,
                appPath,
                version: readAppVersion(path.join(appPath, 'Contents', 'Info.plist')),
                sizeBytes,
              };
            }),
          );
          apps.push(...results);
        }
      }
      apps.sort((a, b) => a.name.localeCompare(b.name));
    }
    catch {}
    systemAppsSizesCache.set('apps', apps);
    return Response.json({ success: true, apps, sizesPending: false, cached: false });
  });

  // ── Open System Settings → Software Update ───────────────────

  await router.post('/open-software-update', async () => {
    try {
      const result = await execFile(
        [MAC_OPEN, 'x-apple.systempreferences:com.apple.Software-Update-Settings.extension'],
        { timeout: 10_000 },
      );
      return Response.json({ success: result.ok, error: result.ok ? undefined : (result.stderr || 'Could not open System Settings') });
    }
    catch (err: any) {
      return Response.json({ success: false, error: err.message || 'Could not open System Settings' });
    }
  });

  /**
   * System Settings › Privacy & Security › Full Disk Access.
   *
   * The one permission this app cannot ask for itself. macOS never lets a
   * process add itself to that list, and without it every scan silently misses
   * the caches inside protected folders — which reads as SystemCleaner finding
   * nothing rather than as SystemCleaner not being allowed to look.
   *
   * The anchor is the pane's own identifier; an older macOS that does not know
   * it opens Privacy & Security at the top, which is still the right window.
   */
  await router.post('/open-privacy-settings', async () => {
    try {
      const result = await execFile(
        [MAC_OPEN, 'x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_AllFiles'],
        { timeout: 10_000 },
      );
      return Response.json({ success: result.ok, error: result.ok ? undefined : (result.stderr || 'Could not open System Settings') });
    }
    catch (err: any) {
      return Response.json({ success: false, error: err.message || 'Could not open System Settings' });
    }
  });

  // ── Similar images ──────────────────────────────────────────

  /**
   * The last scan, and the paths it is therefore willing to talk about.
   *
   * Thumbnails and deletes are both checked against this, following the rule
   * `/app-icon` already sets: a caller cannot steer the agent at an
   * arbitrary file, because every path it acts on came from an enumeration
   * the agent performed itself.
   */
  let similarScan: {
    paths: Set<string>;
    keepers: Set<string>;
  } | null = null;

  let similarScanInFlight = false;

  await router.post('/similar-images-scan', async (req: Request) => {
    if (similarScanInFlight)
      return Response.json({ success: false, error: 'A scan is already in progress' }, { status: 409 });

    const body = await readJsonBody<{ path?: unknown, threshold?: unknown }>(req);
    if (body === null) return badJson();

    let root = HOME;
    if (typeof body.path === 'string' && body.path) {
      const resolved = path.isAbsolute(body.path) ? path.resolve(body.path) : path.resolve(HOME, body.path);
      if (isAllowedScanRoot(resolved))
        root = resolved;
      else
        return badRequest('Scan root must be your home directory or an external volume', 403);
    }

    // 0 means byte-identical pixels and 20 is well past where unrelated
    // photographs begin to match; outside that the number is not a
    // judgement this UI should be able to express.
    const threshold = typeof body.threshold === 'number' && body.threshold >= 0 && body.threshold <= 20
      ? Math.round(body.threshold)
      : undefined;

    similarScanInFlight = true;
    try {
      const result = await runSimilarScan({ roots: [root], threshold, timeoutMs: 120_000 }, 150_000, { path: body.path || '', threshold });
      if (!result.success)
        return Response.json({ success: false, error: result.error || 'Similar image scan failed' });
      const groups = result.groups ?? [];
      similarScan = {
        paths: new Set(groups.flatMap(g => g.files.map(f => f.path))),
        keepers: new Set(groups.map(g => g.keeperPath)),
      };

      return Response.json({
        success: true,
        supported: result.supported,
        cancelled: result.cancelled,
        scanId: result.scanId,
        root,
        candidates: result.candidates,
        hashed: result.hashed,
        grouped: result.grouped,
        truncated: result.truncated,
        scanTimeMs: result.scanTimeMs,
        totalWastedBytes: result.totalWastedBytes,
        totalWastedFormatted: result.totalWastedFormatted,
        groups: groups.map(g => ({
          id: g.id,
          count: g.count,
          keeperPath: g.keeperPath,
          spread: g.spread,
          wastedBytes: g.wastedBytes,
          wastedFormatted: g.wastedFormatted,
          files: g.files.map(f => ({
            path: f.path,
            name: f.name,
            sizeBytes: f.sizeBytes,
            sizeFormatted: f.sizeFormatted,
            width: f.width,
            height: f.height,
            distance: f.distance,
          })),
        })),
      });
    }
    finally {
      similarScanInFlight = false;
    }
  });

  /**
   * A thumbnail of one image from the last scan.
   *
   * Near-duplicates cannot be judged from filenames, so this is the one
   * screen in the app that has to show the user their own photographs. The
   * path must be one the last scan returned, or this would be an endpoint
   * that renders any file on the disk on request.
   */
  await router.get('/similar-thumb', async (req: Request) => {
    const url = new URL(req.url);
    const target = url.searchParams.get('path');
    if (!target) return badRequest('path is required');

    if (!similarScan || !similarScan.paths.has(target))
      return new Response('Not part of the last scan', { status: 403 });

    const requested = Number.parseInt(url.searchParams.get('size') || '160', 10);
    const size = (THUMBNAIL_SIZES as readonly number[]).includes(requested)
      ? requested as typeof THUMBNAIL_SIZES[number]
      : 160;

    const jpeg = renderImageThumbnail(target, size);
    if (!jpeg) return new Response('Could not render', { status: 404 });

    return new Response(Bun.file(jpeg), {
      headers: {
        'Content-Type': 'image/jpeg',
        // Keyed on path, mtime and size, so it cannot go stale.
        'Cache-Control': 'private, max-age=3600',
      },
    });
  });

  /**
   * Move chosen near-duplicates to the Trash.
   *
   * Two refusals rather than one. A path has to belong to the last scan, and
   * it must not be a keeper — the keeper is the copy the screen presents as
   * the one being kept, and an interface that deletes the file it just said
   * it was keeping is the sort of thing nobody notices until the photograph
   * is gone.
   *
   * `bulkDelete` in trash mode, never a permanent delete: everything here is
   * inferred from a 64-bit hash, and #34 is explicit that nothing may be
   * removed beyond recovery on that basis. It also brings the protected-path
   * and git-tracked gates, and records the run in the history.
   */
  await router.post('/delete-similar', async (req: Request) => {
    const body = await readJsonBody<{ paths: unknown }>(req);
    if (body === null) return badJson();

    const requested = sanitizeStringArray(body.paths, MAX_BULK_PATHS);
    if (requested === null) return badRequest('paths must be a non-empty string array');

    if (!similarScan)
      return badRequest('Scan for similar images before deleting any', 403);

    if (requested.some(p => similarScan!.keepers.has(p)))
      return badRequest('That set includes a copy this scan marked as the one to keep', 403);

    const targets = requested.filter(p => similarScan!.paths.has(p));
    if (targets.length === 0)
      return badRequest('None of those images were in the last scan', 403);

    const result = await bulkDelete(targets, 'trash', 'similar-images');
    if (result.succeeded.length > 0) scanJobs.pruneDeletedPaths(result.succeeded);
    invalidateSizeCaches();
    dashboardStatsCache.clear();
    snapshotsCache.clear();

    // The scan now describes files that are gone, and a thumbnail request
    // for one would 404 rather than explain itself.
    for (const gone of result.succeeded)
      similarScan.paths.delete(gone);

    return Response.json({ success: result.failed.length === 0, ...result });
  });

  // ── App permissions ─────────────────────────────────────────

  /**
   * What every app on this Mac has been granted.
   *
   * macOS splits this by capability, so System Settings can answer "who has
   * the microphone" and never "what has this app been given" — and grants
   * outlive their apps. See #35 and the header of
   * `packages/clean/src/permissions.ts`.
   */
  await router.post('/permissions', async (req: Request) => {
    const body = await readJsonBody<{ refresh?: unknown }>(req);
    const refresh = body?.refresh === true;
    if (refresh) permissionsCache.clear();
    else {
      const hit = permissionsCache.get('permissions');
      if (hit) return Response.json({ ...hit, cached: true });
    }

    const payload = await coalesce('permissions', async () => {
      const scan = await listAppPermissions();
      const result: Record<string, unknown> = {
        success: !scan.unavailable,
        unavailable: scan.unavailable,
        reason: scan.reason,
        systemStoreUnreadable: scan.systemStoreUnreadable,
        apps: scan.apps.map(app => ({
          client: app.client,
          clientType: app.clientType,
          name: app.name,
          installed: app.installed,
          appPath: app.appPath,
          apple: app.apple,
          resettable: app.resettable,
          grants: app.grants.map(grant => ({
            service: grant.service,
            label: grant.label,
            decision: grant.decision,
            scope: grant.scope,
            settingsAnchor: grant.settingsAnchor,
            lastModified: grant.lastModified ? grant.lastModified.toISOString() : null,
          })),
        })),
        missing: scan.apps.filter(app => app.installed === 'no').length,
      };
      if (!scan.unavailable) permissionsCache.set('permissions', result);
      return result;
    });
    return Response.json(payload);
  });

  /**
   * Forget one decision, so the app is asked again next time.
   *
   * Not a revoke — `tccutil reset` deletes the row rather than writing a
   * denial. The pair is checked against a fresh scan before anything runs,
   * as `/remove-dead-startup` and `/delete-snapshots` do: the page's list can
   * be minutes old, and this app must never reach for a grant the page did
   * not actually show.
   */
  await router.post('/reset-permission', async (req: Request) => {
    const body = await readJsonBody<{ service: unknown, client: unknown }>(req);
    if (body === null) return badJson();

    const service = typeof body.service === 'string' ? body.service : '';
    const client = typeof body.client === 'string' ? body.client : '';
    if (!service || !client) return badRequest('service and client are required');

    const scan = await listAppPermissions();
    if (scan.unavailable) return badRequest(scan.reason || 'Permissions are unavailable here', 403);

    const app = scan.apps.find(entry => entry.client === client);
    if (!app || !app.grants.some(grant => grant.service === service))
      return badRequest('That app does not hold that permission', 403);

    // `tccutil` resolves the bundle identifier before it resets anything, so
    // this would exit 64 rather than do nothing. Refusing here means the
    // error names the Privacy pane instead of quoting a shell failure.
    if (!app.resettable) {
      return badRequest(
        'macOS will not reset a permission for an app it cannot find. Remove the entry with the − button in System Settings › Privacy & Security.',
        403,
      );
    }

    const result = await resetPermission(service, client);
    if (result.success) permissionsCache.clear();
    return Response.json(result, { status: result.success ? 200 : 400 });
  });

  /**
   * System Settings, at the pane that lists one permission.
   *
   * The anchor is looked up from the service rather than taken from the
   * request: `settingsAnchorFor` only answers for services with an anchor
   * read out of the Settings extension, so nothing a caller sends is
   * interpolated into the URL. An unknown service opens Privacy & Security
   * at the top, which is the right window.
   */
  await router.post('/open-permission-pane', async (req: Request) => {
    const body = await readJsonBody<{ service: unknown }>(req);
    if (body === null) return badJson();

    const anchor = typeof body.service === 'string' ? settingsAnchorFor(body.service) : '';
    const url = `x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension${anchor ? `?${anchor}` : ''}`;

    try {
      const result = await execFile([MAC_OPEN, url], { timeout: 10_000 });
      return Response.json({ success: result.ok, anchored: anchor !== '', error: result.ok ? undefined : (result.stderr || 'Could not open System Settings') });
    }
    catch (err: any) {
      return Response.json({ success: false, error: err.message || 'Could not open System Settings' });
    }
  });

  /**
   * Where this app keeps its own data, in the Finder.
   *
   * The launcher decides that directory and tells the agent about it through
   * `DB_DATABASE_PATH`, so the database's parent is the authoritative answer
   * rather than a second copy of the launcher's rule. The fallback is that
   * rule, for `bun run dev`, where nothing set the variable.
   */
  await router.post('/reveal-app-data', async () => {
    const fromDatabase = process.env.DB_DATABASE_PATH;
    const dir = fromDatabase && path.isAbsolute(fromDatabase)
      ? path.dirname(fromDatabase)
      : path.join(HOME, 'Library/Application Support/SystemCleaner');

    try {
      fs.mkdirSync(dir, { recursive: true });
      const command = isWindows
        ? ['explorer.exe', dir]
        : process.platform === 'darwin'
          ? [MAC_OPEN, dir]
          : ['xdg-open', dir];
      const result = await execFile(command, { timeout: 10_000 });
      return Response.json({ success: result.ok, path: dir, error: result.ok ? undefined : (result.stderr || 'Could not open app data folder') });
    }
    catch (err: any) {
      return Response.json({ success: false, path: dir, error: err?.message || 'Could not open app data folder' });
    }
  });

  await router.post('/open-app-store-updates', async () => {
    try {
      const result = await execFile([MAC_OPEN, 'macappstore://showUpdatesPage'], { timeout: 10_000 });
      return Response.json({ success: result.ok, error: result.ok ? undefined : (result.stderr || 'Could not open App Store') });
    }
    catch (err: any) {
      return Response.json({ success: false, error: err.message || 'Could not open App Store' });
    }
  });

  // ── Lightweight update count for sidebar / dashboard ─────────

  await router.post('/updates-summary', async () => {
    return Response.json(await getUpdatesSummary());
  });

  // ── Updates check (system, brew, pantry, desktop apps) ───────

  await router.post('/updates-check', async (req: Request) => {
    const body = await readJsonBody<{ fullScan?: unknown, forceRefresh?: unknown, tier?: unknown, localOnly?: unknown, cachedOnly?: unknown }>(req);
    if (body?.localOnly === true || body?.cachedOnly === true) {
      return Response.json(await getCachedUpdates());
    }
    const fullScan = body?.fullScan === true;
    const forceRefresh = body?.forceRefresh === true;
    const tier = body?.tier === 'quick' ? 'quick' : 'full';
    const result = await runUpdatesCheck(fullScan, forceRefresh, tier);
    return Response.json(result);
  });

  // ── SystemCleaner's own updates ─────────────────────────────

  /**
   * These four are deliberately separate from `/updates-check`, which is about
   * everything *else* on the machine — macOS, Homebrew, other apps. This is
   * the app replacing itself, and it is the one update flow where a mistake
   * takes the app with it.
   *
   * Split into check / download / install rather than one call, because each
   * step is a decision the user should get to make: a check is free, a
   * download is 40 MB of someone's bandwidth, and an install quits the app.
   */
  await router.post('/self-update/status', async () => {
    return Response.json({ success: true, ...(await updateStatus()) });
  });

  await router.post('/self-update/check', async () => {
    return Response.json({ success: true, ...(await checkForUpdate()) });
  });

  await router.post('/self-update/download', async (req: Request) => {
    if (!isLoopbackJsonRequest(req)) return badRequest('Invalid update request.', 403);
    return Response.json({ success: true, ...(await downloadUpdate()) });
  });

  await router.post('/self-update/install', async (req: Request) => {
    if (!isLoopbackJsonRequest(req)) return badRequest('Invalid update request.', 403);
    return Response.json({ success: true, ...(await installUpdate()) });
  });

  /**
   * Deliver a native macOS Notification Center banner as a reliable fallback
   * when the WebView notification bridge is unavailable, unpermitted, or
   * running outside the packaged Craft host (e.g. dev mode or browser).
   */
  await router.post('/notify', async (req: Request) => {
    if (!isLoopbackJsonRequest(req)) return badRequest('Invalid notification request.', 403);
    const body = await readJsonBody<{ title?: unknown, body?: unknown, subtitle?: unknown, sound?: unknown }>(req);
    if (body === null) return badJson();

    const title = typeof body.title === 'string' ? body.title.replace(/[\r\n]+/g, ' ').trim().slice(0, 200) : '';
    const message = typeof body.body === 'string' ? body.body.replace(/[\r\n]+/g, ' ').trim().slice(0, 400) : '';
    const subtitle = typeof body.subtitle === 'string' ? body.subtitle.replace(/[\r\n]+/g, ' ').trim().slice(0, 120) : '';
    const rawSound = typeof body.sound === 'string' ? body.sound.trim() : '';
    if (!title) return badRequest('Notification title is required');

    if (process.platform !== 'darwin' || SANDBOXED) {
      return Response.json({ success: false, delivered: false, reason: 'Native fallback unavailable in this environment' });
    }

    const ALLOWED_SOUNDS = new Set(['Glass', 'Basso', 'Pop', 'Hero', 'Submarine', 'Ping', 'Tink', 'Purr', 'Funk', 'Sosumi']);
    const silent = rawSound === 'silent' || rawSound === 'none';
    const soundName = ALLOWED_SOUNDS.has(rawSound) ? rawSound : 'Glass';
    const soundClause = silent ? '' : ` sound name "${soundName}"`;

    const { execFile } = await import('@system-cleaner/core');
    const script = subtitle
      ? `display notification (item 2 of argv) with title (item 1 of argv) subtitle (item 3 of argv)${soundClause}`
      : `display notification (item 2 of argv) with title (item 1 of argv)${soundClause}`;
    const argv = ['/usr/bin/osascript', '-e', 'on run argv', '-e', script, '-e', 'end run', title, message || title];
    if (subtitle) argv.push(subtitle);
    const result = await execFile(argv, { timeout: 5_000 });
    return Response.json({ success: result.ok, delivered: result.ok });
  });

  // ── Uninstaller ─────────────────────────────────────────────

  /**
   * Installed third-party apps.
   *
   * Two-phase like `/system-apps`: the list renders immediately, and `sizes`
   * asks for the `du` pass separately. Sizing 120 bundles up front is seconds
   * of work before anything appears on screen.
   */
  await router.post('/installed-apps', async (req: Request) => {
    const body = await readJsonBody<{ sizes?: unknown, stream?: boolean }>(req);
    if (body === null) return badJson();

    if (body.stream === true) return measurementStream(async (publish, signal) => ({ success: true, sizes: await appSizes(publish, signal) }));

    if (body.sizes === true) {
      const sizes = await appSizes();
      const { apps } = await listInstalledApps();
      return Response.json({
        success: true,
        apps: apps.map(app => ({ ...app, sizeBytes: sizes[app.path] ?? 0 })),
        sizesPending: false,
      });
    }

    const { apps, cached } = await listInstalledApps();
    return Response.json({ success: true, apps, sizesPending: true, cached });
  });

  await router.post('/app-scan', async (req: Request) => {
    const body = await readJsonBody<{ path: unknown }>(req);
    if (body === null) return badJson();
    if (typeof body.path !== 'string' || !body.path) return badRequest('No app path provided');

    // Windows is a different act entirely, not a different path.
    //
    // Uninstalling a Mac app means moving a bundle this app chose to the
    // Trash - our decision, and reversible. A Windows program is a registry
    // entry pointing at the vendor's own uninstaller, so the most this app can
    // honestly do is start it and say so. It does not remove anything itself,
    // does not wait, and does not report bytes freed: most uninstallers open a
    // window and ask questions, and claiming a program was removed because a
    // process was spawned is the same class of lie as reporting space that
    // never came back.
    if (isWindows) {
      const programs = await discoverWindowsPrograms();
      const program = programs.find(entry => entry.key === body.path);
      if (!program) return badRequest('No such program is registered', 404);

      const launch = await launchWindowsUninstaller(program);
      return Response.json({
        success: launch.success,
        launched: launch.launched,
        app: program.name,
        error: launch.error,
        message: launch.launched
          ? `Started the uninstaller for ${program.name}. Follow its prompts to finish.`
          : undefined,
      }, { status: launch.success ? 200 : 400 });
    }

    if (!pathInAllowedRoots(body.path, ['/Applications', path.join(HOME, 'Applications')]))
      return badRequest('Only apps in /Applications can be uninstalled', 403);

    const result = await scanApp(path.resolve(body.path));
    if (!result) return badRequest('No app bundle at that path', 404);

    return Response.json({ success: true, ...result });
  });

  await router.post('/app-uninstall', async (req: Request) => {
    const limited = refuseInSandbox('appUninstall');
    if (limited) return limited;
    const body = await readJsonBody<{ path: unknown, paths: unknown, mode?: unknown }>(req);
    if (body === null) return badJson();
    if (typeof body.path !== 'string' || !body.path) return badRequest('No app path provided');
    if (!pathInAllowedRoots(body.path, ['/Applications', path.join(HOME, 'Applications')]))
      return badRequest('Only apps in /Applications can be uninstalled', 403);

    const paths = sanitizeStringArray(body.paths, MAX_BULK_PATHS);
    if (paths === null) return badRequest('paths must be a non-empty string array');

    // Trash unless asked otherwise, for the reason in the module note: an app
    // removed by mistake should be recoverable from Finder.
    const mode = body.mode === 'permanent' ? 'permanent' : 'trash';

    const result = await uninstall(path.resolve(body.path), paths, mode);
    if (!result) return badRequest('No app bundle at that path', 404);

    // An uninstall takes the bundle and its remnants under ~/Library/Caches,
    // ~/Library/Application Support and ~/Library/Containers - inside targets
    // the cleanup screen measures, and inside the orphan sweep. Both caches
    // now describe directories that are gone, and a stale orphan row sends the
    // Leftovers tab's Clean button at a path the scan no longer returns.
    if (result.outcome.succeeded.length > 0) scanJobs.pruneDeletedPaths(result.outcome.succeeded);
    invalidateSizeCaches();
    orphanCache.clear();

    return Response.json({
      success: result.outcome.failed.length === 0,
      app: result.app,
      mode,
      ...result.outcome,
    });
  });

  // ── Browser & system privacy ────────────────────────────────

  await router.post('/privacy-scan', async (req: Request) => {
    const waiting = awaitHomeGrant();
    if (waiting) return waiting;
    const body = await readJsonBody<{ refresh?: unknown }>(req);
    const refresh = body?.refresh === true;
    if (refresh) privacyScanCache.clear();
    else {
      const hit = privacyScanCache.get('privacy');
      if (hit) return Response.json({ ...hit, cached: true });
    }
    const payload = await coalesce('privacy-scan', async () => {
      const [items, running] = await Promise.all([
        scanPrivacyItemsAsync(),
        runningBrowsers(),
      ]);
      const kept = listKeptCookieRows();

      const keepDomains = kept.map(row => row.domain);

      const result: Record<string, unknown> = {
        success: true,
        items,
        // The browsers that are open right now. Their rows are shown disabled
        // rather than hidden: "quit Chrome to clear this" is information, and a
        // row that vanishes because an app is open is a bug report.
        running,
        keptDomains: keepDomains,
        keptCookieCount: previewKeptCookies(keepDomains),
        totalBytes: items.reduce((sum, item) => sum + item.sizeBytes, 0),
      };
      privacyScanCache.set('privacy', result);
      return result;
    });
    return Response.json(payload);
  });

  await router.post('/privacy-clean', async (req: Request) => {
    const body = await readJsonBody<{ ids: unknown }>(req);
    if (body === null) return badJson();

    const ids = sanitizeStringArray(body.ids, 200);
    if (ids === null) return badRequest('ids must be a non-empty string array');

    const kept = listKeptCookieRows();
    const outcome = await cleanPrivacyItems(ids, { keepDomains: kept.map(row => row.domain) });

    // The browser cache and service-worker directories this removes are the
    // same paths as the chrome-cache, chrome-sw and safari-cache targets, so
    // the cleanup screen's figures are now wrong by whatever was freed.
    invalidateSizeCaches();
    privacyScanCache.clear();

    let historyError: string | undefined;
    if (outcome.cleaned.length > 0) {
      historyError = await recordRemoval({
        source: 'privacy',
        mode: 'permanent',
        itemCount: outcome.cleaned.length,
        failedCount: outcome.errors.length,
        freedBytes: outcome.freedBytes,
      });
    }

    return Response.json({ success: outcome.errors.length === 0, historyError, ...outcome });
  });

  await router.post('/kept-cookies', async () => {
    const rows = listKeptCookieRows();
    const domains = rows.map(row => row.domain);
    return Response.json({ success: true, domains, keptCookieCount: previewKeptCookies(domains) });
  });

  await router.post('/keep-cookie', async (req: Request) => {
    const body = await readJsonBody<{ domain: unknown }>(req);
    if (body === null) return badJson();
    if (typeof body.domain !== 'string') return badRequest('No domain provided');

    // A pasted URL is the obvious input, so take the host out of one rather
    // than storing `https://github.com/` or `example.com:8443` as a domain.
    const cleaned = body.domain
      .trim()
      .toLowerCase()
      .replace(/^[a-z]+:\/\//, '')
      .replace(/\/.*$/, '')
      .replace(/:\d+$/, '')
      .replace(/^\.+|\.+$/g, '');

    if (!/^[a-z0-9.-]{3,255}$/.test(cleaned) || !cleaned.includes('.') || cleaned.includes('..'))
      return badRequest('That does not look like a domain');

    ensureKeptCookie(cleaned);
    privacyScanCache.clear();
    return Response.json({ success: true, domain: cleaned });
  });

  await router.post('/unkeep-cookie', async (req: Request) => {
    const body = await readJsonBody<{ domain: unknown }>(req);
    if (body === null) return badJson();
    if (typeof body.domain !== 'string' || !body.domain) return badRequest('No domain provided');

    const removed = deleteKeptCookie(body.domain.trim().toLowerCase());
    privacyScanCache.clear();

    return Response.json({ success: true, removed });
  });

  // ── Orphaned app data & leftover junk ───────────────────────

  /**
   * Caches, logs and saved state belonging to apps that are no longer
   * installed. Nothing rebuilds these, and nothing else in the app finds them:
   * Quick Clean works from a fixed list of paths, and this is by definition the
   * data of software that list never knew about.
   */
  await router.post('/orphaned-data', async (req: Request) => {
    let refresh = false;
    let stream = false;
    try {
      const text = await req.text();
      if (text.trim()) {
        const parsed = JSON.parse(text) as { refresh?: unknown, stream?: unknown };
        refresh = parsed?.refresh === true;
        stream = parsed?.stream === true;
      }
    }
    catch { /* empty or non-JSON body defaults to cached lookup */ }
    if (refresh) orphanCache.clear();
    const cached = orphanCache.get('orphans');
    if (cached) {
      if (stream) {
        return new Response(`${JSON.stringify({ success: true, ...cached, cached: true, complete: true })}\n`, {
          headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'private, no-store' },
        });
      }
      return Response.json({ success: true, ...cached, cached: true });
    }

    const formatOrphan = (item: Awaited<ReturnType<typeof findOrphanedAppData>>[number], protectedPaths: Set<string>) => ({
      path: item.path,
      displayPath: item.path.startsWith(`${HOME}/`) ? `~${item.path.slice(HOME.length)}` : item.path,
      name: path.basename(item.path),
      bundleId: item.bundleId,
      type: item.type,
      sizeBytes: item.sizeBytes,
      daysSinceModified: item.daysSinceModified,
      holdsUserData: item.holdsUserData,
      unmeasured: item.unmeasured === true,
      protected: protectedPaths.has(path.resolve(item.path)),
    });

    if (stream) {
      const encoder = new TextEncoder();
      const abortController = new AbortController();
      let closed = false;
      return new Response(new ReadableStream({
        async start(controller) {
          const send = (record: Record<string, unknown>) => {
            if (closed || abortController.signal.aborted) return;
            try {
              controller.enqueue(encoder.encode(`${JSON.stringify(record)}\n`));
            }
            catch {
              closed = true;
              abortController.abort();
            }
          };
          try {
            const protectedPaths = await protectedPathSet();
            let totalBytes = 0;
            const items = await findOrphanedAppData({
              signal: abortController.signal,
              onProgress: info => send({ progress: info }),
              onBatch: (batch) => {
                const formatted = batch.map(item => formatOrphan(item, protectedPaths));
                for (const row of formatted) totalBytes += row.sizeBytes;
                send({ batch: formatted, totalBytes });
              },
            });
            const rows = items.map(item => formatOrphan(item, protectedPaths));
            const payload = { items: rows, totalBytes: rows.reduce((sum, row) => sum + row.sizeBytes, 0) };
            if (!abortController.signal.aborted)
              orphanCache.set('orphans', payload);
            send({ success: true, ...payload, cached: false, complete: true });
          }
          catch (err) {
            send({ success: false, complete: true, error: err instanceof Error ? err.message : 'Scan failed' });
          }
          finally {
            if (!closed) {
              closed = true;
              try {
                controller.close();
              }
              catch {}
            }
          }
        },
        cancel() {
          closed = true;
          abortController.abort();
        },
      }), { headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'private, no-store' } });
    }

    const [items, protectedPaths] = await coalesce('orphaned-data', () => Promise.all([findOrphanedAppData(), protectedPathSet()]));
    const rows = items.map(item => formatOrphan(item, protectedPaths));
    const payload = {
      items: rows,
      totalBytes: rows.reduce((sum, row) => sum + row.sizeBytes, 0),
    };

    orphanCache.set('orphans', payload);
    return Response.json({ success: true, ...payload, cached: false });
  });

  await router.post('/clean-orphans', async (req: Request) => {
    const body = await readJsonBody<{ paths: unknown, mode?: unknown }>(req);
    if (body === null) return badJson();

    const requested = sanitizeStringArray(body.paths, MAX_BULK_PATHS);
    if (requested === null) return badRequest('paths must be a non-empty string array');

    // Only paths a scan actually produced. Without this the endpoint is
    // "delete anything you name" with an orphan-shaped door on it.
    const known = new Set((await findOrphanedAppData()).map(item => path.resolve(item.path)));
    const targets = requested.map(p => path.resolve(p)).filter(p => known.has(p));
    if (targets.length === 0) return badRequest('None of those paths are orphaned app data', 403);

    const mode = body.mode === 'permanent' ? 'permanent' : 'trash';
    const outcome = await bulkDelete(targets, mode, 'orphans');
    if (outcome.succeeded.length > 0) scanJobs.pruneDeletedPaths(outcome.succeeded);
    orphanCache.clear();
    // Orphan rows live under ~/Library/Caches and ~/Library/Application
    // Support, which the cleanup screen sizes as targets in their own right.
    invalidateSizeCaches();

    return Response.json({ success: outcome.failed.length === 0, mode, ...outcome });
  });

  /**
   * The small stuff: `.DS_Store` droppings and downloads that never finished.
   *
   * Neither is worth its own screen, and both have been sitting in
   * `packages/clean` with no caller since they were written.
   */
  await router.post('/junk-scan', async (req: Request) => {
    let refresh = false;
    try {
      const text = await req.text();
      if (text.trim()) {
        const parsed = JSON.parse(text) as { refresh?: unknown };
        refresh = parsed?.refresh === true;
      }
    }
    catch { /* empty or non-JSON body defaults to cached lookup */ }
    if (refresh) junkScanCache.clear();
    // Walks the whole home folder for .DS_Store files, several seconds on a
    // full disk, so the result is kept briefly and shared by overlapping calls.
    const hit = junkScanCache.get('junk');
    if (hit) return Response.json({ ...hit, cached: true });

    const generation = sizeCacheGeneration;
    const payload = await coalesce(`junk-scan:${generation}`, async () => {
      const [dsStore, incomplete] = await Promise.all([findDsStoreFiles(), findIncompleteDownloads()]);
      return {
        success: true,
        dsStoreCount: dsStore.count,
        incompleteDownloads: incomplete.map(file => ({
          path: file.path,
          name: file.name,
          sizeBytes: file.sizeBytes,
        })),
        incompleteBytes: incomplete.reduce((sum, file) => sum + file.sizeBytes, 0),
      };
    });

    if (generation === sizeCacheGeneration) junkScanCache.set('junk', payload);
    return Response.json(payload);
  });

  await router.post('/clean-ds-store', async () => {
    const result = await cleanDsStoreFiles();
    invalidateSizeCaches();
    return Response.json({ success: result.errors === 0, ...result });
  });

  await router.post('/clean-incomplete-downloads', async () => {
    const result = await cleanIncompleteDownloads();

    invalidateSizeCaches();
    privacyScanCache.clear();

    let historyError: string | undefined;
    if (result.removed > 0) {
      historyError = await recordRemoval({
        source: 'junk',
        mode: 'permanent',
        itemCount: result.removed,
        failedCount: 0,
        freedBytes: result.freedBytes,
      });
    }

    return Response.json({ success: true, historyError, ...result });
  });

  // ── Local APFS snapshots ────────────────────────────────────

  /**
   * The snapshots holding blocks that deleting files does not return.
   *
   * No total, on purpose. A snapshot's cost is the set of blocks only it
   * still references, which changes as soon as another is removed, and
   * neither `tmutil` nor `diskutil` reports it on current macOS — so the
   * response carries counts and APFS's own `purgeable` verdict and leaves
   * the number of bytes unstated. See the header of
   * `packages/clean/src/snapshots.ts`, and #33.
   */
  await router.post('/snapshots', async (req: Request) => {
    const body = await readJsonBody<{ refresh?: unknown }>(req);
    const refresh = body?.refresh === true;
    if (refresh) snapshotsCache.clear();
    else {
      const hit = snapshotsCache.get('snapshots');
      if (hit) return Response.json({ ...hit, cached: true });
    }

    const payload = await coalesce('snapshots', async () => {
      const scan = await listLocalSnapshots();
      const result: Record<string, unknown> = {
        success: !scan.unavailable,
        unavailable: scan.unavailable,
        reason: scan.reason,
        volumes: scan.volumes,
        snapshots: scan.snapshots.map(snapshot => ({
          name: snapshot.name,
          uuid: snapshot.uuid,
          volume: snapshot.volume,
          kind: snapshot.kind,
          date: snapshot.date,
          createdAt: snapshot.createdAt ? snapshot.createdAt.toISOString() : null,
          purgeable: snapshot.purgeable,
          limitingContainerShrink: snapshot.limitingContainerShrink,
          rootTo: snapshot.rootTo,
          revertTo: snapshot.revertTo,
          timeMachineManaged: snapshot.timeMachineManaged,
        })),
        deletable: scan.snapshots.filter(snapshot => snapshot.timeMachineManaged).length,
      };
      if (!scan.unavailable) snapshotsCache.set('snapshots', result);
      return result;
    });
    return Response.json(payload);
  });

  /**
   * Delete Time Machine local snapshots by date.
   *
   * The requested dates are intersected with a *fresh* scan's
   * `timeMachineManaged` set rather than trusted, which is the same shape as
   * `/remove-dead-startup` above: the page's list can be minutes old, macOS
   * expires snapshots on its own, and the one thing that must never happen
   * here is this app reaching for a snapshot the page did not actually offer.
   */
  await router.post('/delete-snapshots', async (req: Request) => {
    const limited = refuseInSandbox('maintenance');
    if (limited) return limited;
    const body = await readJsonBody<{ dates: unknown }>(req);
    if (body === null) return badJson();

    const requested = sanitizeStringArray(body.dates, 256);
    if (requested === null) return badRequest('dates must be a non-empty string array');

    const scan = await listLocalSnapshots();
    if (scan.unavailable) return badRequest(scan.reason || 'Local snapshots are unavailable here', 403);

    const managed = new Set(
      scan.snapshots.filter(snapshot => snapshot.timeMachineManaged).map(snapshot => snapshot.date),
    );
    const targets = requested.filter(date => managed.has(date));
    if (targets.length === 0)
      return badRequest('None of those are Time Machine snapshots this Mac still has', 403);

    const outcome = await deleteLocalSnapshots(targets);

    // Snapshots pin blocks, so removing them is exactly the case where every
    // cached size and the Disk Free figure are now wrong.
    invalidateSizeCaches();
    dashboardStatsCache.clear();
    snapshotsCache.clear();

    return Response.json({ success: outcome.failed.length === 0, ...outcome });
  });

  // ── Duplicate finder ────────────────────────────────────────

  let duplicateScanInFlight = false;

  await router.post('/duplicates-scan', async (req: Request) => {
    if (duplicateScanInFlight) {
      return Response.json(
        { success: false, error: 'A scan is already in progress' },
        { status: 409 },
      );
    }

    const body = await readJsonBody<{ path?: unknown, minSizeMB?: unknown, limit?: unknown, includeDependencies?: unknown }>(req);
    if (body === null) return badJson();

    let root = HOME;
    if (typeof body.path === 'string' && body.path) {
      const resolved = path.isAbsolute(body.path) ? path.resolve(body.path) : path.resolve(HOME, body.path);
      if (isAllowedScanRoot(resolved))
        root = resolved;
      else
        return badRequest('Scan root must be your home directory or an external volume', 403);
    }

    // Floor of 1 MB. Below it the answer is thousands of identical icon files
    // and lock files, which is true and completely useless.
    const minSizeMB = typeof body.minSizeMB === 'number' && body.minSizeMB >= 1 && body.minSizeMB <= 1_000_000
      ? body.minSizeMB
      : 1;
    const limit = typeof body.limit === 'number' && body.limit >= 10 && body.limit <= 1000
      ? Math.floor(body.limit)
      : 200;
    const includeDependencies = body.includeDependencies === true;

    // Longer than the large-file scan's budget: this one hashes as well as
    // walks, and the hashing is the point.
    const HARD_TIMEOUT_MS = 180_000;
    const WORKER_TIMEOUT_MS = 150_000;

    duplicateScanInFlight = true;
    try {
      const result = await runDuplicateScan(
        { roots: [root], minSizeBytes: Math.round(minSizeMB * 1024 * 1024), limit, timeoutMs: WORKER_TIMEOUT_MS, includeDependencies },
        HARD_TIMEOUT_MS,
        { path: body.path || '', minSizeMB, includeDependencies },
      );

      if (!result.success) {
        const rawError = result.error || 'Scan failed';
        const message = /exceeded/.test(rawError)
          ? `${rawError}. Narrow the search to one folder, or raise the minimum size.`
          : rawError;
        return Response.json({ success: false, error: message });
      }

      return Response.json({ ...result, success: true, root, minSizeMB });
    }
    catch (err: any) {
      const message = /exceeded/.test(err?.message ?? '')
        ? `${err.message}. Narrow the search to one folder, or raise the minimum size.`
        : err?.message || 'Scan failed';
      return Response.json({ success: false, error: message });
    }
    finally {
      duplicateScanInFlight = false;
    }
  });

  // ── Maintenance ─────────────────────────────────────────────

  await router.post('/maintenance-tasks', async () => {
    return Response.json({
      success: true,
      tasks: MAINTENANCE_TASKS.map(task => ({
        id: task.id,
        name: task.name,
        description: task.description,
        effect: task.effect,
        category: task.category,
        icon: task.icon,
        requiresSudo: task.requiresSudo,
        // Where the person has to run it themselves. Omitting it rendered
        // "the rest need undefined" on the Maintenance card, because the page
        // is prerendered and has no other way to learn whether the answer is
        // Terminal or an elevated PowerShell.
        elevationLabel: task.elevationLabel,
        // Sent so the UI can offer to copy it. These are the tasks the app
        // cannot run itself — see the note in packages/clean/src/maintenance.ts.
        command: task.requiresSudo ? task.command : undefined,
      })),
    });
  });

  await router.post('/run-maintenance', async (req: Request) => {
    const limited = refuseInSandbox('maintenance');
    if (limited) return limited;
    const body = await readJsonBody<{ id: unknown }>(req);
    if (body === null) return badJson();
    if (typeof body.id !== 'string' || !/^[a-z-]{1,32}$/.test(body.id))
      return badRequest('Unknown maintenance task');

    const result = await runMaintenanceTask(body.id);
    // Several tasks empty directories under ~/Library. One invariant is easier
    // to hold than a list of which ones: a route that deletes, invalidates.
    invalidateSizeCaches();
    return Response.json(result);
  });

  // ── Secure erase ────────────────────────────────────────────

  /**
   * Overwrite, then delete. The most destructive endpoint in the app, so it
   * runs the same allow-list as everything else and refuses anything the
   * shredder itself would not touch.
   */
  await router.post('/shred-paths', async (req: Request) => {
    const body = await readJsonBody<{ paths: unknown, passes?: unknown }>(req);
    if (body === null) return badJson();

    const paths = sanitizeStringArray(body.paths, 200);
    if (paths === null) return badRequest('paths must be a non-empty string array');

    const passes = typeof body.passes === 'number' && body.passes >= 1 && body.passes <= 3
      ? Math.floor(body.passes)
      : 1;

    const protectedPaths = await protectedPathSet();
    const blockedProtected = paths.filter(p => overlapsProtectedPath(path.resolve(p), protectedPaths));
    if (blockedProtected.length > 0) {
      return badRequest(
        `Protected path refused: ${blockedProtected.join(', ')}. Remove it from the protected list first.`,
        403,
      );
    }

    // The one action with no recovery at all: the bytes are overwritten, so
    // not even the git object store helps afterwards.
    const dispositions = await classifyByGit(paths);
    const trackedPaths = paths.filter(p => refusesDeletion(dispositions.get(p) ?? 'unknown'));
    if (trackedPaths.length > 0) {
      return badRequest(
        `Git tracks ${trackedPaths.length === 1 ? 'this path' : 'these paths'}: ${trackedPaths.join(', ')}. Shredding is unrecoverable.`,
        409,
      );
    }

    const outcome = shredPaths(paths, { passes });
    if (outcome.shredded.length > 0) scanJobs.pruneDeletedPaths(outcome.shredded);

    // Same ordering as /remove-extensions: the bytes are overwritten and
    // unlinked by now, so the invalidation cannot sit behind a failable write.
    invalidateSizeCaches();
    privacyScanCache.clear();

    let historyError: string | undefined;
    if (outcome.shredded.length > 0 || outcome.bytesOverwritten > 0) {
      historyError = await recordRemoval({
        source: 'shred',
        mode: 'permanent',
        itemCount: Math.max(1, outcome.shredded.length),
        failedCount: outcome.failed.length,
        freedBytes: Math.round(outcome.bytesOverwritten / passes),
      });
    }

    return Response.json({ success: outcome.failed.length === 0, historyError, passes, ...outcome });
  });

  // ── Scheduled cleaning ──────────────────────────────────────

  await router.post('/schedule', async () => {
    return Response.json({ success: true, ...await readSchedule() });
  });

  await router.post('/schedule-save', async (req: Request) => {
    const limited = refuseInSandbox('scheduledClean');
    if (limited) return limited;
    const body = await readJsonBody<{
      spec?: unknown
      targetIds?: unknown
      includePrivacy?: unknown
      emptyTrash?: unknown
    }>(req);
    if (body === null) return badJson();

    const spec = (typeof body.spec === 'object' && body.spec !== null ? body.spec : {}) as Record<string, unknown>;
    const targetIds = sanitizeStringArray(body.targetIds, 500) ?? [];

    const payload = await saveSchedule({
      spec: {
        enabled: spec.enabled === true,
        frequency: spec.frequency as 'daily' | 'weekly' | 'monthly',
        hour: Number(spec.hour),
        minute: Number(spec.minute),
        weekday: Number(spec.weekday),
        day: Number(spec.day),
      },
      targetIds,
      includePrivacy: body.includePrivacy === true,
      emptyTrash: body.emptyTrash === true,
    });

    return Response.json({ success: !payload.error, ...payload });
  });

  await router.post('/schedule-run', async () => {
    const limited = refuseInSandbox('scheduledClean');
    if (limited) return limited;
    const outcome = await runScheduledClean();
    // The widest delete in the app: every configured target, then privacy
    // items, .DS_Store droppings and the Trash. Tens of gigabytes can go, so
    // every measured size is suspect afterwards.
    invalidateSizeCaches();
    return Response.json({ success: outcome.errors.length === 0, ...outcome });
  });

  // ── VPN ──────────────────────────────────────────────────────

  await router.post('/vpn-status', async (req: Request) => {
    const body = await readJsonBody<{ refresh?: unknown }>(req);
    if (body?.refresh === true)
      invalidateVpnCache();
    const status = await readVpnStatus();
    const connection = await readManagedConnection(status.tunnels);
    const externalTunnel = status.tunnels.find(t =>
      t.localtunnelsRange && (!connection?.tunnel || t.name !== connection.tunnel.name),
    ) ?? null;
    return Response.json({
      success: true,
      ...status,
      identity: readManagedIdentity() ?? status.identity,
      connected: Boolean(connection?.tunnel),
      managedPid: connection?.pid ?? null,
      uptimeSeconds: connection?.uptimeSeconds ?? null,
      connection,
      externalTunnel,
      logTail: readTunnelLog(30),
      dnsPresets: Object.entries(DNS_LABELS).map(([id, label]) => ({ id, label })),
      latestRelease: VPN_CORE_RELEASE,
      needsRestore: !connection && hasPendingVpnRestore(),
      operation: vpnOperation(),
      restriction: sandboxLimit('vpn') || null,
      companionApp: findCompanionApp('vpn'),
    });
  });

  // The loopback agent has no cross-origin VPN clients. Web forms must not
  // be able to trigger the macOS authorization dialog.
  function checkVpnRequest(req: Request): Response | null {
    if (!isLoopbackJsonRequest(req))
      return badRequest('Invalid VPN request.', 403);
    return refuseInSandbox('vpn');
  }

  await router.post('/vpn-keygen', async (req: Request) => {
    const limited = checkVpnRequest(req);
    if (limited) return limited;
    const result = await generateVpnIdentity();
    return Response.json(result, { status: result.success ? 200 : 400 });
  });

  await router.post('/vpn-install', async (req: Request) => {
    const limited = checkVpnRequest(req);
    if (limited) return limited;
    const result = await runVpnOperation('install', async () => {
      if (await readManagedConnection())
        return { success: false, error: 'Disconnect before installing the VPN core.' };
      try {
        await installVpnCore();
        return { success: true };
      }
      catch (error) {
        return { success: false, error: error instanceof Error ? error.message : 'VPN setup failed.' };
      }
      finally {
        invalidateVpnCache();
      }
    });
    return Response.json(result, { status: result.success ? 200 : 400 });
  });

  await router.post('/vpn-connect', async (req: Request) => {
    const limited = checkVpnRequest(req);
    if (limited) return limited;
    const body = await readJsonBody<unknown>(req);
    if (body === null) return badJson();
    const result = await vpnConnect(body);
    return Response.json(result, { status: result.success ? 200 : 400 });
  });

  await router.post('/vpn-disconnect', async (req: Request) => {
    const limited = checkVpnRequest(req);
    if (limited) return limited;
    const result = await vpnDisconnect();
    return Response.json(result, { status: result.success ? 200 : 400 });
  });

  // ── Protection engines (zig-anti-virus & zig-waf) ─────────────

  await router.post('/protection-engines', async (req: Request) => {
    const body = await readJsonBody<{ refresh?: unknown }>(req);
    const status = await readProtectionEnginesStatus(body?.refresh === true);
    return Response.json({ success: true, ...status });
  });

  await router.post('/protection-host-audit', async (req: Request) => {
    if (!isLoopbackJsonRequest(req))
      return badRequest('Invalid security audit request.', 403);
    const outcome = await runHostSecurityAudit();
    if (!outcome.ok)
      return Response.json({ success: false, error: outcome.error }, { status: 400 });
    return Response.json({ success: true, report: outcome.report });
  });

  await router.post('/protection-malware-scan', async (req: Request) => {
    if (!isLoopbackJsonRequest(req))
      return badRequest('Invalid malware scan request.', 403);
    const body = await readJsonBody<{ path?: unknown, dbPath?: unknown, timeoutMs?: unknown }>(req);
    if (body === null) return badJson();
    const outcome = await runMalwareScan(
      typeof body.path === 'string' ? body.path : undefined,
      {
        dbPath: typeof body.dbPath === 'string' ? body.dbPath : undefined,
        timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined,
      },
    );
    if (!outcome.ok)
      return Response.json({ success: false, error: outcome.error }, { status: 400 });
    return Response.json({ success: true, report: outcome.report });
  });

  await router.post('/protection-waf-check', async (req: Request) => {
    if (!isLoopbackJsonRequest(req))
      return badRequest('Invalid WAF check request.', 403);
    const body = await readJsonBody<{
      configPath?: unknown
      inlineRules?: unknown
      method?: unknown
      uri?: unknown
      body?: unknown
    }>(req);
    if (body === null) return badJson();
    const outcome = await runWafCheck({
      configPath: typeof body.configPath === 'string' ? body.configPath : undefined,
      inlineRules: typeof body.inlineRules === 'string' ? body.inlineRules : undefined,
      method: typeof body.method === 'string' ? body.method : undefined,
      uri: typeof body.uri === 'string' ? body.uri : undefined,
      body: typeof body.body === 'string' ? body.body : undefined,
    });
    if (!outcome.ok)
      return Response.json({ success: false, error: outcome.error }, { status: 400 });
    return Response.json({ success: true, report: outcome.report });
  });

  await router.post('/protection-open-app', async (req: Request) => {
    if (!isLoopbackJsonRequest(req))
      return badRequest('Invalid companion app request.', 403);
    const body = await readJsonBody<{ app?: unknown }>(req);
    if (body === null || (body.app !== 'guardian' && body.app !== 'vpn'))
      return badRequest('Unknown companion app.', 400);
    const result = await openCompanionApp(body.app);
    return Response.json({ success: result.ok, ...result });
  });
}
