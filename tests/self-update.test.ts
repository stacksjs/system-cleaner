import { describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  checkForUpdate,
  downloadUpdate,
  installUpdate,
  readInstalledVersion,
  unsupportedReasonFor,
  updateStatus,
} from '../app/Support/Update/self-update'

/**
 * Updating SystemCleaner with SystemCleaner.
 *
 * The one thing every test here asserts is the same thing: the update flow
 * refuses to act when it cannot act *safely*. It is the only feature in the
 * app whose failure mode is having no app afterwards, so "declines loudly" is
 * the behaviour worth pinning down — the happy path needs a signed bundle, a
 * release, and a network, none of which belong in a unit test.
 *
 * These run out of the source tree, which is itself the first case: a `bun
 * test` process is not inside an `.app`, so there is nothing to replace.
 */
describe('self-update outside an installed bundle', () => {
  it('reports itself unsupported rather than guessing at a path', async () => {
    const status = await updateStatus()
    expect(status.stage).toBe('unsupported')
    expect(status.unsupportedReason).toMatch(/source tree|macOS/)
  })

  it('knows which version it is', async () => {
    const status = await updateStatus()
    // Falls back to package.json when there is no Info.plist to read.
    expect(status.currentVersion).toMatch(/^\d+\.\d+\.\d+/)
  })

  it('declines to check', async () => {
    expect((await checkForUpdate()).stage).toBe('unsupported')
  })

  it('declines to download', async () => {
    expect((await downloadUpdate()).stage).toBe('unsupported')
  })

  it('declines to install', async () => {
    // The dangerous one: an install that ran here would swap a directory in
    // the source tree for a downloaded bundle.
    expect((await installUpdate()).stage).toBe('unsupported')
  })

  it('never reports progress it does not have', async () => {
    const status = await updateStatus()
    expect(status.percent).toBe(0)
    expect(status.latestVersion).toBeNull()
  })
})

describe('platform support and installed version lookup', () => {
  it('allows macOS and Windows installed bundles when writable and refuses Linux cleanly', () => {
    expect(unsupportedReasonFor('darwin', {
      sandboxed: false,
      appPath: '/Applications/SystemCleaner.app',
      writable: true,
    })).toBeNull()

    expect(unsupportedReasonFor('win32', {
      sandboxed: false,
      appPath: 'C:\\Users\\chris\\Apps\\SystemCleaner\\SystemCleaner.exe',
      writable: true,
    })).toBeNull()

    expect(unsupportedReasonFor('win32', {
      sandboxed: false,
      appPath: 'C:\\Program Files\\SystemCleaner\\SystemCleaner.exe',
      writable: false,
    })).toContain('C:\\Program Files\\SystemCleaner')

    expect(unsupportedReasonFor('darwin', {
      sandboxed: true,
      appPath: '/Applications/SystemCleaner.app',
      writable: true,
    })).toContain('App Store')

    expect(unsupportedReasonFor('linux', {
      sandboxed: false,
      appPath: '/opt/system-cleaner/SystemCleaner',
      writable: true,
    })).toBe('Automatic updates are only implemented for macOS and Windows.')
  })

  it('reads Info.plist on macOS and resources/version.txt on Windows', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-ver-test-'))

    const macBundle = path.join(dir, 'SystemCleaner.app')
    fs.mkdirSync(path.join(macBundle, 'Contents'), { recursive: true })
    fs.writeFileSync(
      path.join(macBundle, 'Contents', 'Info.plist'),
      '<dict><key>CFBundleShortVersionString</key><string>2.3.4</string></dict>',
    )
    expect(readInstalledVersion(macBundle, 'darwin')).toBe('2.3.4')

    const winDir = path.join(dir, 'SystemCleaner-win')
    fs.mkdirSync(path.join(winDir, 'resources'), { recursive: true })
    fs.writeFileSync(path.join(winDir, 'resources', 'version.txt'), 'v2.4.1\n')
    expect(readInstalledVersion(path.join(winDir, 'SystemCleaner.exe'), 'win32')).toBe('2.4.1')
  })
})
