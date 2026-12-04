/**
 * The BugHQ ingest key, read when the launcher is compiled.
 *
 * The agent reads `BUGHQ_KEY` from its environment, but a shipped app has no
 * environment beyond what the launcher hands it, and the desktop build runs
 * `bun build --compile` with dotenv loading off. So launcher.ts imports this
 * as a Bun macro (`with { type: 'macro' }`): it runs at build time and its
 * return value is inlined as a string literal. Without it, every build shipped
 * with reporting switched off.
 *
 * Sources, first match wins:
 * 1. `BUGHQ_KEY` in the build environment (CI sets it from a repo secret).
 * 2. `BUGHQ_KEY` in `.env.production`, decrypted with `.env.keys` or
 *    `DOTENV_PRIVATE_KEY_PRODUCTION` when the value is encrypted.
 *
 * Anything missing returns '' and the build still succeeds: that build simply
 * reports `configured: false` and the app hides its Send a bug report button.
 *
 * An ingest key is not a secret. It only lets a client write reports into
 * one project, it ships inside every binary that uses it, and it can be
 * rotated from the project settings.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { decryptValue, publicKeyMatchesPrivateKey } from '@stacksjs/env/crypto'

function readEnvValue(file: string, name: string): string {
  if (!existsSync(file)) return ''
  const line = readFileSync(file, 'utf8').split('\n').find(l => l.startsWith(`${name}=`))
  return line ? line.slice(name.length + 1).trim().replace(/^["']|["']$/g, '') : ''
}

export function bughqBuildKey(): string {
  const fromEnv = (process.env.BUGHQ_KEY || '').trim()
  if (fromEnv) return fromEnv

  const root = join(import.meta.dir, '../..')
  const stored = readEnvValue(join(root, '.env.production'), 'BUGHQ_KEY')
  if (!stored) return ''
  if (!stored.startsWith('encrypted:')) return stored

  try {
    const publicKey = readEnvValue(join(root, '.env.production'), 'DOTENV_PUBLIC_KEY_PRODUCTION')
    const candidates = [
      readEnvValue(join(root, '.env.keys'), 'DOTENV_PRIVATE_KEY_PRODUCTION'),
      process.env.DOTENV_PRIVATE_KEY_PRODUCTION || '',
    ].filter(Boolean)
    const privateKey = candidates.find(key => !publicKey || publicKeyMatchesPrivateKey(publicKey, key))
    return privateKey ? decryptValue(stored, privateKey) : ''
  }
  catch {
    return ''
  }
}
