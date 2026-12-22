/**
 * Follows a package upgrade from the page.
 *
 * The agent starts the upgrade and answers with a job; this polls until it is
 * over. A page that was left and reopened finds its upgrades again through
 * `active()`, because they carry on without it.
 */
interface PackageJob {
  id: string
  key: string
  state: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'
  line: string
  version?: string
  error?: string
}

interface JobReply { success?: boolean, error?: string, job?: PackageJob, jobs?: PackageJob[] }

const POLL_MS = 1000
/** Polls in a row that may fail before the agent is taken to be gone. */
const MAX_MISSES = 10

const over = (job: PackageJob) => job.state !== 'queued' && job.state !== 'running'

async function post(path: string, body: unknown = {}): Promise<JobReply> {
  const response = await fetch(`/api/${path}`, {
    method: 'POST',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const reply = await response.json().catch(() => ({})) as JobReply
  if (!response.ok || reply.success === false)
    throw new Error(reply.error || `The local agent answered ${response.status}`)
  return reply
}

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/** Resolve once the job is over, reporting each reading on the way. */
async function follow(job: PackageJob, onProgress?: (job: PackageJob) => void): Promise<PackageJob> {
  let current = job
  let misses = 0
  while (!over(current)) {
    onProgress?.(current)
    await pause(window.packageJobs.pollMs)
    try {
      const { jobs = [] } = await post('package-jobs')
      misses = 0
      const found = jobs.find(item => item.id === job.id)
      // The agent restarted and forgot it. The upgrade itself may well have
      // finished, so the page must neither claim success nor failure.
      if (!found) return { ...current, state: 'failed', error: 'Lost track of this update. Refresh to see whether it finished.' }
      current = found
    }
    catch (error) {
      if (++misses >= MAX_MISSES) throw error
    }
  }
  return current
}

window.packageJobs = {
  pollMs: POLL_MS,
  follow,
  async run(path, body, onProgress) {
    const { job } = await post(path, body)
    if (!job) throw new Error('The update did not start')
    return follow(job, onProgress)
  },
  async active() {
    const { jobs = [] } = await post('package-jobs')
    return jobs.filter(job => !over(job))
  },
  async cancel(id) { await post('package-job-cancel', { id }) },
}

declare global {
  interface Window {
    packageJobs: {
      pollMs: number
      follow: (job: PackageJob, onProgress?: (job: PackageJob) => void) => Promise<PackageJob>
      run: (path: string, body: unknown, onProgress?: (job: PackageJob) => void) => Promise<PackageJob>
      active: () => Promise<PackageJob[]>
      cancel: (id: string) => Promise<void>
    }
  }
}

export {}
