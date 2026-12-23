/**
 * The HTTP server inside the packaged macOS app.
 *
 * `buddy serve` is the right production entrypoint for the deployed marketing
 * site, and this app uses it there. It is the wrong one *inside a .app*: it
 * needs the project tree and `node_modules` on disk (392 MB), and it resolves
 * views through STX at request time. A shipped desktop app has neither.
 *
 * So the bundle carries two things instead:
 *   - the prerendered UI from `buddy build:views` (8 MB of HTML/CSS/JS), and
 *   - this file, compiled by `bun build --compile` into one binary.
 *
 * The route table is not redeclared here. `routes/api.ts` is imported and
 * handed a collector that records what it registers, so the desktop build and
 * `buddy dev` serve byte-identical handlers and cannot drift.
 */

import type { Router } from '@stacksjs/bun-router'
import { capabilities, HOME, HOME_GRANTED, SANDBOXED } from '@system-cleaner/core'
import { Database } from 'bun:sqlite'
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import process from 'node:process'
import registerApiRoutes from '../../routes/api'
import { cancelAllScans, runDiskScan, scanJobs, scanProgress } from '../Workers/scan-pool'
import { closeDesktopActivity, finishActivity, recoverInterruptedActivity, startDesktopActivity, startScheduledActivity, trackActivity, trimActivity } from '../Support/Activity/history'
import { captureBugHQError, startBugHQSession } from '../Support/BugHQ/client'
import { parseParentPid, startParentWatchdog } from '../Support/Runtime/instance-lock'
import { createAgentSession, isLoopbackHost } from '../Support/Runtime/agent-session'
import type { AgentSessionValues } from '../Support/Runtime/agent-session'
import { createStartupWarmup } from '../Support/Runtime/startup-warmup'
import type { StartupWarmupController, WarmupSnapshot } from '../Support/Runtime/startup-warmup'
import { quarantineDatabase, salvageDatabase } from '../Support/Database/recovery'

type RouteHandler = (req: Request) => Response | Promise<Response>

const routes = new Map<string, RouteHandler>()

function record(method: string, routePath: string, handler: RouteHandler): void {
  const normalized = routePath.startsWith('/') ? routePath : `/${routePath}`
  routes.set(`${method} /api${normalized}`, method === 'POST' ? trackActivity(normalized.slice(1), handler) : handler)
}

/**
 * The subset of `@stacksjs/bun-router` that `routes/api.ts` actually calls.
 *
 * Registering against the real Router would drag its file-based discovery
 * (and the project tree it walks) into the compiled binary. The cast is the
 * honest shape of that trade: this object is a Router only as far as the route
 * file is concerned, and TypeScript still checks the handlers themselves.
 */
const collector = {
  get: async (p: string, h: RouteHandler) => record('GET', p, h),
  post: async (p: string, h: RouteHandler) => record('POST', p, h),
} as unknown as Router

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
}

/**
 * Resolve a request path to a file inside the web root.
 *
 * The static build writes `app/disk.html`, while the rail links to
 * `/app/disk` — so a bare path is tried as `.html` and as `index.html`
 * before giving up.
 */
function resolveStaticFile(webRoot: string, urlPath: string): string | null {
  let decoded: string
  try {
    decoded = decodeURIComponent(urlPath)
  }
  catch {
    return null
  }
  const cleaned = decoded.replace(/\/+$/, '') || '/index'

  const candidates = cleaned === '/index'
    ? ['index.html']
    : [
        `${cleaned}.html`,
        `${cleaned}/index.html`,
        cleaned,
      ]

  for (const candidate of candidates) {
    const full = path.resolve(webRoot, `.${candidate.startsWith('/') ? candidate : `/${candidate}`}`)

    // Containment check. Without it, `/../../etc/passwd` would resolve out of
    // the bundle — the server is bound to loopback, but a page rendered in the
    // webview is still reachable by anything running as this user.
    if (full !== webRoot && !full.startsWith(`${webRoot}${path.sep}`))
      continue

    try {
      if (fs.statSync(full).isFile())
        return full
    }
    catch {
      // Try the next candidate.
    }
  }

  return null
}

