import { describe, expect, it } from 'bun:test'
import { screenScript, screenState } from './support/screen'

describe('Security', () => {
  const report = (extra: Record<string, unknown> = {}) => ({ targetPath: '/h', scanned: 4, infected: 0, errors: 0, findings: [], durationMs: 5, truncated: false, ...extra })
  const threat = { path: '/h/bad.dmg', status: 'INFECTED', detail: 'Eicar' }

  async function screen(answer: unknown = {}) {
    const notices: string[] = []
    const requests: Array<{ url: string, body: any }> = []
    const state = await screenState('security', {
      window: { nativeNotify: (message: string) => notices.push(message), nativeConfirm: async () => true },
      fetch: async (url: string, init: { body: string }) => {
        requests.push({ url, body: JSON.parse(init.body) })
        return Response.json(answer)
      },
    })
    state.loading = false
    state.status = { antivirus: { available: false }, waf: { available: false } }
    return { state, notices, requests }
  }

  it('does not claim protection when no engine is installed', async () => {
    const { state } = await screen()
    expect(state.heroTitle()).toBe('Not set up')
    state.status = null
    expect(state.heroTitle()).toBe('Status unavailable')
  })

  it('never reads a scan that stopped early as an all-clear', async () => {
    const { state, notices } = await screen({ success: true, report: report({ truncated: true }) })
    state.runScan()
    await Bun.sleep(5)
    expect([state.heroTitle(), state.scanTitle()]).toEqual(['Scan stopped early', 'Scan stopped early'])
    expect(state.scanNote()).toContain('partial result')
    expect(state.scanBadgeClass()).not.toContain('green')
    expect(notices[0]).toContain('stopped early')

    state.scanReport = report({ truncated: true, infected: 1, findings: [threat] })
    expect(state.scanTitle()).toBe('1 threat detected before the scan stopped')
    state.scanReport = report()
    expect([state.scanTitle(), state.scanNote()]).toEqual(['No threats found', ''])
  })

  it('moves one threat to the Trash and marks its row', async () => {
    const { state, requests } = await screen({ success: true, succeeded: [threat.path], failed: [], skipped: [] })
    state.scanReport = report({ infected: 1, findings: [threat] })
    expect(state.heroTitle()).toBe('1 threat found')
    await state.trashFinding(threat)
    expect(requests).toEqual([{ url: '/api/bulk-delete', body: { paths: [threat.path], mode: 'trash', source: 'malware' } }])
    expect([state.trashed, state.trashing, state.trashError]).toEqual([[threat.path], '', ''])
    expect(state.openThreats()).toBe(0)
    expect(state.scanTitle()).toBe('1 threat detected')
    expect(state.canTrash({ path: '/h/locked', status: 'ERROR' })).toBe(false)
  })

  it('gives the reason when a threat stays where it is', async () => {
    const { state } = await screen({ success: true, succeeded: [], failed: [], skipped: [{ path: threat.path, reason: 'Protected.' }] })
    state.scanReport = report({ infected: 1, findings: [threat] })
    await state.trashFinding(threat)
    expect(state.trashError).toContain('Protected.')
    expect(state.openThreats()).toBe(1)
  })

  it('lists every audit finding on request', async () => {
    const { state } = await screen()
    state.auditReport = { findings: Array.from({ length: 12 }, (_, i) => ({ title: `f${i}` })) }
    expect(state.shownFindings()).toHaveLength(8)
    state.auditShowAll = true
    expect(state.shownFindings()).toHaveLength(12)
  })
})

describe('Processes', () => {
  const proc = (pid: number, name: string) => ({ pid, name, cpu: 1, memMB: 1, user: 'ada', isSystem: false })

  async function screen(kill: () => Promise<Response> = async () => Response.json({ success: true })) {
    const notices: string[] = []
    const killed: number[] = []
    const state = await screenState('processes', {
      window: { nativeConfirm: async () => true, nativeNotify: (message: string) => notices.push(message) },
      fetch: async (_url: string, init: { body: string }) => {
        killed.push(JSON.parse(init.body).pid)
        return await kill()
      },
    })
    return { state, notices, killed }
  }

  it('drops a selection that ended or whose number went to another process', async () => {
    const { state } = await screen()
    let list = [proc(1, 'one'), proc(2, 'two'), proc(3, 'three')]
    const page = await screenScript('processes', state, { fetch: async () => Response.json({ processes: list, totalCPU: 9, totalMemUsed: 1 }) })
    clearInterval(page.__procPollTimer)
    await Bun.sleep(5)
    state.selected = [1, 2, 3]
    state.killedPids = [2]
    list = [proc(1, 'one'), proc(2, 'other')]
    await page.__procRefreshNow()
    expect(state.selected).toEqual([1])
    // The process now holding a killed one's number must not stay hidden.
    expect(state.visibleProcesses().map((p: any) => p.pid)).toEqual([1, 2])
  })

  it('does not quit a process that took the number while the question was open', async () => {
    const { state, killed, notices } = await screen()
    state.processes = [proc(7, 'new owner')]
    await state.confirmKill(proc(7, 'old owner'))
    expect(killed).toEqual([])
    expect(notices[0]).toContain('already quit')
  })

  it('is busy while Kill runs, and gives the reason when it fails', async () => {
    let answer = (_response: Response) => {}
    const { state, killed, notices } = await screen(() => new Promise((resolve) => { answer = resolve }))
    state.processes = [proc(7, 'seven')]
    await state.confirmKill(state.processes[0])
    expect(state.isKilling(7)).toBe(true)
    await state.confirmKill(state.processes[0])
    expect(killed).toEqual([7])
    answer(Response.json({ success: false, error: 'Process not found' }))
    await Bun.sleep(5)
    expect(state.isKilling(7)).toBe(false)
    expect(notices[0]).toContain('Process not found')
  })
})

describe('System Monitor', () => {
  it('shows no score, rather than a good one, when the figures cannot be read', async () => {
    const page: Record<string, any> = {}
    // eslint-disable-next-line no-new-func
    new Function('window', 'fetch', await Bun.file('public/dashboard-xdata.js').text())(page, async () => new Response('', { status: 500 }))
    const state = page.dashboardXData()
    expect([state.healthScoreText(), state.healthLabel()]).toEqual(['…', 'Loading'])
    await state.refreshStats(false)
    expect([state.healthScoreText(), state.healthLabel()]).toEqual(['-', 'Unavailable'])
  })
})
