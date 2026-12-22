/**
 * Format bytes into a human-readable string
 */
export function formatBytes(bytes: number): string {
  if (bytes < 0)
    return '0 B'
  if (bytes >= 1e12)
    return `${(bytes / 1e12).toFixed(1)} TB`
  if (bytes >= 1e9)
    return `${(bytes / 1e9).toFixed(1)} GB`
  if (bytes >= 1e6)
    return `${(bytes / 1e6).toFixed(1)} MB`
  if (bytes >= 1e3)
    return `${(bytes / 1e3).toFixed(1)} KB`
  return `${bytes} B`
}

/**
 * Format seconds into a human-readable duration
 */
export function formatDuration(seconds: number): string {
  if (seconds < 60)
    return `${Math.round(seconds)}s`
  if (seconds < 3600) {
    const m = Math.floor(seconds / 60)
    const s = Math.round(seconds % 60)
    return s > 0 ? `${m}m ${s}s` : `${m}m`
  }
  const h = Math.floor(seconds / 3600)
  const m = Math.round((seconds % 3600) / 60)
  return m > 0 ? `${h}h ${m}m` : `${h}h`
}

/**
 * Format uptime into a readable string
 */
export function formatUptime(seconds: number): string {
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)

  if (days > 0)
    return `${days}d ${hours}h`
  if (hours > 0)
    return `${hours}h ${minutes}m`
  return `${minutes}m`
}

/**
 * Format a percentage value
 */
export function formatPercent(value: number, decimals = 0): string {
  return `${value.toFixed(decimals)}%`
}

/**
 * Format a rate (e.g., network speed) per second
 */
export function formatRate(bytesPerSec: number): string {
  return `${formatBytes(bytesPerSec)}/s`
}

/** Remove ANSI color / style escape sequences from terminal output. */
export function stripAnsi(str: string): string {
  return str.replace(/\u001B\[[0-9;]*m/g, '')
}

/**
 * Escape a string for safe display in HTML
 */
export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // eslint-disable-next-line max-statements-per-line
    .replace(/'/g, '&#39;')
}

/**
 * Truncate a string to a maximum length with ellipsis
 */
export function truncate(str: string, maxLen: number): string {
  if (str.length <= maxLen)
    return str
  return `${str.slice(0, maxLen - 1)}…`
}

/**
 * A size, or what is known of it.
 *
 * A folder nobody finished measuring is usually the largest one there, so it
 * must not be shown as "0 B" or dropped to the bottom as if it were empty.
 */
export function formatMeasured(bytes: number, measured: boolean): string {
  if (measured)
    return formatBytes(bytes)
  return bytes > 0 ? `Over ${formatBytes(bytes)}` : 'Not measured'
}