/**
 * Create the application tables if they are not there yet.
 *
 * The bundle carries `database/migrations/` verbatim rather than a snapshot of
 * the schema, so the tables the packaged app creates are the ones
 * `buddy migrate:regenerate` derived from `app/Models/` — there is no second
 * definition to keep in step. Every generated statement is
 * `CREATE ... IF NOT EXISTS`, which makes running them on every launch both
 * safe and the simplest possible first-run story.
 */
function isSqliteCorruptionError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err)
  const code = (err as { code?: string } | null)?.code ?? ''
  return /SQLITE_CORRUPT|SQLITE_NOTADB|database disk image is malformed|file is not a database/i.test(`${code} ${message}`)
}

function applyMigrations(databasePath: string, migrationsDir: string, files: string[]): void {
  const db = new Database(databasePath)
  try {
    db.run('PRAGMA journal_mode = WAL')
    db.run('PRAGMA synchronous = NORMAL')
    db.run('PRAGMA busy_timeout = 5000')
    for (const file of files)
      db.run(fs.readFileSync(path.join(migrationsDir, file), 'utf8'))

    // Idempotent column upgrades for existing user databases created before a
    // new preference column was added (SQLite has no ADD COLUMN IF NOT EXISTS).
    try {
      const cols = db.query('PRAGMA table_info("app_preferences")').all() as Array<{ name: string }>
      if (cols.length > 0 && !cols.some(c => c.name === 'share_bug_reports'))
        db.run('ALTER TABLE "app_preferences" ADD COLUMN "share_bug_reports" INTEGER default 0')
      if (cols.length > 0 && !cols.some(c => c.name === 'history_days'))
        db.run('ALTER TABLE "app_preferences" ADD COLUMN "history_days" INTEGER default 0')
      // The timeline and the retention sweep both go by date.
      if (db.query('SELECT 1 FROM sqlite_master WHERE type = \'table\' AND name = \'activity_events\'').get())
        db.run('CREATE INDEX IF NOT EXISTS "activity_events_started_at" ON "activity_events" ("started_at")')
    }
    catch { /* Best-effort upgrade for existing databases */ }
  }
  finally {
    db.close()
  }
}

export function ensureSchema(databasePath: string, migrationsDir: string): void {
  fs.mkdirSync(path.dirname(databasePath), { recursive: true })

  let files: string[]
  try {
    files = fs.readdirSync(migrationsDir).filter(name => name.endsWith('.sql')).sort()
  }
  catch {
    // A bundle without migrations is a packaging bug, but refusing to start
    // would strand the user with a window that never opens. The endpoints that
    // need a table will report their own error instead.
    return
  }

  try {
    applyMigrations(databasePath, migrationsDir, files)
  }
  catch (err) {
    if (!isSqliteCorruptionError(err)) throw err
    // Move the damaged database aside and rebuild a clean schema so the app
    // still launches instead of crashing permanently on startup, then carry
    // over whatever can still be read.
    const damagedPath = quarantineDatabase(databasePath)
    applyMigrations(databasePath, migrationsDir, files)
    salvageDatabase(damagedPath, databasePath)
  }
}

export interface AgentServerOptions {
  /** Directory holding the output of `buddy build:views`. */
  webRoot: string
  /** 0 asks the OS for a free port, which is what the launcher wants. */
  port?: number
  /** Loopback only. Exposing this on 0.0.0.0 would publish the control plane. */
  hostname?: string
  /** Set by the launcher. Without it, as when run by hand, any local caller is served. */
  session?: AgentSessionValues
  /** Startup prefetch & file-indexing coordinator surfaced on `GET /__warmup`. */
  warmup?: StartupWarmupController
  /** Invoked once after the first `/__health` check responds so warmup never delays launcher handoff. */
  onFirstHealth?: () => void
}

