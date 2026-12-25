import { describe, expect, it } from 'bun:test'
import {
  appDataFallbackDir,
  isAllowedRevealTargetFor,
  isAllowedScanRootFor,
  isAllowedStartupTarget,
  isWindowsSecondaryDrive,
  isWithinDirFor,
  normalizeStartupTargetFor,
  openExtensionsPageCommand,
  openPrivacySettingsCommand,
  openSoftwareUpdateCommand,
  openSystemUpdatesCommand,
} from '../app/Support/Runtime/platform-roots'

describe('platform-roots: startup target validation', () => {
  const winEnv = {
    APPDATA: String.raw`C:\Users\chris\AppData\Roaming`,
    USERPROFILE: String.raw`C:\Users\chris`,
    PROGRAMDATA: String.raw`C:\ProgramData`,
  }

  it('allows macOS LaunchAgents and LaunchDaemons and rejects paths outside them', () => {
    expect(isAllowedStartupTarget('/Users/chris/Library/LaunchAgents/com.example.agent.plist', {
      platform: 'darwin',
      home: '/Users/chris',
    })).toBe(true)
    expect(isAllowedStartupTarget('/Library/LaunchDaemons/com.example.daemon.plist', {
      platform: 'darwin',
      home: '/Users/chris',
    })).toBe(true)
    expect(isAllowedStartupTarget('/Users/chris/Library/LaunchAgents/../../etc/passwd', {
      platform: 'darwin',
      home: '/Users/chris',
    })).toBe(false)
    expect(isAllowedStartupTarget('/Users/chris/Library/LaunchAgents', {
      platform: 'darwin',
      home: '/Users/chris',
    })).toBe(false)
  })

  it('allows Windows Run registry entries and Startup folder shortcuts while rejecting arbitrary paths', () => {
    expect(isAllowedStartupTarget(String.raw`HKCU\Software\Microsoft\Windows\CurrentVersion\Run\OneDrive`, {
      platform: 'win32',
      env: winEnv,
    })).toBe(true)
    expect(isAllowedStartupTarget(String.raw`HKEY_LOCAL_MACHINE\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Run\Updater`, {
      platform: 'win32',
      env: winEnv,
    })).toBe(true)
    expect(isAllowedStartupTarget(String.raw`C:\Users\chris\AppData\Roaming\Microsoft\Windows\Start Menu\Programs\Startup\App.lnk`, {
      platform: 'win32',
      env: winEnv,
    })).toBe(true)
    expect(isAllowedStartupTarget(String.raw`C:\Windows\System32\cmd.exe`, {
      platform: 'win32',
      env: winEnv,
    })).toBe(false)
    expect(isAllowedStartupTarget('/Users/chris/Library/LaunchAgents/com.example.plist', {
      platform: 'linux',
      home: '/Users/chris',
    })).toBe(false)
  })

  it('preserves Windows registry keys during startup target normalization', () => {
    expect(normalizeStartupTargetFor(String.raw`HKCU\Software\Microsoft\Windows\CurrentVersion\Run\OneDrive`, 'win32'))
      .toBe(String.raw`HKCU\Software\Microsoft\Windows\CurrentVersion\Run\OneDrive`)
    expect(normalizeStartupTargetFor('/Users/chris/Library/LaunchAgents/./a.plist', 'darwin'))
      .toBe('/Users/chris/Library/LaunchAgents/a.plist')
  })
})

