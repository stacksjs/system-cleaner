import { describe, expect, it } from 'bun:test'
import {
  isWindowsStartupTarget,
  isWindowsTargetMissing,
  normalizeWindowsStartupTarget,
  parseRegQuery,
  parseStartupApproved,
  parseWindowsStartupTarget,
  programFromCommand,
  removeWindowsStartupItem,
  removeWindowsStartupItems,
  WINDOWS_RUN_KEYS,
} from '../packages/uninstall/src/startup-windows'

/**
 * Reading what Windows starts at logon.
 *
 * Driven from captured `reg.exe query` output, because the machine that can
 * run the command is not the one this was written on — so everything that
 * interprets it is a pure function.
 *
 * See stacksjs/system-cleaner#23.
 */

// Real `reg query HKCU\...\Run` shape. Note the quoted path with spaces and
// trailing arguments, the unquoted path, the value name containing a space,
// and a REG_EXPAND_SZ alongside the REG_SZ entries.
const RUN_KEY = String.raw`
HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Run
    OneDrive    REG_SZ    "C:\Users\glenn\AppData\Local\Microsoft\OneDrive\OneDrive.exe" /background
    Spotify    REG_SZ    C:\Users\glenn\AppData\Roaming\Spotify\Spotify.exe
    Adobe Updater    REG_SZ    "C:\Program Files (x86)\Common Files\Adobe\Updater\Update.exe" -silent
    MyTool    REG_EXPAND_SZ    %USERPROFILE%\tools\mytool.exe
`

// `StartupApproved\Run`: an even first byte is enabled, an odd one disabled.
const APPROVED = String.raw`
HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run
    OneDrive    REG_BINARY    020000000000000000000000
    Spotify    REG_BINARY    030000000000000000000000
    Adobe Updater    REG_BINARY    06000000A1B2C3D400000000
`

describe('parsing reg query output', () => {
  it('reads every value, ignoring the key line', () => {
    const values = parseRegQuery(RUN_KEY)
    expect(values).toHaveLength(4)
    expect(values.map(v => v.name)).toEqual(['OneDrive', 'Spotify', 'Adobe Updater', 'MyTool'])
  })

  /**
   * A Run value is a command line, not a path. Splitting on whitespace from
   * the left would cut `C:\Program Files (x86)\...` into pieces and lose the
   * arguments.
   */
  it('keeps a value containing spaces and arguments intact', () => {
    const adobe = parseRegQuery(RUN_KEY).find(v => v.name === 'Adobe Updater')!
    expect(adobe.value).toBe('"C:\\Program Files (x86)\\Common Files\\Adobe\\Updater\\Update.exe" -silent')
  })

  /** A value *name* may contain spaces too, so the type token locates the split. */
  it('reads a value name containing a space', () => {
    expect(parseRegQuery(RUN_KEY).some(v => v.name === 'Adobe Updater')).toBe(true)
  })

  it('keeps the value type, so an expandable string is recognisable', () => {
    expect(parseRegQuery(RUN_KEY).find(v => v.name === 'MyTool')!.type).toBe('REG_EXPAND_SZ')
  })

  it('returns nothing for empty or unrelated output', () => {
    expect(parseRegQuery('')).toEqual([])
    expect(parseRegQuery('ERROR: The system was unable to find the specified registry key')).toEqual([])
  })
})

describe('which entries are switched off', () => {
  /**
   * The Run key alone says nothing about this. Windows 8 and later keep the
   * enabled flag in a parallel key, which is how Task Manager disables
   * something without deleting it — and reading the Run key alone would report
   * every disabled item as enabled.
   */
  it('reads the flag from the first byte', () => {
    const approved = parseStartupApproved(APPROVED)
    expect(approved.get('OneDrive')).toBe(false)
    expect(approved.get('Spotify')).toBe(true)
  })

  it('treats any even first byte as enabled', () => {
    // 0x06 appears on entries Task Manager has touched.
    expect(parseStartupApproved(APPROVED).get('Adobe Updater')).toBe(false)
  })

  it('says nothing about an entry with no approval record', () => {
    // A Run value with no record runs, and the caller defaults accordingly.
    expect(parseStartupApproved(APPROVED).has('MyTool')).toBe(false)
  })

  it('ignores anything that is not a binary value', () => {
    expect(parseStartupApproved(RUN_KEY).size).toBe(0)
  })
})

