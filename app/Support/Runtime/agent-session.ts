/**
 * Who may talk to the local agent.
 *
 * It listens on loopback, which keeps other machines out and nothing else:
 * every account on this Mac can reach the port, and so can a web page whose
 * domain has been pointed at 127.0.0.1. The endpoints behind it delete files.
 *
 * So the window has to prove it is the app's own. The launcher makes two
 * values. The secret goes to the agent in its environment and to the window in
 * a cookie, and appears nowhere else. The code is what gets the window that
 * cookie: it travels in the address the window is opened on, which other
 * accounts can read in the process list, so it works once.
 */
import * as crypto from 'node:crypto'

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]'])

/** True when the request was addressed to loopback by one of its own names. */
export function isLoopbackHost(url: URL): boolean {
  return LOOPBACK_HOSTS.has(url.hostname)
}

export interface AgentSessionValues {
  secret: string
  /** Absent once a window has been opened, so a restarted agent accepts none. */
  code?: string
}

export function newSessionValues(): Required<AgentSessionValues> {
  const value = () => crypto.randomBytes(24).toString('hex')
  return { secret: value(), code: value() }
}

export interface AgentSession {
  /** Whether this request carries the window's cookie. */
  allows: (req: Request, url: URL) => boolean
  /** Answers an address that carries a code, or null when it has none. */
  open: (req: Request, url: URL) => Response | null
}

/**
 * Cookies ignore the port, so its number is in the name: two copies of the app
 * would otherwise overwrite each other's.
 */
function cookieName(url: URL): string {
  return `system_cleaner_${url.port}`
}

export function createAgentSession(values: AgentSessionValues): AgentSession {
  let code = values.code || null

  const allows = (req: Request, url: URL): boolean =>
    (req.headers.get('cookie') ?? '').split(';').some(pair => pair.trim() === `${cookieName(url)}=${values.secret}`)

  return {
    allows,
    open(req, url) {
      const offered = url.searchParams.get('session')
      if (offered === null) return null

      const accepted = code !== null && offered === code
      if (!accepted && !allows(req, url))
        return new Response('This window has expired. Quit SystemCleaner and open it again.', { status: 403 })

      // The App Store edition's window opens on the site root (see
      // `craftBackend` in launcher.ts); the app lives under /app.
      const target = new URL(url)
      target.searchParams.delete('session')
      if (target.pathname === '/') target.pathname = '/app'

      const headers = new Headers({ 'Location': `${target.pathname}${target.search}`, 'Cache-Control': 'no-store' })
      if (accepted) {
        code = null
        headers.set('Set-Cookie', `${cookieName(url)}=${values.secret}; Path=/; HttpOnly; SameSite=Strict`)
      }
      return new Response(null, { status: 302, headers })
    },
  }
}