export async function startAgentServer(options: AgentServerOptions) {
  const webRoot = path.resolve(options.webRoot)

  // Everything in `routes/api.ts` is gated on this. The desktop build *is* a
  // production build, so the APP_ENV heuristic would otherwise refuse to
  // register the very routes the app exists to serve.
  process.env.SYSTEM_CLEANER_AGENT = '1'

  await registerApiRoutes(collector)

  // Hash `/_stx/generated.css` once at startup so HTML views reference it with
  // a version query string (`/_stx/generated.css?v=<hash>`) and the server can
  // send `immutable` caching. STX's client router re-appends that `<link>` on
  // every SPA navigation; without immutable caching, WebKit detaches the
  // stylesheet and re-fetches 189 KB of icon rules on every click, dropping
  // every icon whenever the agent is busy. The version hash still busts cache
  // cleanly across app self-updates on the same remembered loopback port.
  let generatedCssHash = ''
  try {
    const genPath = path.join(webRoot, '_stx', 'generated.css')
    if (fs.existsSync(genPath)) {
      generatedCssHash = crypto
        .createHash('sha256')
        .update(fs.readFileSync(genPath))
        .digest('hex')
        .slice(0, 12)
    }
  }
  catch { /* Best-effort; falls back to unversioned no-cache. */ }
  const generatedCssHref = generatedCssHash ? `/_stx/generated.css?v=${generatedCssHash}` : ''
  const htmlCache = new Map<string, { mtimeMs: number, html: string, etag: string }>()
  const securityHeaders = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'Cross-Origin-Resource-Policy': 'same-origin',
  } as const
  // STX evaluates bindings and puts scripts in the page, so inline code and
  // eval have to stay. What this stops is a page loading anything from, or
  // sending anything to, somewhere else, and being framed by another site.
  const pageHeaders = {
    ...securityHeaders,
    'Content-Security-Policy': [
      `default-src 'self'`,
      `script-src 'self' 'unsafe-inline' 'unsafe-eval'`,
      `style-src 'self' 'unsafe-inline'`,
      `img-src 'self' data: blob:`,
      `font-src 'self' data:`,
      `connect-src 'self' ws://127.0.0.1:* ws://localhost:*`,
      `object-src 'none'`,
      `base-uri 'none'`,
      `form-action 'self'`,
      `frame-ancestors 'none'`,
    ].join('; '),
  } as const
  const session = options.session ? createAgentSession(options.session) : null

  // A function, not one shared Response: a body can be sent once, so a single
  // instance answered the first miss with a 404 and every later one with a
  // 500 when Bun found its body already consumed.
  const notFound = (): Response => new Response('Not found', { status: 404 })
  const idleWarmupSnapshot: WarmupSnapshot = {
    percent: 100,
    label: 'Workspace ready',
    completed: 0,
    total: 0,
    essentialDone: true,
    done: true,
    indexedFiles: 0,
    tasks: [],
  }
  let splashReady = false
  let healthNotified = false
  let focusSeq = 0
  const focusSubscribers = new Set<(seq: number) => void>()

  // A port that is asked for and refused is not fatal — see `runAgent` for why
  // the launcher asks for one at all. Anything else is a real failure and is
  // rethrown, because an agent that cannot bind has nothing to serve.
  const listen = (port: number) => Bun.serve({
    port,
    hostname: options.hostname ?? '127.0.0.1',
    idleTimeout: 255,

    error(err) {
      void captureBugHQError({
        type: err instanceof Error ? err.name : 'ServerError',
        message: err instanceof Error ? err.message : String(err),
        stack: err instanceof Error ? err.stack : undefined,
        source: 'agent',
      }).catch(() => {})
      return Response.json(
        { success: false, error: err instanceof Error ? err.message : 'Internal server error' },
        { status: 500 },
      )
    },

    async fetch(req) {
      let url: URL
      try {
        url = new URL(req.url)
      }
      catch {
        return new Response('Bad request', { status: 400 })
      }

      // A page on some other site can have its own name resolve to 127.0.0.1.
      // Its requests then arrive here looking same-origin; the name they were
      // sent to is what gives them away.
      if (!isLoopbackHost(url))
        return Response.json({ success: false, error: 'Unknown host' }, { status: 403 })

      if (url.pathname === '/__health') {
        if (!healthNotified) {
          healthNotified = true
          if (options.onFirstHealth)
            setTimeout(options.onFirstHealth, 60)
        }
        return new Response('ok')
      }

      if (url.pathname === '/__splash-ready') {
        if (req.method === 'POST') {
          const origin = req.headers.get('origin')
          const fetchSite = req.headers.get('sec-fetch-site')?.toLowerCase()
          if ((origin && origin !== url.origin) || fetchSite === 'cross-site')
            return Response.json({ success: false, error: 'Cross-origin request rejected' }, { status: 403 })
          if (session && !session.allows(req, url))
            return Response.json({ success: false, error: 'Unauthorized' }, { status: 401 })
          splashReady = true
          return new Response(null, { status: 204, headers: securityHeaders })
        }
        return Response.json({ ready: splashReady }, {
          headers: { ...securityHeaders, 'Cache-Control': 'no-store' },
        })
      }

      if (url.pathname === '/__warmup') {
        const origin = req.headers.get('origin')
        const headers: Record<string, string> = {
          ...securityHeaders,
          'Cache-Control': 'no-store',
        }
        // The frameless launch splash loads from a local `file://` document,
        // whose fetch Origin is the literal string `"null"`. Allow only that
        // loopback read for non-sensitive warmup progress metadata.
        if (origin === 'null') {
          headers['Access-Control-Allow-Origin'] = 'null'
          headers['Cross-Origin-Resource-Policy'] = 'cross-origin'
          headers.Vary = 'Origin'
        }
        return Response.json(options.warmup ? options.warmup.snapshot() : idleWarmupSnapshot, { headers })
      }

      if (url.pathname === '/__focus') {
        if (req.method === 'POST') {
          const origin = req.headers.get('origin')
          const fetchSite = req.headers.get('sec-fetch-site')?.toLowerCase()
          if ((origin && origin !== url.origin) || fetchSite === 'cross-site')
            return Response.json({ success: false, error: 'Cross-origin request rejected' }, { status: 403 })
          focusSeq += 1
          for (const notify of focusSubscribers)
            notify(focusSeq)
          return Response.json({ success: true, seq: focusSeq, listeners: focusSubscribers.size }, {
            headers: { ...securityHeaders, 'Cache-Control': 'no-store' },
          })
        }
        if (session && !session.allows(req, url))
          return Response.json({ success: false, error: 'Unauthorized' }, { status: 401 })
        if (req.headers.get('accept')?.includes('text/event-stream')) {
          const encoder = new TextEncoder()
          let cleanup = () => {}
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              const send = (seq: number) => {
                try {
                  controller.enqueue(encoder.encode(`event: focus\ndata: ${seq}\n\n`))
                }
                catch {
                  cleanup()
                }
              }
              cleanup = () => {
                focusSubscribers.delete(send)
                try { controller.close() }
                catch {}
              }
              focusSubscribers.add(send)
              controller.enqueue(encoder.encode(': connected\n\n'))
              req.signal.addEventListener('abort', cleanup, { once: true })
            },
            cancel() {
              cleanup()
            },
          })
          return new Response(stream, {
            headers: {
              ...securityHeaders,
              'Content-Type': 'text/event-stream; charset=utf-8',
              'Cache-Control': 'no-store',
              'Connection': 'keep-alive',
            },
          })
        }
        return Response.json({ seq: focusSeq }, {
          headers: { ...securityHeaders, 'Cache-Control': 'no-store' },
        })
      }

      // An agent started by hand has no session to check, and no page at `/`.
      if (!session && url.pathname === '/' && url.searchParams.has('session')) {
        return new Response(null, {
          status: 302,
          headers: {
            'Location': new URL('/app', url).href,
            'Set-Cookie': 'sc_splash=1; Path=/app; SameSite=Lax',
          },
        })
      }
      const opened = session?.open(req, url)
      if (opened) {
        if (url.pathname === '/' && opened.status === 302)
          opened.headers.append('Set-Cookie', 'sc_splash=1; Path=/app; SameSite=Lax')
        return opened
      }

      if (url.pathname.startsWith('/api/')) {
        // Reject cross-origin requests from arbitrary web pages trying to reach
        // the static loopback port.
        const origin = req.headers.get('origin')
        const fetchSite = req.headers.get('sec-fetch-site')?.toLowerCase()
        if ((origin && origin !== url.origin) || fetchSite === 'cross-site')
          return Response.json({ success: false, error: 'Cross-origin API request rejected' }, { status: 403 })
        if (session && !session.allows(req, url))
          return Response.json({ success: false, error: 'This window is no longer connected. Quit SystemCleaner and open it again.' }, { status: 401 })

        const handler = routes.get(`${req.method} ${url.pathname}`)
        if (!handler)
          return Response.json({ success: false, error: 'Unknown endpoint' }, { status: 404 })
        try {
          return await handler(req)
        }
        catch (err) {
          void captureBugHQError({
            type: err instanceof Error ? err.name : 'Error',
            message: err instanceof Error ? err.message : String(err),
            stack: err instanceof Error ? err.stack : undefined,
            source: 'agent',
            route: url.pathname,
          }).catch(() => {})
          return Response.json(
            { success: false, error: err instanceof Error ? err.message : 'Internal error' },
            { status: 500 },
          )
        }
      }

      const file = resolveStaticFile(webRoot, url.pathname)
      if (!file)
        return notFound()

      const ext = path.extname(file).toLowerCase()
      const contentType = MIME[ext] ?? 'application/octet-stream'

      // Versioned generated CSS + content-hashed STX chunks/scripts/styles are
      // immutable for this bundle version.
      const isImmutableAsset = (
        (url.pathname === '/_stx/generated.css' && generatedCssHash !== '' && url.searchParams.get('v') === generatedCssHash)
        || /^\/_stx\/[\w-]+\.[a-f0-9]{8}\.(?:js|css)$/.test(url.pathname)
        || /\.stx-[a-f0-9]{8,}\.(?:js|css|ico)$/.test(url.pathname)
      )

      let etag = ''
      let fileMtimeMs = 0
      try {
        const st = fs.statSync(file)
        fileMtimeMs = Math.trunc(st.mtimeMs)
        etag = `W/"${st.size.toString(16)}-${fileMtimeMs.toString(16)}${ext === '.html' && generatedCssHash ? `-${generatedCssHash}` : ''}"`
      }
      catch { /* best-effort ETag */ }

      const ifNoneMatch = req.headers.get('if-none-match')
      if (etag && ifNoneMatch && ifNoneMatch === etag) {
        return new Response(null, {
          status: 304,
          headers: {
            ...securityHeaders,
            'ETag': etag,
            'Cache-Control': isImmutableAsset
              ? 'private, max-age=31536000, immutable'
              : 'no-cache',
          },
        })
      }

      if (ext === '.html' && generatedCssHref) {
        let entry = htmlCache.get(file)
        if (!entry || entry.mtimeMs !== fileMtimeMs) {
          let rawHtml: string
          try {
            rawHtml = fs.readFileSync(file, 'utf8')
          }
          catch {
            return notFound()
          }
          const html = rawHtml
            .replaceAll('href="/_stx/generated.css"', `href="${generatedCssHref}"`)
            .replaceAll("href='/_stx/generated.css'", `href='${generatedCssHref}'`)
          entry = { mtimeMs: fileMtimeMs, html, etag }
          htmlCache.set(file, entry)
        }
        return new Response(entry.html, {
          headers: {
            ...pageHeaders,
            'Content-Type': contentType,
            'Cache-Control': 'no-cache',
            ...(entry.etag ? { ETag: entry.etag } : {}),
          },
        })
      }

      return new Response(Bun.file(file), {
        headers: {
          ...(ext === '.html' ? pageHeaders : securityHeaders),
          'Content-Type': contentType,
          'Cache-Control': isImmutableAsset
            ? 'private, max-age=31536000, immutable'
            : 'no-cache',
          ...(etag ? { ETag: etag } : {}),
        },
      })
    },
  })

  const wanted = options.port ?? 0
  try {
    return listen(wanted)
  }
  catch (err) {
    // Someone else has it — another copy of the app, or whatever happened to
    // take the number since the last launch. Falling back to a fresh port
    // costs the page its stored preferences and is still far better than
    // refusing to start.
    if (wanted !== 0 && (err as NodeJS.ErrnoException)?.code === 'EADDRINUSE')
      return listen(0)
    throw err
  }
}

