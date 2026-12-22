import * as fs from 'node:fs'
import * as path from 'node:path'

/**
 * What version control says about a path this app is about to delete.
 *
 * `ignored` is the only answer that makes a directory safe to remove on a name
 * match alone. The project itself declared it disposable, which is a stronger
 * statement than anything this app can infer from a directory being called
 * `dist`.
 */
export type GitDisposition = 'ignored' | 'tracked' | 'unversioned' | 'unknown'

/**
 * True when this disposition must not be deleted on a pattern match alone.
 *
 * `unknown` counts, and that is the whole point of having it. The first
 * version of this gate had no such value: when git could not answer, every
 * candidate came back `unversioned`, which is the permissive answer, so the
 * gate silently ceased to exist and committed directories went back to being
 * offered as `safe` build output with no badge and no warning.
 *
 * It is not a contrived state. A corrupt `.git/index` exits 128. So does a
 * repository written by a newer git carrying an extension this one does not
 * know. git missing from PATH does it, and so does a broken Command Line
 * Tools shim, which is what /usr/bin/git is on a stock Mac.
 *
 * The irony was sharp enough to be worth recording: the exit-code check that
 * refuses to read a partial answer as a complete one was correct, and the
 * fallback behind it converted that caution into the loss it was guarding
 * against. A gate that cannot see has to say so, not wave things through.
 */
export function refusesDeletion(d: GitDisposition): boolean {
  return d === 'tracked' || d === 'unknown'
}

/** Timeout per git call. High enough to survive heavy concurrent SSD unlink bursts. */
const GIT_TIMEOUT_MS = 25_000
const GIT_BIN = fs.existsSync('/usr/bin/git') ? '/usr/bin/git' : 'git'

/**
 * The repository that owns a path, or null when nothing does.
 *
 * Memoized per directory because the artifact scanner asks about hundreds of
 * siblings and they nearly all resolve to the same root.
 *
 * Only positive answers are kept. "Not a repository" stops being true the
 * moment someone runs `git init` or clones into the folder, and remembering it
 * for the life of the app would let that new work be deleted as untracked.
 * Callers with a batch to get through pass `misses` to share negatives for
 * that batch alone.
 */
const repoRootCache = new Map<string, string>()

export function repoRootOf(target: string, misses: Set<string> = new Set()): string | null {
  let dir = fs.existsSync(target) && fs.statSync(target).isDirectory() ? target : path.dirname(target)

  const seen: string[] = []
  while (true) {
    const cached = repoRootCache.get(dir)
    if (cached !== undefined) {
      for (const d of seen) repoRootCache.set(d, cached)
      return cached
    }
    if (misses.has(dir)) {
      for (const d of seen) misses.add(d)
      return null
    }
    seen.push(dir)

    if (fs.existsSync(path.join(dir, '.git'))) {
      for (const d of seen) repoRootCache.set(d, dir)
      return dir
    }

    const parent = path.dirname(dir)
    if (parent === dir) {
      for (const d of seen) misses.add(d)
      return null
    }
    dir = parent
  }
}

async function git(root: string, args: string[], stdin: string): Promise<{ ok: boolean, stdout: string }> {
  try {
    const proc = Bun.spawn([GIT_BIN, '-C', root, ...args], {
      env: { ...process.env },
      stdin: new TextEncoder().encode(stdin),
      stdout: 'pipe',
      stderr: 'ignore',
    })
    const timer = setTimeout(() => proc.kill('SIGKILL'), GIT_TIMEOUT_MS)
    const stdout = await new Response(proc.stdout).text()
    const code = await proc.exited
    clearTimeout(timer)

    // Read the exit code before trusting a single byte of stdout. `git
    // check-ignore` emits well-formed records and *then* dies 128 on a
    // corrupt index or an unreadable .gitignore, so parsing first and
    // checking after reads a partial answer as a complete one — and the
    // paths missing from that partial answer are exactly the ones that
    // would be called disposable.
    if (code !== 0 && code !== 1)
      return { ok: false, stdout: '' }
    return { ok: true, stdout }
  }
  catch {
    return { ok: false, stdout: '' }
  }
}

