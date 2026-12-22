import { formatReadableError } from './error-messages'

/** 1500000 becomes `1.5 MB`. `largeDecimals` is how many decimals GB and TB get. */
export function formatSize(bytes: number | null | undefined, largeDecimals = 1): string {
  if (!bytes || bytes <= 0) return '0 B'
  if (bytes >= 1e12) return `${(bytes / 1e12).toFixed(largeDecimals)} TB`
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(largeDecimals)} GB`
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`
  if (bytes >= 1e3) return `${(bytes / 1e3).toFixed(1)} KB`
  return `${bytes} B`
}

/**
 * A size, or what is known of it. A folder nobody finished measuring is often
 * the largest one there, so it never reads as empty.
 */
export function formatMeasured(bytes: number | null | undefined, measured: boolean): string {
  if (measured) return formatSize(bytes)
  return bytes ? `Over ${formatSize(bytes)}` : 'Not measured'
}

/** The same, inside a sentence: `about 1.5 GB`, `over 1.5 GB`. */
export function aboutSize(bytes: number, measured: boolean): string {
  if (measured) return `about ${formatSize(bytes)}`
  return bytes > 0 ? `over ${formatSize(bytes)}` : 'an unmeasured amount'
}

/** One id per click, so the server records every folder it covers as one run. */
export function newRunId(): string {
  // `randomUUID` only exists on a secure origin.
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`
}

/** `/Users/chris/Downloads` becomes `~/Downloads`. */
export function homePath(path: string): string {
  if (!path || !path.startsWith('/Users/')) return path
  const slash = path.indexOf('/', '/Users/'.length)
  return `~${slash === -1 ? '' : path.slice(slash)}`
}

interface PostOptions {
  signal?: AbortSignal
  request?: typeof fetch
}

/**
 * POST JSON to the local agent and return its answer.
 *
 * A refusal rejects with the sentence the server sent, so a screen can say
 * "This path contains a protected item" rather than "HTTP 403".
 */
export async function postJson(endpoint: string, data: unknown = {}, { signal, request = fetch }: PostOptions = {}): Promise<any> {
  const response = await request(endpoint, {
    method: 'POST',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data ?? {}),
    signal,
  })
  const body = await response.json().catch(() => null)
  if (!response.ok) throw new Error(typeof body?.error === 'string' && body.error ? body.error : `HTTP ${response.status}`)
  if (!body || typeof body !== 'object') throw new Error('SystemCleaner sent an answer this screen could not read.')
  return body
}

/** What went wrong, in words, for an error shown on a screen. */
export function errorText(error: unknown): string {
  return formatReadableError(error, 'Something went wrong. Try again.').readable
}

/** A sentence for a confirmation when the current filter hides selected rows. */
export function filterNote(selected: string[], visible: string[]): string {
  const shown = new Set(visible)
  const hidden = selected.filter(id => !shown.has(id)).length
  if (hidden === 0) return ''
  if (selected.length === 1) return ' It is hidden by the current filter.'
  return ` ${hidden} of these ${hidden === 1 ? 'is' : 'are'} hidden by the current filter.`
}
