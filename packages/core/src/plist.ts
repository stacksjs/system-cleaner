import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import type { PlistEntry } from './types'
import { execFile } from './exec'
import { safeReadFile } from './paths'

// macOS app bundles ship binary plists (`bplist00…`) almost universally; the
// previous regex parser silently returned empty strings for every binary
// file and a hidden cascade of empty bundle IDs broke orphan detection and
// app discovery. Detect the binary magic and shell out to
// `plutil -convert xml1` once, then parse the XML the same way as before.
const BPLIST_MAGIC = Buffer.from('bplist00', 'ascii')

function readPlistAsXml(filepath: string): string {
  // Sniff the first 8 bytes to avoid spawning plutil for files that are
  // already XML. Fall back to an empty string on any read error so callers
  // stay simple — every getter handles "" gracefully.
  let isBinary = false
  try {
    const fd = fs.openSync(filepath, 'r')
    try {
      const head = Buffer.alloc(8)
      fs.readSync(fd, head, 0, 8, 0)
      isBinary = head.equals(BPLIST_MAGIC)
    }
    finally {
      fs.closeSync(fd)
    }
  }
  catch {
    return ''
  }

  if (!isBinary)
    return safeReadFile(filepath)

  try {
    // execFile (not exec) — no shell, no quoting risk; filepath is passed
    // as an argv element so spaces/quotes in the path are handled by the OS.
    return execFileSync('plutil', ['-convert', 'xml1', '-o', '-', filepath], {
      encoding: 'utf8',
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
  }
  catch {
    return ''
  }
}

async function readPlistAsXmlAsync(filepath: string): Promise<string> {
  let isBinary = false
  try {
    const handle = await fs.promises.open(filepath, 'r')
    try {
      const head = Buffer.alloc(8)
      await handle.read(head, 0, 8, 0)
      isBinary = head.equals(BPLIST_MAGIC)
    }
    finally {
      await handle.close()
    }
  }
  catch {
    return ''
  }

  if (!isBinary) {
    try {
      return await fs.promises.readFile(filepath, 'utf8')
    }
    catch {
      return ''
    }
  }

  const res = await execFile(['plutil', '-convert', 'xml1', '-o', '-', filepath], { timeout: 5000 })
  return res.ok ? res.stdout : ''
}

function decodeXmlEntities(value: string): string {
  return value
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', '\'')
    .replaceAll('&amp;', '&')
}

/**
 * Parse a macOS plist (XML or binary) and extract launch-agent fields.
 */
export function parsePlist(filepath: string): PlistEntry {
  const content = readPlistAsXml(filepath)

  const getStringField = (key: string): string => {
    const match = content.match(new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`))
    return match ? decodeXmlEntities(match[1]) : ''
  }

  const getBoolField = (key: string): boolean => {
    const keyTag = `<key>${key}</key>`
    const keyIdx = content.indexOf(keyTag)
    if (keyIdx === -1)
      return false
    const after = content.substring(keyIdx + keyTag.length, keyIdx + keyTag.length + 50)
    return /^\s*<true[\s/>]/.test(after)
  }

  const getArrayField = (key: string): string[] => {
    const keyPattern = `<key>${key}</key>`
    const keyIdx = content.indexOf(keyPattern)
    if (keyIdx === -1)
      return []
    const afterKey = content.substring(keyIdx + keyPattern.length)
    const arrayMatch = afterKey.match(/^\s*<array>([\s\S]*?)<\/array>/)
    if (!arrayMatch)
      return []
    const strings: string[] = []
    const stringPattern = /<string>([^<]*)<\/string>/g
    let m: RegExpExecArray | null
    while ((m = stringPattern.exec(arrayMatch[1])) !== null) {
      strings.push(decodeXmlEntities(m[1]))
    }
    return strings
  }

  const label = getStringField('Label') || path.basename(filepath, '.plist')
  const program = getStringField('Program') || getArrayField('ProgramArguments')[0] || ''
  const runAtLoad = getBoolField('RunAtLoad')
  const keepAlive = getBoolField('KeepAlive')
  const disabled = getBoolField('Disabled')

  return { label, program, runAtLoad, keepAlive, disabled, filepath }
}

function parsePlistXmlToObject(content: string): Record<string, string | boolean | string[]> {
  const result: Record<string, string | boolean | string[]> = {}
  const len = content.length
  let dictDepth = 0
  let pos = 0

  while (pos < len) {
    const lt = content.indexOf('<', pos)
    if (lt === -1) break

    if (content.startsWith('<dict', lt)) {
      const gt = content.indexOf('>', lt + 5)
      if (gt === -1) break
      const nextCh = content.charCodeAt(lt + 5)
      if (nextCh === 62 /* > */ || nextCh === 47 /* / */ || nextCh <= 32) {
        if (content.charCodeAt(gt - 1) !== 47 /* / */)
          dictDepth++
        pos = gt + 1
        continue
      }
    }
    else if (content.startsWith('</dict>', lt)) {
      dictDepth = Math.max(0, dictDepth - 1)
      pos = lt + 7
      continue
    }
    else if (dictDepth === 1 && content.startsWith('<key>', lt)) {
      const keyEnd = content.indexOf('</key>', lt + 5)
      if (keyEnd === -1) break
      const key = decodeXmlEntities(content.slice(lt + 5, keyEnd))
      let valPos = keyEnd + 6
      while (valPos < len && content.charCodeAt(valPos) <= 32) valPos++

      if (content.startsWith('<string>', valPos)) {
        const end = content.indexOf('</string>', valPos + 8)
        if (end !== -1) {
          result[key] = decodeXmlEntities(content.slice(valPos + 8, end))
          pos = end + 9
          continue
        }
      }
      else if (content.startsWith('<integer>', valPos)) {
        const end = content.indexOf('</integer>', valPos + 9)
        if (end !== -1) {
          const raw = content.slice(valPos + 9, end).trim()
          if (/^-?\d+$/.test(raw))
            result[key] = raw
          pos = end + 10
          continue
        }
      }
      else if (content.startsWith('<true', valPos)) {
        const gt = content.indexOf('>', valPos + 5)
        result[key] = true
        pos = gt !== -1 ? gt + 1 : valPos + 5
        continue
      }
      else if (content.startsWith('<false', valPos)) {
        const gt = content.indexOf('>', valPos + 6)
        result[key] = false
        pos = gt !== -1 ? gt + 1 : valPos + 6
        continue
      }
      else if (content.startsWith('<array>', valPos)) {
        const end = content.indexOf('</array>', valPos + 7)
        if (end !== -1) {
          const strings: string[] = []
          let sPos = valPos + 7
          while (sPos < end) {
            const sStart = content.indexOf('<string>', sPos)
            if (sStart === -1 || sStart >= end) break
            const sEnd = content.indexOf('</string>', sStart + 8)
            if (sEnd === -1 || sEnd > end) break
            strings.push(decodeXmlEntities(content.slice(sStart + 8, sEnd)))
            sPos = sEnd + 9
          }
          result[key] = strings
          pos = end + 8
          continue
        }
      }
      pos = valPos
      continue
    }

    pos = lt + 1
  }

  return result
}

/**
 * Parse a plist (XML or binary) to a generic key-value object.
 * Tracks `<dict>` nesting depth so nested dictionaries (e.g. `CFBundleURLTypes`)
 * never overwrite top-level keys like `CFBundleIdentifier` or `CFBundleName`.
 */
export function parsePlistToObject(filepath: string): Record<string, string | boolean | string[]> {
  return parsePlistXmlToObject(readPlistAsXml(filepath))
}

/**
 * Async version of `parsePlistToObject` so bulk plist scans never stall the event loop.
 */
export async function parsePlistToObjectAsync(filepath: string): Promise<Record<string, string | boolean | string[]>> {
  return parsePlistXmlToObject(await readPlistAsXmlAsync(filepath))
}

/**
 * Read an app bundle's Info.plist (handles binary plists transparently).
 */
export function readAppInfoPlist(appPath: string): Record<string, string | boolean | string[]> {
  const plistPath = path.join(appPath, 'Contents', 'Info.plist')
  return parsePlistToObject(plistPath)
}

/**
 * Async version of `readAppInfoPlist` for bulk bundle scans.
 */
export async function readAppInfoPlistAsync(appPath: string): Promise<Record<string, string | boolean | string[]>> {
  const plistPath = path.join(appPath, 'Contents', 'Info.plist')
  return parsePlistToObjectAsync(plistPath)
}
