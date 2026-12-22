import { describe, expect, it } from 'bun:test'
import { screenScript, screenState } from './support/screen'

const file = (path: string, keep = false) => ({ path, keep, sizeBytes: 10, sizeFormatted: '10 B' })

describe('Duplicates', () => {
  async function screen() {
    const errors: string[] = []
    const requests: any[] = []
    const state = await screenState('duplicates', {
      window: { nativeNotify: (message: string) => errors.push(message), nativeConfirm: async () => true },
      nativeConfirm: async () => true,
      trackRemoval: (_options: unknown, run: () => unknown) => Promise.resolve(run()).then(() => ({ succeeded: [] })),
      fetch: async (_url: string, init: { body: string }) => {
        requests.push(JSON.parse(init.body))
        return Response.json({ success: true, succeeded: [] })
      },
    })
    state.groups = [{ hash: 'a', sizeBytes: 10, files: [file('/a/1', true), file('/a/2'), file('/a/3')] }]
    return { state, errors, requests }
  }

  it('leaves one copy when the suggested keeper was ticked by hand first', async () => {
    const { state } = await screen()
    state.selected = ['/a/1']
    state.selectAllDuplicates()
    expect(state.groups[0].files.filter((f: any) => !state.isOn(f.path))).toHaveLength(1)
  })

  it('refuses to delete every copy, however they were ticked', async () => {
    const { state, errors, requests } = await screen()
    state.selected = ['/a/1', '/a/2', '/a/3']
    await state.remove('trash')
    expect(requests).toEqual([])
    expect(errors[0]).toContain('Leave one copy')
  })

  it('sends every copy it knows of, so the server can check one survives', async () => {
    const { state, requests } = await screen()
    state.selected = ['/a/2']
    await state.remove('trash')
    expect(requests[0].groups).toEqual([['/a/1', '/a/2', '/a/3']])
  })
})

describe('Scheduled Clean', () => {
  it('cannot save or run until the real schedule has loaded', async () => {
    const calls: string[] = []
    const state = await screenState('schedule', {
      fetch: async (url: string) => {
        calls.push(url)
        return new Response('no', { status: 500 })
      },
    })
    state.reload()
    expect(await state.save()).toBe(false)
    await Bun.sleep(5)
    expect(state.loadError).not.toBe('')
    state.includePrivacy = true
    expect(await state.save()).toBe(false)
    await state.runNow()
    expect(calls).toEqual(['/api/schedule', '/api/cleanup-targets'])
  })
})

describe('Applications', () => {
  const scan = {
    app: { name: 'Docker', path: '/Applications/Docker.app', bundleId: 'com.docker.docker' },
    remnants: [
      { path: '/h/Library/Caches/com.docker.docker' },
      { path: '/h/.docker', holdsUserData: true },
      { path: '/Library/LaunchDaemons/x', needsAdmin: true },
    ],
  }

  async function review(response: unknown, confirm = true) {
    const requests: any[] = []
    const state = await screenState('applications', {
      nativeConfirm: async () => confirm,
      window: { nativeNotify() {} },
      fetch: async (_url: string, init: { body: string }) => {
        requests.push(JSON.parse(init.body))
        return Response.json(response)
      },
    })
    state.review({ path: scan.app.path, name: 'Docker' })
    await Bun.sleep(10)
    return { state, requests }
  }

  it('leaves folders holding the user\'s own data unticked', async () => {
    const { state } = await review({ success: true, ...scan })
    expect(state.chosen).toEqual(['/Applications/Docker.app', '/h/Library/Caches/com.docker.docker'])
  })

  it('asks before starting a Windows uninstaller', async () => {
    const program = { success: true, confirmLaunch: true, app: { name: 'Thing', path: 'reg:thing' } }
    expect((await review(program, false)).requests).toHaveLength(1)
    const agreed = await review(program, true)
    expect(agreed.requests).toHaveLength(2)
    expect(agreed.requests[1]).toEqual({ path: 'reg:thing', launch: true })
  })

  it('keeps support data out of Select All and out of permanent deletes', async () => {
    const { state, requests } = await review({ success: false })
    state.orphans = [{ path: '/h/cache', sizeBytes: 1 }, { path: '/h/support', sizeBytes: 1, holdsUserData: true }]
    expect(state.selectableOrphans().map((row: any) => row.path)).toEqual(['/h/cache'])
    state.orphanSelected = ['/h/support']
    const before = requests.length
    await state.removeOrphans('permanent')
    expect(requests).toHaveLength(before)
  })
})

describe.each([
  { name: 'orphans', scan: 'scanOrphans', list: 'items', extra: { holdsUserData: false } },
  { name: 'developer', scan: 'scanArtifacts', list: 'artifacts', extra: { risk: 'safe' } },
])('$name scans', ({ name, scan, list, extra }) => {
  const row = (path: string) => ({ path, sizeBytes: 5, ...extra })

  async function screen(answers: Array<Record<string, unknown> | Error>) {
    const state = await screenState(name)
    const page = await screenScript(name, state, {
      streamScanRecords: async (_url: string, _body: unknown, onRecord: (record: unknown) => void) => {
        const answer = answers.shift()!
        if (answer instanceof Error) throw answer
        onRecord(answer)
      },
    })
    const run = async () => {
      page[scan](true)
      await Bun.sleep(5)
    }
    return { state, run }
  }

  it('says a failed scan failed and keeps the last result', async () => {
    const { state, run } = await screen([{ complete: true, success: true, [list]: [row('/a')] }, new Error('HTTP 500')])
    await run()
    expect(state.scanError).toBe('')
    await run()
    expect(state.loading).toBe(false)
    expect(state.scanError).toContain('last result')
    expect(state[list].map((r: any) => r.path)).toEqual(['/a'])
  })

  it('drops selections the new scan no longer has', async () => {
    const { state, run } = await screen([
      { complete: true, success: true, [list]: [row('/a'), row('/b')] },
      { complete: true, success: true, [list]: [row('/b')] },
    ])
    await run()
    state.selected = ['/a', '/b']
    await run()
    expect(state.selected).toEqual(['/b'])
  })
})