describe('finding the program in a command line', () => {
  it('unwraps a quoted path and drops the arguments', () => {
    expect(programFromCommand('"C:\\Program Files\\App\\app.exe" --silent -x'))
      .toBe('C:\\Program Files\\App\\app.exe')
  })

  it('takes an unquoted path up to the first space', () => {
    expect(programFromCommand('C:\\Tools\\tool.exe /background')).toBe('C:\\Tools\\tool.exe')
  })

  it('returns the whole thing when there are no arguments', () => {
    expect(programFromCommand('C:\\Tools\\tool.exe')).toBe('C:\\Tools\\tool.exe')
  })
})

describe('an unquoted path with spaces', () => {
  const onDisk = (...files: string[]) => (candidate: string) => files.includes(candidate)
  const command = String.raw`C:\Program Files\Some App\app.exe --silent C:\other.exe`

  it('grows the path a word at a time until it names a file', () => {
    const program = String.raw`C:\Program Files\Some App\app.exe`
    expect(programFromCommand(command, onDisk(program))).toBe(program)
    expect(isWindowsTargetMissing(command, onDisk(program))).toBe(false)
  })

  it('takes the shortest match, as Windows does, and fills in a missing extension', () => {
    const [short, long] = [String.raw`C:\Program.exe`, String.raw`C:\Program Files\Some App\app.exe`]
    expect(programFromCommand(command, onDisk(short, long))).toBe(short)
    expect(programFromCommand(String.raw`C:\My Tools\run -x`, onDisk(String.raw`C:\My Tools\run.exe`))).toBe(String.raw`C:\My Tools\run.exe`)
  })

  it('still names the program when it is gone, and reports it missing', () => {
    expect(programFromCommand(command, onDisk())).toBe(String.raw`C:\Program Files\Some App\app.exe`)
    expect(isWindowsTargetMissing(command, onDisk())).toBe(true)
  })

  it('does not call an entry dead when the line names no executable', () => {
    expect(isWindowsTargetMissing(String.raw`C:\Program Files\Some App\launcher /tray`, onDisk())).toBe(false)
  })
})

describe('the registry locations', () => {
  /**
   * A 32-bit installer on a 64-bit machine writes under WOW6432Node, and
   * reading only the native view misses it entirely.
   */
  it('covers both views of the machine-wide key', () => {
    const keys = WINDOWS_RUN_KEYS.map(k => k.key)
    expect(keys.some(k => k.includes('WOW6432Node'))).toBe(true)
    expect(keys.some(k => k.startsWith('HKCU'))).toBe(true)
    expect(keys.some(k => k.startsWith('HKLM') && !k.includes('WOW6432Node'))).toBe(true)
  })

  it('pairs every run key with the approval key that describes it', () => {
    for (const run of WINDOWS_RUN_KEYS) {
      expect(run.approvalKey, `${run.key} has no approval key`).toContain('StartupApproved')
      // The 32-bit view has its own approval list.
      if (run.key.includes('WOW6432Node'))
        expect(run.approvalKey).toMatch(/Run32$/)
    }
  })

  it('marks machine-wide keys as system scope', () => {
    for (const run of WINDOWS_RUN_KEYS)
      expect(run.scope).toBe(run.key.startsWith('HKLM') ? 'system' : 'user')
  })
})

