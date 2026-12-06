/**
 * Turns raw runtime, filesystem, and HTTP errors into plain-English messages
 * for the user while keeping the scrubbed technical detail for BugHQ.
 */

export interface FormattedError {
  /** Plain, readable explanation safe to show in banners and notifications. */
  readable: string
  /** Scrubbed raw technical message suitable for details/BugHQ diagnostics. */
  technical: string
  /** True when the error looks like an internal runtime/JS/server defect. */
  isInternalBug: boolean
}

const MACOS_HOME_RE = /\/Users\/[^/\s'"`<>),;:\]]+/g
const LINUX_HOME_RE = /\/home\/[^/\s'"`<>),;:\]]+/g
const WIN_HOME_RE = /[A-Za-z]:\\Users\\[^\\\s'"`<>),;:\]]+/g

export function scrubErrorText(text: string): string {
  if (!text) return ''
  return text
    .replace(MACOS_HOME_RE, '~')
    .replace(LINUX_HOME_RE, '~')
    .replace(WIN_HOME_RE, '~')
    .trim()
}

const INTERNAL_JS_RE = /(?:is not a function|is not an object|is not defined|Can't find variable|Cannot read propert|Cannot set propert|undefined is not|null is not|\b(?:TypeError|ReferenceError|RangeError|SyntaxError|InternalError)\b|\(In ['"][^'"]+['"])/i
const PERMISSION_RE = /\b(?:EPERM|EACCES)\b|operation not permitted|permission denied|not authorized|Full Disk Access/i
const NOT_FOUND_RE = /\bENOENT\b|no such file or directory/i
const BUSY_RE = /\bEBUSY\b|resource busy|currently in use/i
const DISK_FULL_RE = /\bENOSPC\b|no space left on device/i
const READ_ONLY_RE = /\bEROFS\b|read-only file system/i
const NETWORK_RE = /failed to fetch|networkerror|network request failed|ECONNREFUSED|ECONNRESET|Load failed|Could not reach/i
const HTTP_5XX_RE = /^HTTP\s+5\d\d\b|internal server error|internal error/i
const TIMEOUT_RE = /\bETIMEDOUT\b|timed out|timeout|AbortError/i

export function formatReadableError(
  raw: unknown,
  fallback = 'Something went wrong while completing this action. Try again, or send a report to BugHQ.',
): FormattedError {
  const rawText = raw instanceof Error
    ? raw.message
    : typeof raw === 'string'
      ? raw
      : raw && typeof raw === 'object' && 'error' in raw && typeof (raw as { error?: unknown }).error === 'string'
        ? (raw as { error: string }).error
        : ''

  const technical = scrubErrorText(rawText)
  if (!technical) {
    return { readable: fallback, technical: fallback, isInternalBug: false }
  }

  if (INTERNAL_JS_RE.test(technical)) {
    return {
      readable: 'SystemCleaner ran into an unexpected internal error. Try again, or notify BugHQ so we can fix it.',
      technical,
      isInternalBug: true,
    }
  }

  if (HTTP_5XX_RE.test(technical)) {
    return {
      readable: 'The SystemCleaner background agent ran into an unexpected error. Try again, or notify BugHQ.',
      technical,
      isInternalBug: true,
    }
  }

  if (NETWORK_RE.test(technical)) {
    return {
      readable: 'Could not reach the SystemCleaner background agent. Try again or reopen the app.',
      technical,
      isInternalBug: false,
    }
  }

  if (PERMISSION_RE.test(technical)) {
    // Preserve already-clear permission guidance written by the app itself.
    if (technical.includes('System Settings') || technical.includes('Full Disk Access') || technical.includes('Choose your home folder')) {
      return { readable: technical, technical, isInternalBug: false }
    }
    return {
      readable: 'macOS denied access to this location. Grant Full Disk Access in System Settings › Privacy & Security and try again.',
      technical,
      isInternalBug: false,
    }
  }

  if (NOT_FOUND_RE.test(technical)) {
    return {
      readable: 'That file or folder could not be found. It may have already been moved or removed — rescan to refresh.',
      technical,
      isInternalBug: false,
    }
  }

  if (BUSY_RE.test(technical)) {
    return {
      readable: 'That item is currently in use by another app. Close the app using it and try again.',
      technical,
      isInternalBug: false,
    }
  }

  if (DISK_FULL_RE.test(technical)) {
    return {
      readable: 'Your disk is completely full, so this operation could not write temporary data. Free a small amount of space and try again.',
      technical,
      isInternalBug: false,
    }
  }

  if (READ_ONLY_RE.test(technical)) {
    return {
      readable: 'That volume is read-only and cannot be modified.',
      technical,
      isInternalBug: false,
    }
  }

  if (TIMEOUT_RE.test(technical)) {
    return {
      readable: 'The operation took too long to respond. Try again on a smaller folder or restart the app.',
      technical,
      isInternalBug: false,
    }
  }

  return {
    readable: technical,
    technical,
    isInternalBug: false,
  }
}
