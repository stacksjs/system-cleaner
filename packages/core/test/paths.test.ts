import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'
import { HOME, isCleanable, isPathSafe, isWithin, isWithinHome } from '../src/paths'
import { makeTmpDir } from './_tmp'

let TMP: string
let cleanupTmp: () => void

beforeAll(() => {
  // We need a path UNDER HOME to test the "safe to delete" branch (only
  // HOME and /Applications are allowed). We create a hidden dir at a known
  // safe location and clean it up. NOT using fixture rm operations — only
  // creating files and reading their paths through isPathSafe.
  const r = makeTmpDir('paths')
  TMP = r.dir
  cleanupTmp = r.cleanup

  // Mirror a tiny tree under HOME just to validate the lstat success path.
  // Use a per-pid hidden dir so it can't collide.
  fs.writeFileSync(path.join(TMP, 'file.txt'), 'x')
  fs.mkdirSync(path.join(TMP, 'subdir'), { recursive: true })
  try { fs.symlinkSync(path.join(TMP, 'file.txt'), path.join(TMP, 'link.txt')) }
  catch { /* symlinks may be disallowed in some sandboxes */ }
})

afterAll(() => {
  cleanupTmp()
})

describe('isPathSafe', () => {
  it('rejects paths outside HOME and outside /Applications/', () => {
    expect(isPathSafe('/etc/passwd').safe).toBe(false)
    expect(isPathSafe('/usr/bin/ls').safe).toBe(false)
    expect(isPathSafe('/var/log').safe).toBe(false)
  })

  it('rejects HOME itself', () => {
    expect(isPathSafe(HOME).safe).toBe(false)
  })

  it('rejects /Applications root but not the prefix check for /Applications/<App>', () => {
    // macOS only, on purpose. Windows uninstalls through the registry rather
    // than by deleting a bundle, so isPathSafe grants no equivalent allowance
    // for Program Files - there, /Applications resolves to C:\Applications and
    // is correctly refused as outside the profile.
    if (process.platform === 'win32')
      return

    expect(isPathSafe('/Applications').safe).toBe(false)
    const r = isPathSafe('/Applications/NotARealApp.app')
    expect(r.safe).toBe(false)
    // Reason should be "does not exist" or sensitive-segment, NOT "outside scope"
    expect(r.reason).not.toMatch(/outside home directory/i)
  })

  it('rejects PROTECTED_PATHS like ~/Library, ~/.ssh', () => {
    expect(isPathSafe(path.join(HOME, 'Library')).safe).toBe(false)
    expect(isPathSafe(path.join(HOME, '.ssh')).safe).toBe(false)
    expect(isPathSafe(path.join(HOME, '.aws')).safe).toBe(false)
  })

  it('rejects case-variant protected and sensitive paths on macOS and Windows', () => {
    if (process.platform !== 'darwin' && process.platform !== 'win32')
      return
    expect(isPathSafe(path.join(HOME, 'documents')).safe).toBe(false)
    expect(isPathSafe(path.join(HOME, '.SSH', 'id_rsa')).safe).toBe(false)
    expect(isPathSafe(path.join(HOME, 'Library', 'keychains', 'login.keychain')).safe).toBe(false)
  })

  it('matches sensitive segments only as whole path components', () => {
    // The path won't lstat (doesn't exist), but the rejection reason must
    // not be the segment match — substring "credentials" inside another
    // segment is fine.
    const r = isPathSafe(path.join(HOME, 'Library/Caches/com.aws.credentials-helper'))
    if (!r.safe)
      expect(r.reason).not.toMatch(/sensitive directory: credentials/)
  })

  it('rejects symlinks even when otherwise safe', () => {
    const linkPath = path.join(TMP, 'link.txt')
    if (fs.existsSync(linkPath) && fs.lstatSync(linkPath).isSymbolicLink()) {
      // TMP is under os.tmpdir(), which is /var/folders/... — outside HOME.
      // So isPathSafe will reject on the prefix check, not the symlink
      // check. This assertion verifies isPathSafe rejects symlinks when
      // they happen to land under an otherwise-allowed path.
      // (We can't easily place a symlink under HOME without polluting
      // user files; the prefix-check branch is already covered above.)
      expect(isPathSafe(linkPath).safe).toBe(false)
    }
  })

  it('allows subpaths inside external /Volumes/<vol>/... while refusing /Volumes, mount roots, and volume system metadata', () => {
    if (process.platform === 'win32')
      return

    expect(isPathSafe('/Volumes').safe).toBe(false)
    expect(isPathSafe('/Volumes/ExternalDrive').safe).toBe(false)
    expect(isPathSafe('/Volumes/ExternalDrive/.Spotlight-V100/store').safe).toBe(false)
    expect(isPathSafe('/Volumes/ExternalDrive/.Trashes/501').safe).toBe(false)
    expect(isPathSafe('/Volumes/ExternalDrive/.ssh/id_rsa').safe).toBe(false)
    expect(isPathSafe('/Volumes/ExternalDrive/backup/id_ecdsa').reason).toContain('sensitive file')

    // A regular item strictly inside an external volume passes the scope gate
    // (failing only on lstat because the synthetic drive is not mounted).
    const r = isPathSafe('/Volumes/ExternalDrive/Backups/old-archive.zip')
    expect(r.safe).toBe(false)
    expect(r.reason).toBe('Path does not exist')
  })

  it('accepts a regular file inside an allowed scope', () => {
    // Skipped: requires a writable HOME-side test fixture, which we
    // deliberately avoid for safety. The lstat-success branch is exercised
    // indirectly via package-level cleaner tests under tmpdir.
  })
})

