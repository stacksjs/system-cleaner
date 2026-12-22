/**
 * The app's marketing version, read when the launcher is compiled.
 *
 * Mirrors `app/Desktop/bughq-key.ts`: imported as a Bun macro
 * (`with { type: 'macro' }`) so `package.json` is read once at build time and
 * inlined as a string literal into the standalone launcher binary.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export function appBuildVersion(): string {
  try {
    const pkgPath = join(import.meta.dir, '../../package.json')
    if (!existsSync(pkgPath)) return ''
    const parsed = JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: unknown }
    return typeof parsed.version === 'string' ? parsed.version.trim() : ''
  }
  catch {
    return ''
  }
}
