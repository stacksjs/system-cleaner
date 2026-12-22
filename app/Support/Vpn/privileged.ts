/**
 * The parts of a VPN command that decide what runs as root, and how the auth
 * key reaches it.
 *
 * The installed core lives in the user's Library, so anything running as that
 * user can replace it. Root therefore never executes that copy. It takes the
 * release archive into a directory only root can write, checks the archive it
 * now holds against the digest compiled into this app, and runs what it
 * unpacked from there. Checking the original instead would leave a window to
 * swap the file between the check and the use.
 */
import type { VpnReleaseAsset } from './install'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'
import { shellEscape } from '@system-cleaner/core'

const CURRENT_UID = process.getuid?.() ?? os.userInfo().uid

/** Where the elevated shell keeps its files, and who it must be running as. */
export interface PrivilegedContext {
  /** Directory holding the session, logs and the verified core. */
  state: string
  /** Required owner of `state`. */
  owner: number
  /**
   * Prefix that runs a command as the signed-in user. Files the user controls
   * are read through it, so a symlink cannot make root read something else.
   */
  asUser: string
}

/** The real thing. Tests substitute a temporary directory and their own UID. */
export const PRIVILEGED: PrivilegedContext = {
  state: `/private/var/db/org.stacksjs.system-cleaner.vpn.${CURRENT_UID}`,
  owner: 0,
  asUser: `/usr/bin/sudo -n -u ${shellEscape(`#${CURRENT_UID}`)} `,
}

export const CORE_ARCHIVE_MISSING = 'The verified VPN core download is missing. Repair the VPN core, then try again.'
export const CORE_INTEGRITY_FAILED = 'The VPN core failed its integrity check and was not run. Repair the VPN core, then try again.'
export const CORE_UNPACK_FAILED = 'The VPN core could not be prepared. Check that this Mac has free disk space, then try again.'
export const AUTH_KEY_UNREADABLE = 'The VPN auth key could not be passed to the VPN. Try connecting again.'

/** The root-owned core, as the elevated shell refers to it. */
export const VERIFIED_CLI = '"$core/localtunnels"'

/**
 * Defines `stage_core`, which replaces `$core` with a verified copy or fails.
 * Expects `$state` to be set, owned by root and locked against other runs.
 */
export function stageCoreScript(archive: string, asset: VpnReleaseAsset, context: PrivilegedContext = PRIVILEGED): string {
  const fail = (message: string) => `{ echo ${shellEscape(message)} >&2; return 1; }`
  const staged = '"$core.new/release.zip"'
  return [
    'stage_core() { /bin/rm -rf "$core.new"',
    `/bin/mkdir -m 700 "$core.new" || ${fail(CORE_UNPACK_FAILED)}`,
    `${context.asUser}/bin/cat ${shellEscape(archive)} 2>/dev/null > ${staged} || ${fail(CORE_ARCHIVE_MISSING)}`,
    `[ "$(/usr/bin/env -i /usr/bin/shasum -a 256 < ${staged} | /usr/bin/cut -c 1-64)" = ${shellEscape(asset.sha256)} ] || ${fail(CORE_INTEGRITY_FAILED)}`,
    `{ /usr/bin/env -i /usr/bin/unzip -qo ${staged} ${shellEscape(asset.filename)} libltvpn.dylib -d "$core.new" < /dev/null > /dev/null 2>&1 && /bin/mv "$core.new/"${shellEscape(asset.filename)} "$core.new/localtunnels" && /bin/chmod 700 "$core.new/localtunnels" && /bin/rm -f ${staged} && /bin/rm -rf "$core" && /bin/mv "$core.new" "$core"; } || ${fail(CORE_UNPACK_FAILED)}; }`,
  ].join('; ')
}

/**
 * Reads the auth key into `$auth_key` and deletes its file straight away.
 *
 * Only the file's path is part of the command. `printf` and `read` are shell
 * builtins, so the key is never an argument of any process.
 */
export function readAuthKeyScript(file: string, context: PrivilegedContext = PRIVILEGED): string {
  return [
    `auth_key=$(${context.asUser}/bin/cat ${shellEscape(file)} 2>/dev/null)`,
    `${context.asUser}/bin/rm -f ${shellEscape(file)}`,
    `case "$auth_key" in ""|*[!A-Za-z0-9_-]*) echo ${shellEscape(AUTH_KEY_UNREADABLE)} >&2; exit 1;; esac`,
  ].join('; ')
}

/**
 * Starts the core with the auth key arriving on stdin.
 *
 * The core accepts the key as a flag or as `LOCALTUNNELS_AUTH_KEY`. Setting
 * that through `env` would put it on `env`'s own command line, so a small
 * shell reads and exports it before becoming the core. macOS does not show a
 * root process's environment to other users.
 */
export const EXPORT_AUTH_KEY = `/bin/sh -c ${shellEscape('IFS= read -r LOCALTUNNELS_AUTH_KEY && export LOCALTUNNELS_AUTH_KEY && exec "$@" < /dev/null')} sh`

/**
 * Run `use` with the auth key in a file only this user can read, and delete
 * the file however `use` ends. Without a key there is no file.
 */
export async function withAuthKeyFile<T>(authKey: string | undefined, use: (file?: string) => Promise<T>, parent = os.tmpdir()): Promise<T> {
  if (!authKey)
    return use()
  // `mkdtemp` creates the directory 0700, so the name inside it is private too.
  const directory = await fs.mkdtemp(path.join(parent, 'system-cleaner-vpn-'))
  try {
    const file = path.join(directory, 'authkey')
    await fs.writeFile(file, `${authKey}\n`, { mode: 0o600, flag: 'wx' })
    return await use(file)
  }
  finally {
    await fs.rm(directory, { recursive: true, force: true })
  }
}
