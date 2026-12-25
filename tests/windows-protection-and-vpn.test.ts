import { describe, expect, it } from 'bun:test'
import {
  companionAppCandidates,
  engineBinaryName,
  engineSearchDirectories,
  expandHomeFor,
  isAllowedScanPathFor,
  openTargetCommand,
  parseWindowsTasklistHasImage,
  signatureDatabaseDirs,
  wafConfigDirs,
} from '../app/Support/Protection/engines'
import { vpnInstallRoot, vpnReleaseAsset } from '../app/Support/Vpn/install'

describe('Protection engines: cross-platform discovery and guards', () => {
  const winEnv = {
    PATH: String.raw`C:\Windows\System32;C:\Tools`,
    LOCALAPPDATA: String.raw`C:\Users\chris\AppData\Local`,
    APPDATA: String.raw`C:\Users\chris\AppData\Roaming`,
    PROGRAMDATA: String.raw`C:\ProgramData`,
    ProgramFiles: String.raw`C:\Program Files`,
    'ProgramFiles(x86)': String.raw`C:\Program Files (x86)`,
  }

  it('appends .exe to engine binary names on Windows and keeps bare names on POSIX', () => {
    expect(engineBinaryName('zav', 'win32')).toBe('zav.exe')
    expect(engineBinaryName('zig-waf', 'win32')).toBe('zig-waf.exe')
    expect(engineBinaryName('zav', 'darwin')).toBe('zav')
    expect(engineBinaryName('zig-waf', 'linux')).toBe('zig-waf')
  })

  it('searches Windows Guardian, ProgramData, and user bin directories', () => {
    const winDirs = engineSearchDirectories('win32', String.raw`C:\Users\chris`, winEnv)
    expect(winDirs).toContain(String.raw`C:\Tools`)
    expect(winDirs).toContain(String.raw`C:\Users\chris\.bun\bin`)
    expect(winDirs).toContain(String.raw`C:\Users\chris\AppData\Local\Guardian\bin`)
    expect(winDirs).toContain(String.raw`C:\ProgramData\Guardian\bin`)

    const macDirs = engineSearchDirectories('darwin', '/Users/chris', { PATH: '/usr/bin:/bin' })
    expect(macDirs).toContain('/opt/homebrew/bin')
    expect(macDirs).toContain('/Users/chris/Library/Application Support/Guardian/bin')

    expect(signatureDatabaseDirs('win32', String.raw`C:\Users\chris`, winEnv))
      .toContain(String.raw`C:\ProgramData\Guardian\db`)
    expect(wafConfigDirs('win32', String.raw`C:\Users\chris`, winEnv))
      .toContain(String.raw`C:\Users\chris\AppData\Local\Guardian\waf`)
  })

  it('locates companion app candidates and open commands per platform', () => {
    expect(companionAppCandidates('guardian', 'darwin', '/Users/chris')).toEqual([
      '/Applications/Guardian.app',
      '/Users/chris/Applications/Guardian.app',
    ])
    expect(companionAppCandidates('guardian', 'win32', String.raw`C:\Users\chris`, winEnv))
      .toContain(String.raw`C:\Users\chris\AppData\Local\Programs\Guardian\Guardian.exe`)
    expect(companionAppCandidates('vpn', 'win32', String.raw`C:\Users\chris`, winEnv))
      .toContain(String.raw`C:\Program Files\VPN\VPN.exe`)

    expect(openTargetCommand('/Applications/Guardian.app', 'app', 'darwin')).toEqual(['/usr/bin/open', '-a', '/Applications/Guardian.app'])
    expect(openTargetCommand('https://github.com/stacksjs/guardian', 'url', 'darwin')).toEqual(['/usr/bin/open', 'https://github.com/stacksjs/guardian'])
    expect(openTargetCommand(String.raw`C:\Program Files\Guardian\Guardian.exe`, 'app', 'win32')).toEqual([String.raw`C:\Program Files\Guardian\Guardian.exe`])
    expect(openTargetCommand('https://github.com/stacksjs/guardian', 'url', 'win32')).toEqual(['explorer.exe', 'https://github.com/stacksjs/guardian'])
    expect(openTargetCommand('https://github.com/stacksjs/guardian', 'url', 'linux')).toEqual(['xdg-open', 'https://github.com/stacksjs/guardian'])
  })

  it('parses Windows tasklist CSV output accurately', () => {
    const csv = '"zavd.exe","4128","Services","0","24,120 K"\r\n'
    expect(parseWindowsTasklistHasImage(csv, 'zavd.exe')).toBe(true)
    expect(parseWindowsTasklistHasImage(csv, 'ZAVD.EXE')).toBe(true)
    expect(parseWindowsTasklistHasImage(csv, 'zig-wafd.exe')).toBe(false)
    expect(parseWindowsTasklistHasImage('INFO: No tasks are running which match the specified criteria.\r\n', 'zavd.exe')).toBe(false)
  })

  it('expands home and scopes allowed malware scan paths on both darwin and win32', () => {
    expect(expandHomeFor(String.raw`~\Downloads`, String.raw`C:\Users\chris`, 'win32'))
      .toBe(String.raw`C:\Users\chris\Downloads`)
    expect(expandHomeFor('~/Downloads', '/Users/chris', 'darwin')).toBe('/Users/chris/Downloads')

    const alwaysExists = () => true
    expect(isAllowedScanPathFor(String.raw`~\Downloads`, {
      platform: 'win32',
      home: String.raw`C:\Users\chris`,
      env: winEnv,
      exists: alwaysExists,
    })).toBe(String.raw`C:\Users\chris\Downloads`)

    expect(isAllowedScanPathFor(String.raw`C:\Program Files\App`, {
      platform: 'win32',
      home: String.raw`C:\Users\chris`,
      env: winEnv,
      exists: alwaysExists,
    })).toBe(String.raw`C:\Program Files\App`)

    expect(isAllowedScanPathFor(String.raw`E:\USB-Drive`, {
      platform: 'win32',
      home: String.raw`C:\Users\chris`,
      env: winEnv,
      exists: alwaysExists,
    })).toBe(String.raw`E:\USB-Drive`)

    expect(isAllowedScanPathFor(String.raw`C:\Windows\System32`, {
      platform: 'win32',
      home: String.raw`C:\Users\chris`,
      env: winEnv,
      exists: alwaysExists,
    })).toBeNull()

    expect(isAllowedScanPathFor('/Volumes/Backup/file.zip', {
      platform: 'darwin',
      home: '/Users/chris',
      exists: alwaysExists,
    })).toBe('/Volumes/Backup/file.zip')

    expect(isAllowedScanPathFor('/etc/passwd', {
      platform: 'darwin',
      home: '/Users/chris',
      exists: alwaysExists,
    })).toBeNull()
  })
})

describe('VPN install platform guard', () => {
  it('returns pinned macOS assets only on darwin and null on win32 or linux', () => {
    expect(vpnReleaseAsset('arm64', 'darwin')?.filename).toBe('localtunnels-darwin-arm64')
    expect(vpnReleaseAsset('x64', 'darwin')?.filename).toBe('localtunnels-darwin-x64')
    expect(vpnReleaseAsset('x64', 'win32')).toBeNull()
    expect(vpnReleaseAsset('arm64', 'win32')).toBeNull()
    expect(vpnReleaseAsset('x64', 'linux')).toBeNull()
  })

  it('resolves VPN install root under platform app data directory', () => {
    expect(vpnInstallRoot('darwin', '/Users/chris', {}))
      .toBe('/Users/chris/Library/Application Support/SystemCleaner/Localtunnels')
    expect(vpnInstallRoot('win32', String.raw`C:\Users\chris`, { LOCALAPPDATA: String.raw`D:\LocalData` }))
      .toBe(String.raw`D:\LocalData\SystemCleaner\Localtunnels`)
    expect(vpnInstallRoot('linux', '/home/chris', {}))
      .toBe('/home/chris/.local/share/SystemCleaner/Localtunnels')
  })
})