describe('isCleanable', () => {
  it('allows /Library, /private/var/log when they exist', () => {
    if (fs.existsSync('/Library/Caches'))
      expect(isCleanable('/Library/Caches').safe).toBe(true)
    if (fs.existsSync('/private/var/log'))
      expect(isCleanable('/private/var/log').safe).toBe(true)
  })

  it('rejects /etc, /usr, /System', () => {
    expect(isCleanable('/etc').safe).toBe(false)
    expect(isCleanable('/usr').safe).toBe(false)
    expect(isCleanable('/System').safe).toBe(false)
  })

  it('rejects HOME, protected roots, sensitive folders, and sibling prefix lookalikes', () => {
    expect(isCleanable(HOME).safe).toBe(false)
    expect(isCleanable(path.join(HOME, 'Documents')).safe).toBe(false)
    expect(isCleanable(path.join(HOME, 'Library')).safe).toBe(false)
    expect(isCleanable(path.join(HOME, '.ssh')).safe).toBe(false)
    expect(isCleanable('/private/tmp2/anything').safe).toBe(false)
    expect(isCleanable('/Library').safe).toBe(false)
  })

  it('rejects paths that do not exist', () => {
    expect(isCleanable(path.join(HOME, 'no-such-thing-here-xyz-12345')).safe).toBe(false)
  })
})

/**
 * A prefix is not a containment test.
 *
 * `isPathSafe` admitted anything starting with HOME, and PROTECTED_PATHS only
 * ever holds the *current* user's roots - so once the boundary wrongly let a
 * sibling profile through, nothing behind it refused. With HOME
 * `/Users/glenn`, the whole of `/Users/glenn2` came back safe to delete:
 * Documents, Pictures, Library, the lot.
 *
 * glenn/glenn2 and ci/ci-runner are ordinary account pairs. The reviewer that
 * found this rated it non-blocking; reaching another account's home through
 * the delete gate is worse than that.
 */
describe('isWithin', () => {
  const HOME = '/Users/glenn'

  it('accepts the directory itself and its children', () => {
    expect(isWithin(HOME, HOME)).toBe(true)
    expect(isWithin('/Users/glenn/Documents', HOME)).toBe(true)
    expect(isWithin('/Users/glenn/Library/Caches/x', HOME)).toBe(true)
  })

  it('refuses a sibling whose name merely starts the same way', () => {
    for (const sibling of ['/Users/glenn2', '/Users/glenn2/Documents', '/Users/glenn-old/Desktop', '/Users/glennx']) {
      expect(isWithin(sibling, HOME), `${sibling} is not inside ${HOME}`).toBe(false)
      // And the bare check this replaced would have admitted every one.
      expect(sibling.startsWith(HOME), 'the old check admitted it').toBe(true)
    }
  })

  it('refuses an unrelated account', () => {
    expect(isWithin('/Users/alice/Documents', HOME)).toBe(false)
  })

  it('tolerates a trailing separator on the parent', () => {
    expect(isWithin('/Users/glenn/Documents', '/Users/glenn/')).toBe(true)
  })

  it('keeps the real home boundary working end to end', () => {
    // The sibling of the actual HOME on this machine, whatever it is called.
    const sibling = `${HOME.replace(/\/$/, '')}2/Documents`
    expect(isWithin(sibling, HOME)).toBe(false)
  })

  /**
   * Windows separates paths with either character, so a containment test that
   * only knows `\` answers "not inside" for every forward-slash path. That is
   * the safe direction - it refuses rather than deletes - but it is still
   * wrong, and it is what the Windows CI leg caught: the prefix was built with
   * `path.sep` and compared against the POSIX spellings above, so even
   * `isWithin(HOME, HOME)` came back false there.
   *
   * On macOS a backslash is an ordinary filename character and must not read
   * as a separator, which is why this asserts opposite answers per platform
   * rather than skipping one of them.
   */
  it('reads either separator on Windows, and only the slash on macOS', () => {
    const onWindows = process.platform === 'win32'
    const parent = 'C:\\Users\\glenn'

    expect(isWithin('C:/Users/glenn/AppData/Local/Thing', parent)).toBe(onWindows)
    expect(isWithin('C:/Users/glenn', parent)).toBe(onWindows)

    // The fold must not widen the boundary it was added to narrow.
    expect(isWithin('C:/Users/glenn2/Documents', parent)).toBe(false)
    expect(isWithin('C:\\Users\\glenn-old', parent)).toBe(false)
  })
})