describe('platform-roots: scan and reveal roots', () => {
  it('allows user home and /Volumes on macOS and secondary drives on Windows', () => {
    expect(isAllowedScanRootFor('/Users/chris/Downloads', { platform: 'darwin', home: '/Users/chris' })).toBe(true)
    expect(isAllowedScanRootFor('/Volumes/Backup/Media', { platform: 'darwin', home: '/Users/chris' })).toBe(true)
    expect(isAllowedScanRootFor('/etc', { platform: 'darwin', home: '/Users/chris' })).toBe(false)
    expect(isAllowedScanRootFor('/', { platform: 'darwin', home: '/Users/chris', allowRootSlash: true })).toBe(true)

    expect(isAllowedScanRootFor(String.raw`C:\Users\chris\Downloads`, { platform: 'win32', home: String.raw`C:\Users\chris` })).toBe(true)
    expect(isAllowedScanRootFor(String.raw`c:\users\CHRIS\Documents`, { platform: 'win32', home: String.raw`C:\Users\chris` })).toBe(true)
    expect(isAllowedScanRootFor(String.raw`D:\Projects`, { platform: 'win32', home: String.raw`C:\Users\chris` })).toBe(true)
    expect(isAllowedScanRootFor(String.raw`C:\Windows\System32`, { platform: 'win32', home: String.raw`C:\Users\chris` })).toBe(false)
    expect(isWindowsSecondaryDrive(String.raw`E:\Backup`)).toBe(true)
    expect(isWindowsSecondaryDrive(String.raw`C:\Temp`)).toBe(false)
  })

  it('allows revealing files on Windows secondary drives and inside configured roots', () => {
    const winRoots = [String.raw`C:\Users\chris`, String.raw`C:\Program Files`]
    expect(isAllowedRevealTargetFor(String.raw`c:\program files\App\app.exe`, winRoots, { platform: 'win32' })).toBe(true)
    expect(isAllowedRevealTargetFor(String.raw`D:\Videos\clip.mp4`, winRoots, { platform: 'win32' })).toBe(true)
    expect(isAllowedRevealTargetFor(String.raw`C:\Windows\win.ini`, winRoots, { platform: 'win32' })).toBe(false)
    // Drive-relative paths must never be promoted onto a secondary drive when cwd is D:\.
    expect(isWindowsSecondaryDrive('/etc/hosts')).toBe(false)
    expect(isWindowsSecondaryDrive(String.raw`\etc\hosts`)).toBe(false)
    expect(isAllowedRevealTargetFor('/etc/hosts', winRoots, { platform: 'win32' })).toBe(false)
    expect(isAllowedScanRootFor('/etc/hosts', { platform: 'win32', home: String.raw`C:\Users\chris` })).toBe(false)
    expect(isWithinDirFor('/Users/chris-other/file', '/Users/chris', 'darwin')).toBe(false)
  })
})

describe('platform-roots: app data fallback and system openers', () => {
  it('resolves platform-appropriate fallback app data directories', () => {
    expect(appDataFallbackDir('darwin', '/Users/chris', {}))
      .toBe('/Users/chris/Library/Application Support/SystemCleaner')
    expect(appDataFallbackDir('win32', String.raw`C:\Users\chris`, { LOCALAPPDATA: String.raw`D:\LocalAppData` }))
      .toBe(String.raw`D:\LocalAppData\SystemCleaner`)
    expect(appDataFallbackDir('linux', '/home/chris', {}))
      .toBe('/home/chris/.local/share/SystemCleaner')
  })

  it('builds macOS and Windows commands for Store, Software Update, Privacy, and Browser Extensions', () => {
    expect(openSystemUpdatesCommand('darwin')).toEqual(['/usr/bin/open', 'macappstore://showUpdatesPage'])
    expect(openSystemUpdatesCommand('win32')).toEqual(['explorer.exe', 'ms-windows-store://downloadsandupdates'])
    expect(openSystemUpdatesCommand('linux')).toBeNull()

    expect(openSoftwareUpdateCommand('darwin'))
      .toEqual(['/usr/bin/open', 'x-apple.systempreferences:com.apple.Software-Update-Settings.extension'])
    expect(openSoftwareUpdateCommand('win32')).toEqual(['explorer.exe', 'ms-settings:windowsupdate'])
    expect(openSoftwareUpdateCommand('linux')).toBeNull()

    expect(openPrivacySettingsCommand('darwin', 'Privacy_AllFiles'))
      .toEqual(['/usr/bin/open', 'x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_AllFiles'])
    expect(openPrivacySettingsCommand('win32', 'Privacy_Camera')).toEqual(['explorer.exe', 'ms-settings:privacy-webcam'])
    expect(openPrivacySettingsCommand('win32', 'Privacy_AllFiles')).toEqual(['explorer.exe', 'ms-settings:privacy'])
    expect(openPrivacySettingsCommand('linux', 'Privacy_AllFiles')).toBeNull()

    expect(openExtensionsPageCommand('Chrome', { app: 'Google Chrome', url: 'chrome://extensions' }, { platform: 'darwin' }))
      .toEqual(['/usr/bin/open', '-a', 'Google Chrome', 'chrome://extensions'])

    const installed = new Set([String.raw`C:\Program Files\Google\Chrome\Application\chrome.exe`])
    expect(openExtensionsPageCommand('Chrome', { app: 'Google Chrome', url: 'chrome://extensions' }, {
      platform: 'win32',
      env: { ProgramFiles: String.raw`C:\Program Files` },
      exists: p => installed.has(p),
    })).toEqual([String.raw`C:\Program Files\Google\Chrome\Application\chrome.exe`, 'chrome://extensions'])

    expect(openExtensionsPageCommand('Chrome', { app: 'Google Chrome', url: 'chrome://extensions' }, {
      platform: 'win32',
      env: { ProgramFiles: String.raw`C:\Program Files` },
      exists: () => false,
    })).toBeNull()
  })
})
