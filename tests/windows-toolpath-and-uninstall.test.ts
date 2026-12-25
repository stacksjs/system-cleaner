import { describe, expect, it } from 'bun:test'
import { withToolFolders } from '../app/Support/Runtime/tool-path'
import { adminSkipReason, remnantNeedsAdmin, shortPath } from '../app/Support/Cleanup/uninstall'

describe('withToolFolders', () => {
  it('appends Windows developer tool folders after existing PATH entries without duplicates', () => {
    const existing = 'C:\\Windows\\System32;C:\\Windows;c:\\users\\chris\\.bun\\bin\\'
    const result = withToolFolders(existing, String.raw`C:\Users\chris`, 'win32', {
      LOCALAPPDATA: String.raw`C:\Users\chris\AppData\Local`,
    })
    const entries = result.split(';')

    expect(entries.slice(0, 3)).toEqual([
      String.raw`C:\Windows\System32`,
      String.raw`C:\Windows`,
      'c:\\users\\chris\\.bun\\bin\\',
    ])
    // Existing .bun\bin entry is preserved once (case-insensitive dedup).
    expect(entries.filter(entry => entry.toLowerCase().includes('.bun'))).toHaveLength(1)
    expect(entries).toContain(String.raw`C:\Users\chris\.cargo\bin`)
    expect(entries).toContain(String.raw`C:\Users\chris\.local\bin`)
    expect(entries).toContain(String.raw`C:\Users\chris\.local\share\pantry\global\bin`)
    expect(entries).toContain(String.raw`C:\Users\chris\AppData\Local\Microsoft\WinGet\Links`)
  })

  it('honours a redirected LOCALAPPDATA on Windows', () => {
    const entries = withToolFolders(String.raw`C:\Windows\System32`, String.raw`C:\Users\chris`, 'win32', {
      LOCALAPPDATA: String.raw`D:\LocalData`,
    }).split(';')
    expect(entries).toContain(String.raw`D:\LocalData\Microsoft\WinGet\Links`)
  })

  it('preserves POSIX behavior on darwin and linux', () => {
    const darwinEntries = withToolFolders('/usr/bin:/bin', '/Users/chris', 'darwin', {}).split(':')
    expect(darwinEntries[0]).toBe('/usr/bin')
    expect(darwinEntries).toContain('/opt/homebrew/bin')
    expect(darwinEntries).toContain('/Users/chris/.local/bin')

    const linuxEntries = withToolFolders('/usr/bin:/bin', '/home/chris', 'linux', {}).split(':')
    expect(linuxEntries).toContain('/home/linuxbrew/.linuxbrew/bin')
    expect(linuxEntries).toContain('/home/chris/.local/bin')
  })
})

describe('uninstall path helpers', () => {
  it('shortens home prefixes across darwin and win32', () => {
    expect(shortPath('/Users/chris/Library/Caches/Foo', '/Users/chris', 'darwin')).toBe('~/Library/Caches/Foo')
    expect(shortPath('/Library/Caches/Foo', '/Users/chris', 'darwin')).toBe('/Library/Caches/Foo')

    expect(shortPath(String.raw`C:\Users\chris\AppData\Local\Foo`, String.raw`C:\Users\chris`, 'win32'))
      .toBe(String.raw`~\AppData\Local\Foo`)
    expect(shortPath(String.raw`c:\users\CHRIS\AppData\Roaming\Bar`, String.raw`C:\Users\chris`, 'win32'))
      .toBe(String.raw`~\AppData\Roaming\Bar`)
    expect(shortPath(String.raw`C:\ProgramData\Foo`, String.raw`C:\Users\chris`, 'win32'))
      .toBe(String.raw`C:\ProgramData\Foo`)
  })

  it('distinguishes user-writable remnants from admin-protected locations on both platforms', () => {
    const winEnv = {
      LOCALAPPDATA: String.raw`D:\Redirected\Local`,
      APPDATA: String.raw`C:\Users\chris\AppData\Roaming`,
    }

    expect(remnantNeedsAdmin(String.raw`C:\Users\chris\AppData\Local\Foo`, {
      platform: 'win32',
      home: String.raw`C:\Users\chris`,
      env: winEnv,
    })).toBe(false)
    expect(remnantNeedsAdmin(String.raw`D:\Redirected\Local\Foo`, {
      platform: 'win32',
      home: String.raw`C:\Users\chris`,
      env: winEnv,
    })).toBe(false)
    expect(remnantNeedsAdmin(String.raw`C:\Program Files\Foo`, {
      platform: 'win32',
      home: String.raw`C:\Users\chris`,
      env: winEnv,
    })).toBe(true)
    expect(remnantNeedsAdmin(String.raw`C:\ProgramData\Foo`, {
      platform: 'win32',
      home: String.raw`C:\Users\chris`,
      env: winEnv,
    })).toBe(true)

    expect(remnantNeedsAdmin('/Users/chris/Library/Caches/Foo', { platform: 'darwin', home: '/Users/chris' })).toBe(false)
    expect(remnantNeedsAdmin('/Applications/Foo.app', { platform: 'darwin', home: '/Users/chris' })).toBe(false)
    expect(remnantNeedsAdmin('/Library/LaunchDaemons/com.foo.plist', { platform: 'darwin', home: '/Users/chris' })).toBe(true)
  })

  it('returns platform-appropriate elevation hints without em-dashes', () => {
    expect(adminSkipReason('darwin')).toBe('Needs administrator rights. Remove it in Terminal with sudo.')
    expect(adminSkipReason('win32')).toBe('Needs administrator rights. Remove it from an elevated terminal.')
  })
})