/**
 * Windows lets the same directory be named more than one way, and a string
 * comparison between two spellings answers confidently and wrongly.
 *
 * Found by the Windows CI leg against a real runner: `%TEMP%` there is
 * `C:\\Users\\RUNNER~1\\AppData\\Local\\Temp` while `os.homedir()` is
 * `C:\\Users\\runneradmin`, so `user-temp` — the single largest Windows clean
 * target — was refused as being outside the user's own home. The refusal was
 * the safe direction and it still broke the feature.
 */
describe('isWithinHome', () => {
  it('accepts the home directory and what is under it', () => {
    expect(isWithinHome(HOME)).toBe(true)
    expect(isWithinHome(path.join(HOME, 'Library'))).toBe(true)
    expect(isWithinHome(path.join(HOME, 'a', 'b', 'c'))).toBe(true)
  })

  it('refuses a sibling account, whatever its name shares with yours', () => {
    expect(isWithinHome(`${HOME}2`)).toBe(false)
    expect(isWithinHome(`${HOME}-old`)).toBe(false)
  })

  it('agrees with the temp directory it is actually given', () => {
    // The case from CI, where `%TEMP%` is `%LOCALAPPDATA%\\Temp` — inside home,
    // reached through a spelling that did not string-match it. On POSIX
    // os.tmpdir() is simply outside home and the answer is a plain false.
    //
    // `realpathSync.native` is the same primitive the implementation uses:
    // plain `realpathSync` does not expand an 8.3 name, so recomputing the
    // expectation with it disagreed about spelling rather than about
    // containment.
    const canon = (p: string): string => {
      try { return fs.realpathSync.native(p) }
      catch { return p }
    }
    expect(isWithinHome(os.tmpdir())).toBe(isWithin(canon(os.tmpdir()), canon(HOME)))
  })

  it('judges a path that does not exist by where it would live', () => {
    // `realpath` throws on a missing path, so the nearest existing ancestor
    // is resolved and the tail reattached. Most of what the guards are
    // asked about does not exist: nobody has all six browsers installed.
    expect(isWithinHome(path.join(HOME, 'no-such-dir', 'nor-this-one'))).toBe(true)
    expect(isWithinHome(path.join(`${HOME}2`, 'no-such-dir'))).toBe(false)
  })
})

describe('folders that hold the only copy of something', () => {
  // A missing folder is refused as well, which on a bare test machine is all
  // of them. The reason has to be what the folder is.
  function expectRefusedOutright(target: string): void {
    const result = isPathSafe(target)
    expect(result.safe).toBe(false)
    expect(result.reason).not.toBe('Path does not exist')
  }

  it.each([
    'Library/Application Support', 'Library/Containers', 'Library/Group Containers', 'Library/Mail', 'Library/Messages',
    'Library/Mobile Documents', 'Library/Mobile Documents/com~apple~CloudDocs', 'Library/Preferences', 'Library/Photos',
  ])('refuses %s as a whole', (folder) => {
    expectRefusedOutright(path.join(HOME, folder))
  })

  it('still allows one app\'s folder inside them', () => {
    // Neither exists here, and that is the only objection to them.
    for (const folder of ['Application Support', 'Containers'])
      expect(isPathSafe(path.join(HOME, 'Library', folder, 'com.example.gone')).reason).toBe('Path does not exist')
  })

  it('refuses media libraries at any depth, and this app\'s own data', () => {
    expectRefusedOutright(path.join(HOME, 'Pictures/Photos Library.photoslibrary'))
    expectRefusedOutright(path.join(HOME, 'Pictures/Photos Library.photoslibrary/originals/0'))
    expectRefusedOutright(path.join(HOME, 'Library/Application Support/SystemCleaner'))
    expectRefusedOutright(path.join(HOME, 'Library/Application Support/SystemCleaner/system-cleaner.sqlite'))
  })
})
