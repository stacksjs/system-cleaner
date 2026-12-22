import * as fs from 'node:fs'
import * as path from 'node:path'

export interface DuplicateGuardOutcome {
  allowed: string[]
  refused: { path: string, reason: string }[]
}

function regularFileSize(target: string): number | null {
  try {
    const stat = fs.lstatSync(target)
    return stat.isFile() ? stat.size : null
  }
  catch {
    return null
  }
}

/**
 * The last check before duplicates are deleted: one copy of each stays.
 *
 * The screen promises that, and enforces it too. This is here because the
 * screen works from a list that can be minutes old. A copy it is counting on
 * may have been moved, deleted or edited since the scan, and then the "extra"
 * is the only one left. So the survivor has to be a file that is there now, at
 * the same size, and is not on the list to go.
 */
export function keepOneCopy(paths: string[], groups: string[][]): DuplicateGuardOutcome {
  const doomed = new Set(paths.map(p => path.resolve(p)))
  const resolved = groups.map(group => [...new Set(group.map(p => path.resolve(p)))])
  const allowed: string[] = []
  const refused: DuplicateGuardOutcome['refused'] = []

  for (const target of doomed) {
    const group = resolved.find(members => members.includes(target))
    const size = regularFileSize(target)
    const survivor = group?.some(member => !doomed.has(member) && regularFileSize(member) === size)
    if (size !== null && !survivor)
      refused.push({ path: target, reason: 'This is the last copy. Scan again to refresh the list.' })
    else
      allowed.push(target)
  }

  return { allowed, refused }
}
