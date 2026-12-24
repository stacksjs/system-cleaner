import * as fs from 'node:fs'
import * as path from 'node:path'
import * as zlib from 'node:zlib'
import { openClaudeSessions, SESSION_ACTIVE_MS } from '@system-cleaner/clean'
import { execFile, HOME, isWithin, measureDirSize } from '@system-cleaner/core'
import { bulkDelete, protectedPathSet } from './bulk-delete'
import type { BulkDeleteOutcome, DeleteMode } from './bulk-delete'
import { overlapsProtectedPath } from './disk-worktrees'

/**
 * What AI coding tools leave behind: transcripts, the folders agents worked
 * in, and the pictures they made.
 *
 * The clean targets take a folder whole. This lists the sessions inside it, so
 * old ones can go while recent ones stay, and so a session that is open right
 * now is never one of them. Sign-ins, settings, memory and skills live beside
 * this data and no source here reaches them.
 */

type ToolId = 'codex' | 'claude' | 'cursor' | 'gemini' | 'copilot'

export const AI_TOOLS: Record<ToolId, string> = {
  codex: 'Codex',
  claude: 'Claude Code',
  cursor: 'Cursor',
  gemini: 'Gemini CLI',
  copilot: 'Copilot CLI',
}

interface Found {
  /** The path the item is known by. */
  id: string
  name: string
  /** Everything that goes with it, `id` included. */
  paths: string[]
}

interface Source {
  id: string
  tool: ToolId
  label: string
  detail: string
  find: (home: string) => Found[]
  /** Look for repositories inside: agents clone into these folders. */
  mayHoldRepositories?: boolean
  /** A database cannot go while any process has it open. */
  database?: boolean
}

export interface AISessionItem {
  id: string
  group: string
  name: string
  /** What Finder can show. `id` is not always a file: a Claude Code session is two. */
  path: string
  /** The folder the session worked in, or empty when it does not say. */
  project: string
  modifiedAt: number
  bytes: number
  /** False when the folder was too slow to size and `bytes` is only a floor. */
  measured: boolean
  /** Why it cannot be deleted, or empty when it can. */
  kept: string
}

/** The longest age filter a request may ask for: ten years. */
export const MAX_UNUSED_DAYS = 3650

/** One request deletes at most this many, so none outlives the connection. */
export const AI_SESSION_BATCH = 25

const UUID = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(\.jsonl|\.desktop-released\.json)?$/

function list(dir: string): fs.Dirent[] {
  try {
    // A linked folder holds someone else's files.
    if (!fs.lstatSync(dir).isDirectory()) return []
    return fs.readdirSync(dir, { withFileTypes: true }).filter(entry => !entry.isSymbolicLink())
  }
  catch { return [] }
}

/** Entries exactly `depth` levels below `root`. */
function below(root: string, depth: number, accept: (entry: fs.Dirent, full: string) => boolean): Found[] {
  return list(root).flatMap((entry) => {
    const full = path.join(root, entry.name)
    if (depth > 1) return entry.isDirectory() ? below(full, depth - 1, accept) : []
    return accept(entry, full) ? [{ id: full, name: entry.name, paths: [full] }] : []
  })
}

/**
 * A folder made with `mktemp -d name.XXXXXXXX`, which is how Codex agents name
 * the folders they work in. The suffix has to look random: `plugins.disabled`
 * and `backup.20261116` are names a person chose.
 */
export function isWorkFolderName(name: string): boolean {
  const suffix = /^[A-Za-z0-9][\w.-]*\.([A-Za-z0-9]{6,12})$/.exec(name)?.[1]
  return !!suffix && !/^\d+$/.test(suffix) && /\d|[a-z0-9][A-Z]/.test(suffix)
}

/** Each session is a transcript and, for most, a folder of the same name. */
function claudeSessions(home: string): Found[] {
  const root = path.join(home, '.claude', 'projects')
  return list(root).filter(project => project.isDirectory()).flatMap((project) => {
    const folder = path.join(root, project.name)
    const sessions = new Map<string, Found>()
    for (const entry of list(folder)) {
      const session = UUID.exec(entry.name)?.[1]
      if (!session) continue
      const id = path.join(folder, session)
      const found = sessions.get(session) ?? { id, name: `${project.name.replace(/^-+/, '')} · ${session.slice(0, 8)}`, paths: [] }
      found.paths.push(path.join(folder, entry.name))
      sessions.set(session, found)
    }
    return [...sessions.values()]
  })
}

