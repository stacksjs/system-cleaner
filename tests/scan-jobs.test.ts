import { afterEach, expect, it } from 'bun:test'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { ScanJobs } from '../app/Workers/scan-jobs'
import { terminateScanProcess } from '../app/Workers/scan-pool'
import { ScanSessions } from '../resources/lib/scan-sessions'
import type { ScanSession } from '../app/Workers/scan-jobs'

const waitFor = async (predicate: () => boolean) => {
  const deadline = Date.now() + 5000
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for scan state')
    await Bun.sleep(10)
  }
}

it('cancels running work, retains its last snapshot, and starts the next job after shutdown', async () => {
  let stopped = false
  const jobs = new ScanJobs<string>(async (request, signal, publish) => {
    if (request === 'second') {
      expect(stopped).toBe(true)
      return { success: true }
    }
    publish({ scanned: 25, path: '/fixture/one', measuredBytes: 42, snapshot: { success: true, files: [{ path: '/fixture/one', sizeBytes: 42 }] } })
    await new Promise<void>(resolve => signal.addEventListener('abort', () => {
      setTimeout(() => { stopped = true; resolve() }, 20)
    }))
    throw new DOMException('Cancelled', 'AbortError')
  })
  const first = jobs.start('large-files', 'first', { path: '/fixture', minSizeMB: 1 })
  const second = jobs.start('tree', 'second')
  await waitFor(() => jobs.sessions()[0].status === 'running')
  const id = jobs.sessions()[0].id
  const cancelling = jobs.cancel(id)
  expect(jobs.sessions()[0].status).toBe('cancelling')
  expect(jobs.sessions()[1].status).toBe('queued')
  await cancelling
  expect(await first).toMatchObject({ cancelled: true, scanned: 25, files: [{ path: '/fixture/one', sizeBytes: 42 }] })
  await second
  expect(jobs.sessions()[0]).toMatchObject({ status: 'cancelled', parameters: { path: '/fixture', minSizeMB: 1 }, progress: { scanned: 25 } })
  expect(stopped).toBe(true)
})

it('cancels queued work immediately without launching it or stopping another scan', async () => {
  let release!: () => void
  const launched: string[] = []
  const jobs = new ScanJobs<string>(async request => {
    launched.push(request)
    if (request === 'running') await new Promise<void>(resolve => { release = resolve })
    return { success: true }
  })
  const running = jobs.start('tree', 'running')
  const queued = jobs.start('duplicates', 'queued')
  await waitFor(() => launched.length === 1)
  const previousId = jobs.sessions()[1].id
  await jobs.cancel(previousId)
  expect((await queued).cancelled).toBe(true)
  expect(jobs.sessions()[0].status).toBe('running')
  const replacement = jobs.start('duplicates', 'replacement')
  expect(await jobs.cancel(previousId)).toBe(null)
  release()
  await Promise.all([running, replacement])
  expect(launched).toEqual(['running', 'replacement'])
  expect(jobs.sessions()[1].status).toBe('completed')
})

it('agent shutdown cancels active and queued scans before resolving', async () => {
  const launched: string[] = []
  const jobs = new ScanJobs<string>(async (request, signal) => {
    launched.push(request)
    await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve()))
    throw new DOMException('Cancelled', 'AbortError')
  })
  const first = jobs.start('tree', 'active')
  const second = jobs.start('similar', 'queued')
  await waitFor(() => launched.length === 1)
  await jobs.cancelAll()
  await Promise.all([first, second])
  expect(launched).toEqual(['active'])
  expect(jobs.sessions().map(scan => scan.status)).toEqual(['cancelled', 'cancelled'])
})

it('retains completed results without a navigation TTL and joins duplicate starts', async () => {
  let release!: () => void
  const jobs = new ScanJobs<string>(async () => {
    await new Promise<void>(resolve => { release = resolve })
    return { success: true, matched: 3 }
  })
  const first = jobs.start('large-files', 'first')
  const joined = jobs.start('large-files', 'second')
  expect(joined).toBe(first)
  await waitFor(() => !!release)
  release()
  await first
  const snapshot = jobs.sessions()[0]
  snapshot.status = 'failed'
  expect(jobs.sessions()[0]).toMatchObject({ status: 'completed', result: { matched: 3 } })
})

it('terminates a scanner and its subprocesses, including children ignoring SIGTERM', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cleaner-process-test-'))
  const ready = path.join(root, 'ready')
  const childCode = `require('node:fs').writeFileSync(${JSON.stringify(ready)},String(process.pid));process.on('SIGTERM',()=>{});setInterval(()=>{},1000)`
  const code = `require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(childCode)}],{stdio:'ignore'});process.on('SIGTERM',()=>{});setInterval(()=>{},1000)`
  const proc = spawn(process.execPath, ['-e', code], { detached: process.platform !== 'win32', stdio: 'ignore' })
  try {
    await waitFor(() => fs.existsSync(ready))
    const childPid = Number(fs.readFileSync(ready, 'utf8'))
    const closed = once(proc, 'close')
    await terminateScanProcess(proc)
    await closed
    await waitFor(() => {
      try { process.kill(childPid, 0); return false }
      catch { return true }
    })
    expect(proc.exitCode !== null || proc.signalCode !== null).toBe(true)
  }
  finally {
    await terminateScanProcess(proc)
    fs.rmSync(root, { recursive: true, force: true })
  }
})