/**
 * Start the agent and block, reading its configuration from the environment.
 *
 * A function rather than top-level code because the shipped app compiles one
 * executable, not three: `SystemCleaner agent` calls this. Sixty megabytes of
 * that binary is the Bun runtime, and shipping a copy per entrypoint cost more
 * than everything else in the bundle combined.
 *
 * `bun app/Desktop/server.ts` still runs it directly against a local `dist/`.
 */
let processGuardsInstalled = false

function installProcessErrorGuards(): void {
  if (processGuardsInstalled) return
  processGuardsInstalled = true
  process.on('unhandledRejection', (reason) => {
    const err = reason instanceof Error ? reason : new Error(String(reason))
    void captureBugHQError({
      type: err.name || 'UnhandledRejection',
      message: err.message,
      stack: err.stack,
      source: 'agent',
    }).catch(() => {})
  })
  process.on('uncaughtException', (err) => {
    void captureBugHQError({
      type: err.name || 'UncaughtException',
      message: err.message,
      stack: err.stack,
      source: 'agent',
    }).catch(() => {})
  })
}

export async function runAgent(): Promise<void> {
  installProcessErrorGuards()

  const webRoot = process.env.SYSTEM_CLEANER_WEB_ROOT
    ?? path.resolve(path.dirname(process.execPath), '../Resources/web')

  const migrationsDir = process.env.SYSTEM_CLEANER_MIGRATIONS
    ?? path.resolve(path.dirname(process.execPath), '../Resources/migrations')
  if (process.env.DB_DATABASE_PATH)
    ensureSchema(process.env.DB_DATABASE_PATH, migrationsDir)

  // The scheduled clean runs through this same binary, invoked by the launch
  // agent that `app/Support/Cleanup/schedule.ts` writes. It does the work and
  // exits without ever opening a socket: launchd wakes it at 3am, when there
  // is no window to serve and nothing to serve it to.
  if (process.argv.includes('--run-schedule')) {
    const { runScheduledClean } = await import('../Support/Cleanup/schedule')
    const activityId = await startScheduledActivity()
    try {
      const outcome = await runScheduledClean()
      await finishActivity(activityId, outcome.errors.length ? (outcome.freedBytes > 0 ? 'partial' : 'failed') : 'completed')
      // stdout is the launch agent's log file, which is the only place anyone
      // will look to find out whether last night's clean ran.
      await Bun.write(Bun.stdout, `${outcome.ranAt} cleaned ${outcome.targets} item(s), freed ${outcome.freedFormatted}${outcome.errors.length > 0 ? `, ${outcome.errors.length} error(s): ${outcome.errors.slice(0, 3).join('; ')}` : ''}\n`)
      process.exit(0)
    }
    catch (err) {
      await finishActivity(activityId, 'failed')
      await Bun.write(Bun.stdout, `${new Date().toISOString()} scheduled clean failed: ${err instanceof Error ? err.message : String(err)}\n`)
      process.exit(1)
    }
  }

  // Deliberately not `PORT`: that name is already the frontend port in
  // `config/ports.ts`, and setting it to 0 makes the config validator complain
  // about a value it was never meant to see.
  //
  // The launcher passes the port this app used last time, and 0 — ask the OS —
  // only on a first run or when that one is taken. That matters more than it
  // looks: the page's origin is `http://127.0.0.1:<port>`, so a port that
  // changes every launch is an origin that changes every launch, and every
  // preference the app keeps in `localStorage` is wiped by starting it. The
  // colour mode was the visible half of that; the Settings window's switches
  // are the rest.
  const secret = process.env.SYSTEM_CLEANER_SESSION_SECRET
  const code = process.env.SYSTEM_CLEANER_SESSION_CODE
  // Out of the environment before anything is spawned with a copy of it.
  delete process.env.SYSTEM_CLEANER_SESSION_SECRET
  delete process.env.SYSTEM_CLEANER_SESSION_CODE

  const warmup = buildStartupWarmup()
  let warmupStarted = false
  const startWarmupOnce = (): void => {
    if (warmupStarted) return
    warmupStarted = true
    void warmup.start()
  }
  const server = await startAgentServer({
    webRoot,
    port: Number(process.env.SYSTEM_CLEANER_PORT ?? 0),
    session: secret ? { secret, code } : undefined,
    warmup,
    onFirstHealth: startWarmupOnce,
  })

  await recoverInterruptedActivity()
  trimActivity()
  const activityId = process.env.SYSTEM_CLEANER_DESKTOP_SESSION === '1' ? await startDesktopActivity() : undefined
  let stopping = false
  let stopWatchdog: () => void = () => {}
  const shutdownAgent = (): void => {
    if (stopping) return
    stopping = true
    stopWatchdog()
    // Release the remembered address before the replacement launcher starts.
    void server.stop(true)
    const cancelWithTimeout = Promise.race([
      cancelAllScans().catch(() => {}),
      Bun.sleep(1500),
    ])
    void cancelWithTimeout.finally(async () => {
      try { await closeDesktopActivity(activityId) }
      catch {}
      process.exit(0)
    })
  }
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const)
    process.on(signal, shutdownAgent)

  const parentPid = parseParentPid(process.env.SYSTEM_CLEANER_PARENT_PID)
  if (parentPid !== null && parentPid !== process.pid)
    stopWatchdog = startParentWatchdog(parentPid, shutdownAgent)

  // The launcher reads this line to learn which port the OS handed out.
  // Flush before warming the first screen so heavy scans never delay startup.
  await Bun.write(Bun.stdout, `system-cleaner-agent listening on ${server.url.origin}\n`)

  void startBugHQSession().catch(() => {})
  // Fallback if the agent is started manually without a launcher health check.
  setTimeout(startWarmupOnce, 600)
}