const anyFile = (entry: fs.Dirent) => entry.isFile() && /\.jsonl(?:\.zst)?$/.test(entry.name)
const anyFolder = (entry: fs.Dirent) => entry.isDirectory()

const SOURCES: Source[] = [
  {
    id: 'codex-sessions',
    tool: 'codex',
    label: 'Sessions',
    detail: 'Transcripts. Deleted chats cannot be resumed.',
    find: home => below(path.join(home, '.codex', 'sessions'), 4, anyFile),
  },
  {
    id: 'codex-archived',
    tool: 'codex',
    label: 'Archived sessions',
    detail: 'Transcripts of chats you archived.',
    find: home => below(path.join(home, '.codex', 'archived_sessions'), 1, anyFile),
  },
  {
    id: 'codex-work',
    tool: 'codex',
    label: 'Work folders',
    detail: 'Folders agents made for builds, downloads and test output. Check for results you still want.',
    find: home => below(path.join(home, '.codex'), 1, entry => entry.isDirectory() && isWorkFolderName(entry.name)),
    mayHoldRepositories: true,
  },
  {
    id: 'codex-visualizations',
    tool: 'codex',
    label: 'Visualizations',
    detail: 'Screenshots and pages made to show work in a chat.',
    find: home => below(path.join(home, '.codex', 'visualizations'), 4, anyFolder),
    mayHoldRepositories: true,
  },
  {
    id: 'codex-media',
    tool: 'codex',
    label: 'Images and attachments',
    detail: 'Generated images and files you attached to a chat.',
    find: home => ['generated_images', 'attachments'].flatMap(name => below(path.join(home, '.codex', name), 1, () => true)),
  },
  {
    id: 'codex-databases',
    tool: 'codex',
    label: 'History index and logs',
    detail: 'Databases indexing past chats. Quit Codex first.',
    database: true,
    find: home => below(path.join(home, '.codex'), 1, entry => entry.isFile() && /^(?:thread_history|logs)_\d+\.sqlite$/.test(entry.name))
      .map(found => ({ ...found, paths: ['', '-wal', '-shm'].map(suffix => found.id + suffix).filter(file => fs.existsSync(file)) })),
  },
  {
    id: 'claude-sessions',
    tool: 'claude',
    label: 'Sessions',
    detail: 'Transcripts. Deleted sessions cannot be resumed. Project memory is kept.',
    find: claudeSessions,
  },
  {
    id: 'claude-checkpoints',
    tool: 'claude',
    label: 'File checkpoints',
    detail: 'Earlier versions of edited files, used to rewind a session.',
    find: home => below(path.join(home, '.claude', 'file-history'), 1, entry => entry.isDirectory() && UUID.test(entry.name)),
  },
  {
    id: 'cursor-chats',
    tool: 'cursor',
    label: 'Chats',
    detail: 'Chats from the Cursor command line.',
    find: home => below(path.join(home, '.cursor', 'chats'), 1, anyFolder),
  },
  {
    id: 'gemini-chats',
    tool: 'gemini',
    label: 'Chats',
    detail: 'Chats and checkpoints, one folder for each project.',
    find: home => below(path.join(home, '.gemini', 'tmp'), 1, (entry, full) => entry.isDirectory() && fs.existsSync(path.join(full, 'chats'))),
  },
  {
    id: 'copilot-sessions',
    tool: 'copilot',
    label: 'Sessions',
    detail: 'Session state. Deleted sessions cannot be resumed.',
    find: home => below(path.join(home, '.copilot', 'session-state'), 1, () => true),
  },
]

export const AI_SESSION_GROUPS = SOURCES.map(({ id, tool, label, detail }) => ({ id, tool, label, detail }))

/** The start of a transcript. Codex compresses its older ones. */
async function readHead(file: string): Promise<string> {
  const packed = file.endsWith('.zst')
  const handle = await fs.promises.open(file, 'r')
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(packed ? 65_536 : 196_608), 0, undefined, 0)
    const head = buffer.subarray(0, bytesRead)
    // Flushing rather than finishing accepts a file that was cut short.
    return (packed ? zlib.zstdDecompressSync(head, { finishFlush: zlib.constants.ZSTD_e_flush }) : head).toString('utf8')
  }
  finally { await handle.close() }
}