/**
 * Ask git what it thinks of each candidate before anything deletes it.
 *
 * Name-based classification is not enough and this app has the scars. A
 * directory called `build` is source in two repositories on the machine this
 * was written against (`storage/framework/core/build`, `scripts/build`); a
 * `dist` is a committed GitHub Action bundle whose removal breaks the action
 * for everyone using it; and `node_modules` is committed test fixture data in
 * every language runtime that ships one. Deleting those cost 285 tracked files
 * in a single afternoon, and they came back only because they happened to be
 * committed and the repositories happened to be otherwise clean.
 *
 * Two calls per repository rather than two per path: `check-ignore` settles
 * most candidates, and only the leftovers need `ls-files`.
 */
export async function classifyByGit(candidates: string[]): Promise<Map<string, GitDisposition>> {
  const result = new Map<string, GitDisposition>()
  // Seeded `unversioned` only for paths no repository owns. Anything inside a
  // repository is seeded `unknown` below and is only downgraded once git has
  // actually answered for it.
  for (const c of candidates) result.set(c, 'unversioned')
  if (candidates.length === 0)
    return result

  const byRepo = new Map<string, string[]>()
  const misses = new Set<string>()
  for (const c of candidates) {
    const root = repoRootOf(c, misses)
    if (!root) continue
    const list = byRepo.get(root)
    if (list) list.push(c)
    else byRepo.set(root, [c])
  }

  // Inside a repository, "we did not get an answer" is not "nothing is
  // tracked". Seed every such candidate `unknown` and let a successful git
  // call downgrade it.
  for (const paths of byRepo.values()) {
    for (const p of paths) result.set(p, 'unknown')
  }

  const repoEntries = [...byRepo.entries()]
  const GIT_CONCURRENCY = 8
  let nextRepo = 0

  async function classifyRepo(root: string, paths: string[]): Promise<void> {
    // Compare realpaths, because /tmp is a symlink to /private/tmp on macOS
    // and a containment test across the two never matches.
    let realRoot: string
    try { realRoot = fs.realpathSync(root) }
    catch { return }
    const contained: { input: string, real: string }[] = []
    for (const p of paths) {
      let real: string
      try { real = fs.realpathSync(p) }
      catch { continue }
      if (real === realRoot || real.startsWith(realRoot + path.sep))
        contained.push({ input: p, real })
    }
    if (contained.length === 0)
      return

    const check = await git(root, ['check-ignore', '-v', '--non-matching', '-z', '--stdin'],
      `${contained.map(c => c.real).join('\0')}\0`)
    if (!check.ok)
      return

    // `-z` emits four NUL-terminated fields per record: source, line,
    // pattern, pathname.
    const fields = check.stdout.split('\0')
    const ignored = new Set<string>()
    for (let i = 0; i + 3 < fields.length; i += 4) {
      const pattern = fields[i + 2]
      const pathname = fields[i + 3]
      // An empty pattern means nothing matched. A `!`-prefixed one means the
      // last pattern to match was a negation — git is saying this path is
      // *not* ignored, and reading that as consent to delete would turn the
      // gate into a new way to lose data. A literal bang is written `\!` in
      // a .gitignore and git prints the backslash, so the test is exact.
      if (pattern && !pattern.startsWith('!'))
        ignored.add(pathname)
    }

    const leftovers = contained.filter(c => !ignored.has(c.real))
    for (const c of contained) {
      if (ignored.has(c.real))
        result.set(c.input, 'ignored')
    }
    if (leftovers.length === 0)
      return

    const tracked = await git(root, ['ls-files', '-z', '--', ...leftovers.map(c => c.real)], '')
    if (!tracked.ok)
      return

    // git answered: anything it did not name is genuinely untracked, so the
    // leftovers can come down off `unknown`.
    for (const c of leftovers) result.set(c.input, 'unversioned')

    for (const rel of tracked.stdout.split('\0')) {
      if (!rel) continue
      const abs = path.join(realRoot, rel)
      for (const c of leftovers) {
        // Equality as well as prefix: `/delete-path`, `/shred-paths` and
        // `/bulk-delete` are handed files, not only directories, and a file
        // is never a prefix of itself plus a separator.
        if (abs === c.real || abs.startsWith(c.real + path.sep))
          result.set(c.input, 'tracked')
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(GIT_CONCURRENCY, repoEntries.length) }, async () => {
    while (true) {
      const index = nextRepo++
      if (index >= repoEntries.length) return
      const [root, paths] = repoEntries[index]
      await classifyRepo(root, paths)
    }
  }))

  return result
}
