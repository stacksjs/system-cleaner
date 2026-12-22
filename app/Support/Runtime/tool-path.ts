import path from 'node:path'
import process from 'node:process'

/**
 * The PATH the agent runs with.
 *
 * An app opened from Finder gets `/usr/bin:/bin:/usr/sbin:/sbin` and nothing a
 * shell profile adds, so Homebrew, `mas` and Pantry do not exist as far as it
 * can tell. Their folders go after everything already there: the agent runs
 * system tools by name, and a file in a folder any program can write to must
 * never stand in for one.
 */
export function withToolFolders(current: string | undefined, home: string, platform: string = process.platform): string {
  if (platform === 'win32')
    return current ?? ''
  const folders = (current || '/usr/bin:/bin:/usr/sbin:/sbin').split(':').filter(Boolean)
  const tools = [
    ...(platform === 'darwin' ? ['/opt/homebrew/bin', '/opt/homebrew/sbin'] : ['/home/linuxbrew/.linuxbrew/bin']),
    '/usr/local/bin',
    ...(path.posix.isAbsolute(home) ? [path.posix.join(home, '.local/share/pantry/global/bin'), path.posix.join(home, '.local/bin')] : []),
  ]
  return [...folders, ...tools.filter(folder => !folders.includes(folder))].join(':')
}