/** What a person typed. Tools put their own context in as well, tagged or as a heading. */
function typedText(content: unknown): string {
  const parts = Array.isArray(content) ? content.map(part => part?.text) : [content]
  const typed = parts.find(text => typeof text === 'string' && text.trim() && !/^\s*[<#]/.test(text))
  return typeof typed === 'string' ? typed.replace(/\s+/g, ' ').trim() : ''
}

/** Where a session ran and what it was first asked, as far as its opening lines say. */
export function describeTranscript(head: string): { project: string, prompt: string } {
  let project = ''
  let prompt = ''
  for (const line of head.split('\n')) {
    if (project && prompt) break
    let entry: any
    // The last line is usually cut off.
    try { entry = JSON.parse(line) }
    catch { continue }
    const cwd = entry?.cwd ?? entry?.payload?.cwd
    if (!project && typeof cwd === 'string') project = cwd
    const message = entry?.type === 'user' ? entry.message : entry?.type === 'response_item' ? entry.payload : null
    if (!prompt && message?.role === 'user') prompt = typedText(message.content)
  }
  return { project, prompt }
}

/** A name a person can recognise, in place of a file name made of ids. */
async function describe(item: Pick<Checked, 'name' | 'paths'>): Promise<{ name: string, project: string }> {
  const transcript = item.paths.find(file => /\.jsonl(?:\.zst)?$/.test(file))
  if (!transcript) return { name: item.name, project: '' }
  try {
    const { project, prompt } = describeTranscript(await readHead(transcript))
    const started = /^rollout-(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)/.exec(path.basename(transcript))
    const fallback = project && started ? `${path.basename(project)}, started ${started[1]} at ${started[2]}:${started[3]}` : item.name
    return { name: prompt ? prompt.length > 90 ? `${prompt.slice(0, 89).trimEnd()}…` : prompt : fallback, project }
  }
  catch { return { name: item.name, project: '' } }
}

function modifiedAt(paths: string[]): number {
  let newest = 0
  const see = (target: string) => {
    newest = Math.max(newest, fs.lstatSync(target, { throwIfNoEntry: false })?.mtimeMs ?? 0)
  }
  for (const target of paths) {
    see(target)
    // Writing to a file inside a folder leaves the folder's own date alone.
    for (const entry of list(target)) see(path.join(target, entry.name))
  }
  return newest
}

/** Whether a repository sits in `dir` or up to `depth` levels inside it. */
function holdsRepository(dir: string, depth = 3): boolean {
  const entries = list(dir)
  if (entries.some(entry => entry.name === '.git')) return true
  return depth > 0 && entries.some(entry => entry.isDirectory() && entry.name !== 'node_modules'
    && holdsRepository(path.join(dir, entry.name), depth - 1))
}

/** Which of these files some process has open, or null if that is unknown. */
export async function openFiles(files: string[]): Promise<Set<string> | null> {
  if (files.length === 0) return new Set()
  const lsof = ['/usr/sbin/lsof', '/usr/bin/lsof'].find(bin => fs.existsSync(bin))
  if (!lsof) return null
  const open = new Set<string>()
  for (let i = 0; i < files.length; i += 200) {
    const result = await execFile([lsof, '-w', '-Fn', '--', ...files.slice(i, i + 200)], { timeout: 15_000 })
    // lsof exits 1 when a file has no reader, which is the answer hoped for.
    // It complains on stderr when it could not look.
    if (!result.ok && result.stderr.trim()) return null
    if (!result.ok && result.exitCode !== 1) return null
    for (const line of result.stdout.split('\n')) if (line.startsWith('n')) open.add(line.slice(1))
  }
  return open
}

export interface AISessionOptions {
  home?: string
  now?: number
  isOpen?: typeof openFiles
}

type Checked = Omit<AISessionItem, 'bytes' | 'measured' | 'path' | 'project'> & { paths: string[] }

/** Find the items, and say which ones have to stay and why. */
async function check(wanted: ReadonlySet<string> | null, options: AISessionOptions): Promise<Checked[]> {
  const { home = HOME, now = Date.now(), isOpen = openFiles } = options
  const protectedPaths = await protectedPathSet()
  const openSessions = openClaudeSessions(home)
  const found = SOURCES.flatMap(source => source.find(home)
    .filter(item => !wanted || wanted.has(item.id))
    .map(item => ({ source, item })))
  const files = found.filter(({ item }) => fs.lstatSync(item.paths[0], { throwIfNoEntry: false })?.isFile()).flatMap(({ item }) => item.paths)
  const open = await isOpen(files)

  return found.map(({ source, item }) => {
    const changed = modifiedAt(item.paths)
    let kept = ''
    if (item.paths.some(target => overlapsProtectedPath(target, protectedPaths))) kept = 'Protected in SystemCleaner'
    else if (openSessions.has(path.basename(item.id))) kept = 'Open in Claude Code'
    else if (item.paths.some(target => open?.has(target) || open?.has(realPath(target)))) kept = `Open in ${AI_TOOLS[source.tool]}`
    else if (source.database && !open) kept = 'Could not check whether it is in use'
    else if (!source.database && now - changed < SESSION_ACTIVE_MS) kept = 'Used in the last 10 minutes'
    else if (source.mayHoldRepositories && item.paths.some(target => holdsRepository(target))) kept = 'Contains a Git repository'
    return { id: item.id, group: source.id, name: item.name, paths: item.paths, modifiedAt: changed, kept }
  })
}

function realPath(target: string): string {
  try { return fs.realpathSync(target) }
  catch { return target }
}

async function sizeOf(paths: string[]): Promise<{ bytes: number, measured: boolean }> {
  let bytes = 0
  let measured = true
  for (const target of paths) {
    const stat = fs.lstatSync(target, { throwIfNoEntry: false })
    if (!stat) continue
    if (!stat.isDirectory()) {
      bytes += stat.size
      continue
    }
    const size = await measureDirSize(target)
    bytes += size.bytes
    if (size.reason) measured = false
  }
  return { bytes, measured }
}

export async function listAISessions(options: AISessionOptions = {}): Promise<AISessionItem[]> {
  const items = await check(null, options)
  const sized: AISessionItem[] = Array.from({ length: items.length })
  let next = 0
  await Promise.all(Array.from({ length: Math.min(6, items.length) }, async () => {
    while (next < items.length) {
      const index = next++
      const { paths, ...item } = items[index]
      sized[index] = { ...item, path: paths[0], ...await describe(items[index]), ...await sizeOf(paths) }
    }
  }))
  return sized.sort((a, b) => b.bytes - a.bytes)
}

export type AISessionDeletion = Omit<BulkDeleteOutcome, 'freedFormatted'>

/**
 * Delete items a scan listed.
 *
 * The ids come from the client, so they only select. Everything is found and
 * checked again here, and an id that no source produces is refused rather than
 * treated as a path. So is the age filter: a session can be old when the
 * screen lists it and in use again by the time someone clicks Delete.
 */
export async function deleteAISessions(ids: string[], mode: DeleteMode, options: AISessionOptions & { run?: string, unusedDays?: number } = {}): Promise<AISessionDeletion> {
  const wanted = new Set(ids)
  const newest = (options.now ?? Date.now()) - (options.unusedDays ?? 0) * 86_400_000
  const items = (await check(wanted, options)).map(item => !item.kept && options.unusedDays && item.modifiedAt > newest
    ? { ...item, kept: `Used again in the last ${options.unusedDays} days` }
    : item)
  const known = new Set(items.map(item => item.id))
  const skipped = [
    ...ids.filter(id => !known.has(id)).map(id => ({ path: id, reason: 'No longer there, or not AI session data' })),
    ...items.filter(item => item.kept).map(item => ({ path: item.id, reason: item.kept })),
  ]
  const deletable = items.filter(item => !item.kept)
  if (deletable.length === 0) return { succeeded: [], failed: [], skipped, freedBytes: 0 }

  const outcome = await bulkDelete(deletable.flatMap(item => item.paths), mode, 'ai-sessions', { run: options.run, itemCount: gone => deletable.filter(item => item.paths.every(target => gone.has(target))).length })
  // Report sessions, not the two or three files each one is made of.
  const gone = new Set(outcome.succeeded)
  const succeeded = deletable.filter(item => item.paths.every(target => gone.has(target))).map(item => item.id)
  for (const id of succeeded) removeEmptyParents(id, options.home ?? HOME)
  return { succeeded, failed: outcome.failed, skipped: [...skipped, ...outcome.skipped], freedBytes: outcome.freedBytes }
}

/** Sessions are filed by date, and an emptied month should not stay behind. */
function removeEmptyParents(id: string, home: string): void {
  for (const name of ['sessions', 'visualizations']) {
    const root = path.join(home, '.codex', name)
    let dir = path.dirname(id)
    while (dir !== root && isWithin(dir, root)) {
      try { fs.rmdirSync(dir) }
      catch { return }
      dir = path.dirname(dir)
    }
  }
}