async function warmEndpoint(endpoint: string, body: Record<string, unknown> = {}): Promise<void> {
  const handler = routes.get(`POST ${endpoint}`)
  if (!handler) return
  try {
    const response = await handler(new Request(`http://127.0.0.1${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }))
    await response.arrayBuffer().catch(() => {})
  }
  catch { /* Warmup is best-effort and must never fail agent startup. */ }
}

/**
 * Prefetch initial screen caches and kick off a low-priority home-folder file
 * index while the splash screen is up.
 *
 * Wave 1 (`essential`) warms the lightweight reads behind Overview, Quick
 * Clean, Applications, Startup Items, and Extensions so the first screens
 * render from memory instead of cold spinners.
 *
 * Wave 2 (`background`) measures reclaimable caches and starts a depth-4 home
 * folder file index in the isolated scanner worker. Disk Usage attaches
 * straight to that live or completed sunburst, and any user-triggered custom
 * scan preempts it via `scanJobs.cancelStartupScans()`.
 *
 * Nothing here touches browser profiles, Photos, or TCC-gated folders, and
 * nothing reaches the network.
 */
function buildStartupWarmup(): StartupWarmupController {
  return createStartupWarmup(
    [
      {
        id: 'system',
        label: 'Reading system health & storage…',
        phase: 'essential',
        run: async () => {
          await Promise.all([
            warmEndpoint('/api/dashboard-stats'),
            warmEndpoint('/api/system-disk-info'),
            warmEndpoint('/api/user-profile'),
          ])
        },
      },
      {
        id: 'cleanup',
        label: 'Indexing cache & cleanup targets…',
        phase: 'essential',
        run: async () => {
          await warmEndpoint('/api/cleanup-targets')
        },
      },
      {
        id: 'apps',
        label: 'Indexing apps & startup items…',
        phase: 'essential',
        run: async () => {
          await Promise.all([
            warmEndpoint('/api/installed-apps'),
            warmEndpoint('/api/startup-items'),
            warmEndpoint('/api/extensions-list'),
          ])
        },
      },
      {
        id: 'safe-to-clean',
        label: 'Measuring reclaimable caches…',
        phase: 'background',
        run: async () => {
          if (SANDBOXED && !HOME_GRANTED) return
          await warmEndpoint('/api/safe-to-clean')
        },
      },
      {
        id: 'disk-index',
        label: 'Indexing home folder files…',
        phase: 'background',
        run: async () => {
          if (process.env.SYSTEM_CLEANER_WARM_INDEX !== '1') return
          if (!capabilities.diskScan || (SANDBOXED && !HOME_GRANTED)) return
          if (scanJobs.status('tree')) return
          await runDiskScan(
            { home: HOME, maxDepth: 4, timeoutMs: 35_000 },
            45_000,
            { path: '', maxDepth: 4, backgroundRefresh: true, startupIndex: true },
          )
        },
      },
      {
        id: 'updates',
        label: 'Checking cached updates…',
        phase: 'background',
        run: async () => {
          await warmEndpoint('/api/updates-summary')
        },
      },
    ],
    {
      backgroundDelayMs: 500,
      readIndexedFiles: () => {
        const active = scanProgress()
        if (active?.kind === 'tree') return active.scanned
        const last = scanJobs.lastResult('tree')
        return typeof last?.result?.scanned === 'number' ? last.result.scanned : 0
      },
    },
  )
}

if (import.meta.main)
  // eslint-disable-next-line ts/no-top-level-await
  await runAgent()