const clients: ScanSessions[] = []
afterEach(() => clients.splice(0).forEach(client => client.dispose()))
it('reattaches a new page to the same progress and options, and retains cancelled results', async () => {
  let session: ScanSession = { id: 'scan-1', kind: 'large-files', status: 'running', parameters: { path: 'Movies', minSizeMB: 1 }, createdAt: Date.now(), startedAt: Date.now(), progress: { scanned: 50, path: '/fixture/Movies', measuredBytes: 100, snapshot: { success: true, matched: 2 } } }
  let cancelledId = ''
  const client = new ScanSessions((async (url, options) => {
    if (url === '/api/cancel-scan') {
      cancelledId = JSON.parse(String(options!.body)).id
      session = { ...session, status: 'cancelled', finishedAt: Date.now(), result: { ...session.progress.snapshot, success: true, cancelled: true } }
      return Response.json({ success: true, scan: session })
    }
    return Response.json({ success: true, scans: [session] })
  }) as typeof fetch)
  clients.push(client)
  let shown: ScanSession | undefined
  const detach = client.subscribe('large-files', value => { shown = value })
  await client.refresh()
  expect(shown).toMatchObject({ id: 'scan-1', progress: { scanned: 50 } })
  detach()
  session = { ...session, progress: { ...session.progress, scanned: 250 } }
  await client.refresh()
  client.subscribe('large-files', value => { shown = value })
  expect(shown).toMatchObject({ parameters: { path: 'Movies', minSizeMB: 1 }, progress: { scanned: 250 } })
  await client.cancel('large-files')
  expect(cancelledId).toBe('scan-1')
  expect(shown).toMatchObject({ status: 'cancelled', result: { matched: 2, cancelled: true } })
})

it('omits already-known completed results on scan-state polling and preserves active snapshots', async () => {
  const jobs = new ScanJobs<string>(async (_req, _signal, publish) => {
    publish({ scanned: 12, path: '/home', measuredBytes: 4096, snapshot: { success: true, totalBytes: 4096 } })
    expect(jobs.activeProgress()?.progress.snapshot).toMatchObject({ success: true, totalBytes: 4096 })
    return { success: true, totalBytes: 8192 }
  })

  await jobs.start('tree', 'home')
  const full = jobs.sessions()
  expect(full[0].result).toMatchObject({ success: true, totalBytes: 8192 })

  const compact = jobs.sessions({ tree: full[0].id })
  expect(compact[0].result).toBeUndefined()
  expect(compact[0].resultOmitted).toBe(true)

  const client = new ScanSessions((async (_url, options) => {
    const body = JSON.parse(String(options!.body || '{}'))
    return Response.json({ success: true, scans: jobs.sessions(body.knownResults) })
  }) as typeof fetch)
  clients.push(client)

  let latest: ScanSession | undefined
  client.subscribe('tree', value => { latest = value })
  await client.refresh()
  expect(latest?.result).toMatchObject({ success: true, totalBytes: 8192 })
  await client.refresh()
  expect(latest?.result).toMatchObject({ success: true, totalBytes: 8192 })
})

it('keeps the scan queue healthy after a runner failure', async () => {
  const jobs = new ScanJobs<string>(async (req) => {
    if (req === 'boom') throw new Error('disk vanished')
    return { success: true, tag: req }
  })

  const first = await jobs.start('tree', 'boom')
  expect(first.success).toBe(false)
  expect(first.error).toBe('disk vanished')

  const second = await jobs.start('large-files', 'ok')
  expect(second).toMatchObject({ success: true, tag: 'ok' })
})

