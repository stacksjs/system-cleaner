import type { CpuMetrics, HealthScore, MemoryMetrics, DiskIoMetrics, BatteryMetrics } from './types'

/** Points on a penalty curve: at this load, this many points come off. */
type Curve = ReadonlyArray<readonly [load: number, penalty: number]>

const CPU_CURVE: Curve = [[30, 0], [70, 15], [100, 30]]
const MEMORY_CURVE: Curve = [[50, 0], [80, 12], [100, 25]]
const DISK_CURVE: Curve = [[70, 0], [90, 10], [100, 20]]
const TEMPERATURE_CURVE: Curve = [[60, 0], [85, 7], [100, 15]]

/**
 * Read a penalty off a curve, flat before its first point and after its last.
 *
 * Each band used to be its own formula that started again from zero, so 70%
 * CPU cost 15 points and 72% cost 2: the score improved as the machine got
 * busier. Interpolating between shared points makes that unwritable, as long
 * as the points themselves only go up.
 */
function penaltyAt(load: number, curve: Curve): number {
  // A reading that failed is not evidence of load.
  if (!Number.isFinite(load) || load <= curve[0][0])
    return 0
  for (let i = 1; i < curve.length; i++) {
    const [from, low] = curve[i - 1]
    const [to, high] = curve[i]
    if (load <= to)
      return Math.round(low + ((load - from) / (to - from)) * (high - low))
  }
  return curve[curve.length - 1][1]
}

export interface LoadReadings {
  /** CPU in use, 0-100. */
  cpuPercent: number
  /** Memory in use, 0-100. */
  memoryPercent: number
  /** How full the disk is, 0-100. With several, the fullest. */
  diskPercent: number
  /** Enabled startup items, where they are known. */
  startupItemCount?: number
}

export interface LoadScore {
  /** 0-100, higher is healthier. Never rises as any reading rises. */
  score: number
  /** What each reading took off. */
  penalties: { cpu: number, memory: number, disk: number, startup: number }
}

/**
 * Score a machine from how loaded it is.
 *
 * The one place these thresholds live. The dashboard and
 * {@link calculateHealthScore} each had a copy, with the same bug in both.
 */
export function scoreLoad(readings: LoadReadings): LoadScore {
  const startupItems = readings.startupItemCount ?? 0
  const penalties = {
    cpu: penaltyAt(readings.cpuPercent, CPU_CURVE),
    memory: penaltyAt(readings.memoryPercent, MEMORY_CURVE),
    disk: penaltyAt(readings.diskPercent, DISK_CURVE),
    startup: startupItems > 20 ? Math.min(5, Math.floor((startupItems - 20) / 10)) : 0,
  }
  const total = penalties.cpu + penalties.memory + penalties.disk + penalties.startup
  return { score: Math.max(0, 100 - total), penalties }
}

/**
 * Calculate a composite health score (0-100) from system metrics.
 *
 * Matches Mole's weighted algorithm:
 *   CPU:     30%  (threshold: 30% normal, 70% high)
 *   Memory:  25%  (threshold: 50% normal, 80% high + pressure)
 *   Disk:    20%  (threshold: 70% warn, 90% critical)
 *   Thermal: 15%  (threshold: 60°C normal, 85°C high)
 *   IO:      10%  (threshold: 50 MB/s normal, 150 MB/s high)
 */