describe('validating and removing Windows startup items', () => {
  const winEnv = {
    APPDATA: String.raw`C:\Users\chris\AppData\Roaming`,
    USERPROFILE: String.raw`C:\Users\chris`,
    PROGRAMDATA: String.raw`C:\ProgramData`,
  }

  it('accepts Run registry entries with short or full hive names and rejects nested keys', () => {
    const shortHkcu = String.raw`HKCU\Software\Microsoft\Windows\CurrentVersion\Run\OneDrive`
    const longHklm = String.raw`HKEY_LOCAL_MACHINE\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Run\Adobe Updater`
    expect(parseWindowsStartupTarget(shortHkcu, winEnv)).toMatchObject({ kind: 'registry', name: 'OneDrive' })
    expect(parseWindowsStartupTarget(longHklm, winEnv)).toMatchObject({ kind: 'registry', name: 'Adobe Updater' })
    expect(normalizeWindowsStartupTarget(longHklm)).toBe(String.raw`HKLM\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Run\Adobe Updater`)

    // Arbitrary registry paths or subkey traversal must be rejected.
    expect(isWindowsStartupTarget(String.raw`HKCU\Software\Microsoft\Windows\CurrentVersion\Run\Sub\Evil`, winEnv)).toBe(false)
    expect(isWindowsStartupTarget(String.raw`HKLM\Software\Microsoft\Windows\CurrentVersion\RunOnce\Foo`, winEnv)).toBe(false)
  })

  it('accepts Startup folder shortcuts and rejects desktop.ini and path traversal', () => {
    const userShortcut = String.raw`C:\Users\chris\AppData\Roaming\Microsoft\Windows\Start Menu\Programs\Startup\Discord.lnk`
    const allUsersShortcut = String.raw`C:\ProgramData\Microsoft\Windows\Start Menu\Programs\Startup\Tool.lnk.disabled-by-system-cleaner`
    const desktopIni = String.raw`C:\Users\chris\AppData\Roaming\Microsoft\Windows\Start Menu\Programs\Startup\desktop.ini`
    const traversal = String.raw`C:\Users\chris\AppData\Roaming\Microsoft\Windows\Start Menu\Programs\Startup\..\..\secret.txt`

    expect(parseWindowsStartupTarget(userShortcut, winEnv)).toMatchObject({ kind: 'shortcut', scope: 'user' })
    expect(parseWindowsStartupTarget(allUsersShortcut, winEnv)).toMatchObject({ kind: 'shortcut', scope: 'system' })
    expect(isWindowsStartupTarget(desktopIni, winEnv)).toBe(false)
    expect(isWindowsStartupTarget(traversal, winEnv)).toBe(false)
    expect(isWindowsStartupTarget(String.raw`C:\Windows\System32\cmd.exe`, winEnv)).toBe(false)
  })

  it('deletes a Run registry value and cleans up its paired StartupApproved entry', async () => {
    const calls: string[][] = []
    const res = await removeWindowsStartupItem(
      String.raw`HKCU\Software\Microsoft\Windows\CurrentVersion\Run\OneDrive`,
      {
        env: winEnv,
        runReg: async (args) => {
          calls.push(args)
          return { ok: true, code: 0, stderr: '' }
        },
      },
    )
    expect(res).toEqual({ success: true })
    expect(calls).toEqual([
      ['delete', String.raw`HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, '/v', 'OneDrive', '/f'],
      ['delete', String.raw`HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run`, '/v', 'OneDrive', '/f'],
    ])
  })

  it('reports administrator rights when removing a machine-wide Run entry fails', async () => {
    const res = await removeWindowsStartupItem(
      String.raw`HKLM\Software\Microsoft\Windows\CurrentVersion\Run\Updater`,
      {
        env: winEnv,
        runReg: async () => ({ ok: false, code: 1, stderr: 'ERROR: Access is denied.' }),
      },
    )
    expect(res.success).toBe(false)
    expect(res.error).toContain('administrator rights')
  })

  it('removes a Startup folder shortcut and reports batch outcomes cleanly', async () => {
    const removed: string[] = []
    const validShortcut = String.raw`C:\Users\chris\AppData\Roaming\Microsoft\Windows\Start Menu\Programs\Startup\OldApp.lnk`
    const outside = String.raw`C:\Temp\not-startup.lnk`

    const outcome = await removeWindowsStartupItems([validShortcut, outside], {
      env: winEnv,
      removeFile: target => removed.push(target),
    })

    expect(removed).toEqual([validShortcut])
    expect(outcome.succeeded).toEqual([validShortcut])
    expect(outcome.failed).toEqual([{ filepath: outside, error: 'Invalid startup item path' }])
  })
})