it('prunes deleted files and directory subtrees from cached scan sessions and bumps resultVersion', async () => {
  const jobs = new ScanJobs<string>(async (req) => {
    if (req === 'large') {
      return {
        success: true,
        matched: 3,
        files: [
          { path: '/Users/test/Downloads/a.iso', sizeBytes: 2000 },
          { path: '/Users/test/Downloads/dir/b.iso', sizeBytes: 3000 },
          { path: '/Users/test/Downloads/c.iso', sizeBytes: 5000 },
        ],
      }
    }
    if (req === 'dupes') {
      return {
        success: true,
        wastedBytes: 4000,
        wastedFormatted: '4.0 KB',
        groups: [
          {
            hash: 'h1',
            sizeBytes: 2000,
            count: 3,
            wastedBytes: 4000,
            wastedFormatted: '4.0 KB',
            files: [
              { path: '/Users/test/Downloads/a.iso', keep: true },
              { path: '/Users/test/Downloads/dir/a-copy.iso', keep: false },
              { path: '/Users/test/Downloads/a-copy2.iso', keep: false },
            ],
          },
          {
            hash: 'h2',
            sizeBytes: 1000,
            count: 2,
            wastedBytes: 1000,
            wastedFormatted: '1.0 KB',
            files: [
              { path: '/Users/test/Downloads/keep.txt', keep: true },
              { path: '/Users/test/Downloads/dir/drop.txt', keep: false },
            ],
          },
        ],
      }
    }
    if (req === 'similar') {
      return {
        success: true,
        grouped: 3,
        totalWastedBytes: 2500,
        totalWastedFormatted: '2.5 KB',
        groups: [
          {
            keeperPath: '/Users/test/Pictures/keep.jpg',
            count: 3,
            wastedBytes: 2500,
            wastedFormatted: '2.5 KB',
            files: [
              { path: '/Users/test/Pictures/keep.jpg', sizeBytes: 3000 },
              { path: '/Users/test/Pictures/dup1.jpg', sizeBytes: 1500 },
              { path: '/Users/test/Pictures/dup2.jpg', sizeBytes: 1000 },
            ],
          },
        ],
      }
    }
    return {
      success: true,
      totalBytes: 10000,
      tree: {
        name: 'Downloads',
        path: '/Users/test/Downloads',
        sizeBytes: 10000,
        isDirectory: true,
        children: [
          { name: 'dir', path: '/Users/test/Downloads/dir', sizeBytes: 3000, isDirectory: true, children: [] },
          { name: 'c.iso', path: '/Users/test/Downloads/c.iso', sizeBytes: 7000, isDirectory: false },
        ],
      },
    }
  })

  await jobs.start('large-files', 'large')
  await jobs.start('duplicates', 'dupes')
  await jobs.start('similar', 'similar')
  await jobs.start('tree', 'tree')

  const initialLarge = jobs.sessions().find(s => s.kind === 'large-files')!
  expect(jobs.sessions({ 'large-files': initialLarge.id }).find(s => s.kind === 'large-files')!.resultOmitted).toBe(true)

  const changed = jobs.pruneDeletedPaths(['/Users/test/Downloads/dir', '/Users/test/Pictures/dup1.jpg'])
  expect(changed).toBe(4)

  // Client with old known token now receives the pruned result because resultVersion bumped.
  const updated = jobs.sessions({ 'large-files': initialLarge.id })
  const large = updated.find(s => s.kind === 'large-files')!
  expect(large.resultOmitted).toBeUndefined()
  expect(large.resultVersion).toBe(1)
  expect((large.result!.files as Array<{ path: string }>).map(f => f.path)).toEqual([
    '/Users/test/Downloads/a.iso',
    '/Users/test/Downloads/c.iso',
  ])
  expect(large.result!.matched).toBe(2)

  // Duplicates group h2 drops below 2 files and disappears; h1 drops from 3 to 2 files.
  const dupes = updated.find(s => s.kind === 'duplicates')!
  const dupeGroups = dupes.result!.groups as Array<{ hash: string, count: number, wastedBytes: number }>
  expect(dupeGroups).toHaveLength(1)
  expect(dupeGroups[0]).toMatchObject({ hash: 'h1', count: 2, wastedBytes: 2000 })
  expect(dupes.result!.wastedBytes).toBe(2000)

  // Similar group loses dup1.jpg, recalculates count and wastedBytes.
  const similar = updated.find(s => s.kind === 'similar')!
  const simGroups = similar.result!.groups as Array<{ count: number, wastedBytes: number }>
  expect(simGroups).toHaveLength(1)
  expect(simGroups[0]).toMatchObject({ count: 2, wastedBytes: 1000 })
  expect(similar.result!.grouped).toBe(2)
  expect(similar.result!.totalWastedBytes).toBe(1000)

  // Tree subtracts deleted directory size from parent and updates totalBytes.
  const tree = updated.find(s => s.kind === 'tree')!
  expect((tree.result!.tree as { sizeBytes: number, children: unknown[] }).sizeBytes).toBe(7000)
  expect((tree.result!.tree as { children: unknown[] }).children).toHaveLength(1)
  expect(tree.result!.totalBytes).toBe(7000)
})

it('prunes deleted paths on client ScanSessions immediately and notifies subscribers', async () => {
  const session: ScanSession = {
    id: 'scan-lf',
    kind: 'large-files',
    status: 'completed',
    parameters: {},
    createdAt: Date.now(),
    finishedAt: Date.now(),
    progress: { scanned: 2, path: '', measuredBytes: 5000 },
    result: {
      success: true,
      matched: 2,
      files: [
        { path: '/Users/test/Downloads/one.zip', sizeBytes: 2000 },
        { path: '/Users/test/Downloads/two.zip', sizeBytes: 3000 },
      ],
    },
  }
  const client = new ScanSessions((async () => Response.json({ success: true, scans: [session] })) as typeof fetch)
  clients.push(client)

  let latest: ScanSession | undefined
  client.subscribe('large-files', value => { latest = value })
  await client.refresh()
  expect((latest?.result?.files as unknown[]).length).toBe(2)

  client.pruneDeleted(['/Users/test/Downloads/one.zip'])
  expect((latest?.result?.files as Array<{ path: string }>).map(f => f.path)).toEqual(['/Users/test/Downloads/two.zip'])
  expect(latest?.result?.matched).toBe(1)
})