export function calculateHealthScore(
  cpu: CpuMetrics,
  memory: MemoryMetrics,
  disk: DiskIoMetrics,
  battery: BatteryMetrics | null,
  startupItemCount = 0,
): HealthScore {
  const factors: HealthScore['factors'] = []

  const fullest = disk.partitions.reduce<DiskIoMetrics['partitions'][number] | null>(
    (worst, partition) => !worst || partition.usedPercent > worst.usedPercent ? partition : worst,
    null,
  )
  const load = scoreLoad({
    cpuPercent: cpu.usagePercent,
    memoryPercent: memory.usagePercent,
    diskPercent: fullest?.usedPercent ?? 0,
    startupItemCount,
  })
  let score = load.score

  // ── CPU (weight: 30) ───────────────────────────────────────
  if (load.penalties.cpu > 0)
    factors.push({ name: 'CPU', impact: load.penalties.cpu, description: `CPU at ${cpu.usagePercent}%` })

  // Load average relative to cores
  const loadRatio = cpu.loadAvg5 / Math.max(cpu.logicalCores, 1)
  if (loadRatio > 2) {
    const penalty = Math.min(10, Math.round((loadRatio - 2) * 5))
    score -= penalty
    factors.push({ name: 'Load', impact: penalty, description: `Load ${cpu.loadAvg5.toFixed(1)} (${loadRatio.toFixed(1)}x cores)` })
  }

  // ── Memory (weight: 25) ────────────────────────────────────
  if (load.penalties.memory >= 3)
    factors.push({ name: 'Memory', impact: load.penalties.memory, description: `Memory at ${memory.usagePercent}%` })

  // Memory pressure adds extra penalty
  if (memory.pressure === 'critical') {
    score -= 15
    factors.push({ name: 'Memory Pressure', impact: 15, description: 'Critical memory pressure' })
  }
  else if (memory.pressure === 'warning') {
    score -= 5
    factors.push({ name: 'Memory Pressure', impact: 5, description: 'Warning memory pressure' })
  }

  // Swap over 2GB is a strong signal
  if (memory.swapUsedBytes > 2e9) {
    const swapGB = memory.swapUsedBytes / 1e9
    const penalty = Math.min(10, Math.round(swapGB * 3))
    score -= penalty
    factors.push({ name: 'Swap', impact: penalty, description: `${swapGB.toFixed(1)} GB swap used` })
  }

  // ── Disk (weight: 20) — worst partition determines penalty ──
  if (fullest && load.penalties.disk > 0) {
    const free = fullest.usedPercent > 90 ? `, ${formatGB(fullest.freeBytes)} free` : ''
    factors.push({ name: 'Disk', impact: load.penalties.disk, description: `${fullest.mountPoint} at ${fullest.usedPercent}%${free}` })
  }

  // ── Thermal (weight: 15) — via CPU temperature ─────────────
  if (cpu.temperature !== undefined) {
    const penalty = penaltyAt(cpu.temperature, TEMPERATURE_CURVE)
    score -= penalty
    if (penalty >= 3)
      factors.push({ name: 'Temperature', impact: penalty, description: `CPU at ${cpu.temperature.toFixed(0)}°C${cpu.temperature >= 85 ? ', overheating' : ''}` })
  }

  // ── Disk IO (weight: 10) ───────────────────────────────────
  const totalIo = disk.partitions.reduce((sum, p) => sum + p.readBytesPerSec + p.writeBytesPerSec, 0)
  const ioMBps = totalIo / 1e6
  if (ioMBps > 150) {
    const penalty = Math.min(10, Math.round(((ioMBps - 150) / 150) * 10))
    score -= penalty
    factors.push({ name: 'Disk IO', impact: penalty, description: `Heavy disk IO: ${ioMBps.toFixed(0)} MB/s` })
  }

  // ── Startup items ──────────────────────────────────────────
  if (load.penalties.startup > 0)
    factors.push({ name: 'Startup', impact: load.penalties.startup, description: `${startupItemCount} startup items` })

  // ── Battery health ─────────────────────────────────────────
  if (battery?.isPresent && battery.healthPercent < 80) {
    const penalty = Math.min(5, Math.round((80 - battery.healthPercent) * 0.25))
    score -= penalty
    factors.push({ name: 'Battery', impact: penalty, description: `Battery health at ${battery.healthPercent}%` })
  }

  // ── Final score ────────────────────────────────────────────
  score = Math.max(0, Math.min(100, score))

  let label: HealthScore['label']
  let color: string

  if (score >= 90) {
    label = 'Excellent'
    color = '#34c759'
  }
  else if (score >= 75) {
    label = 'Good'
    color = '#30d158'
  }
  else if (score >= 60) {
    label = 'Fair'
    color = '#ff9f0a'
  }
  else if (score >= 40) {
    label = 'Poor'
    color = '#ff453a'
  }
  else {
    label = 'Critical'
    color = '#ff453a'
  }

  return { score, label, color, factors }
}

function formatGB(bytes: number): string {
  return `${(bytes / 1e9).toFixed(1)} GB`
}
