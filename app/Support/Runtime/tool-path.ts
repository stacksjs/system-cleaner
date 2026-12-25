import path from 'node:path'
import process from 'node:process'

/**
 * The PATH the agent runs with.
 *
 * An app opened from Finder gets `/usr/bin:/bin:/usr/sbin:/sbin` and nothing a
 * shell profile adds, so Homebrew, `mas` and Pantry do not exist as far as it
 * can tell. On Windows, GUI launches can likewise miss user-scoped developer
 * tool folders (`bun`, `cargo`, Pantry, WinGet). Their folders go after
 * everything already there: the agent runs system tools by name, and a file in
 * a folder any program can write to must never stand in for one.
 */
export function withToolFolders(
  current: string | undefined,
  home: string,
  platform: string = process.platform,
  env: Record<string, string | undefined> = process.env,
): string {
  if (platform === 'win32') {
    const folders = (current || '').split(';').map(entry => entry.trim()).filter(Boolean)
    const seen = new Set(folders.map(entry => entry.replace(/[\\/]+$/, '').toLowerCase()))
    const tools: string[] = []

    if (path.win32.isAbsolute(home)) {
      tools.push(
        path.win32.join(home, '.bun', 'bin'),
        path.win32.join(home, '.cargo', 'bin'),
        path.win32.join(home, '.local', 'bin'),
        path.win32.join(home, '.local', 'share', 'pantry', 'global', 'bin'),
      )
    }

    const localAppData = env.LOCALAPPDATA || (path.win32.isAbsolute(home) ? path.win32.join(home, 'AppData', 'Local') : '')
    if (localAppData && path.win32.isAbsolute(localAppData))
      tools.push(path.win32.join(localAppData, 'Microsoft', 'WinGet', 'Links'))

    const appended: string[] = []
    for (const folder of tools) {
      const key = folder.replace(/[\\/]+$/, '').toLowerCase()
      if (!seen.has(key)) {
        seen.add(key)
        appended.push(folder)
      }
    }

    return [...folders, ...appended].join(';')
  }

  const folders = (current || '/usr/bin:/bin:/usr/sbin:/sbin').split(':').filter(Boolean)
  const tools = [
    ...(platform === 'darwin' ? ['/opt/homebrew/bin', '/opt/homebrew/sbin'] : ['/home/linuxbrew/.linuxbrew/bin']),
    '/usr/local/bin',
    ...(path.posix.isAbsolute(home) ? [path.posix.join(home, '.local/share/pantry/global/bin'), path.posix.join(home, '.local/bin')] : []),
  ]
  return [...folders, ...tools.filter(folder => !folders.includes(folder))].join(':')
}
