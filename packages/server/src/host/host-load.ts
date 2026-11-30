import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { availableParallelism, loadavg, totalmem } from 'node:os'
import {
  HOST_LOAD_KINDS,
  HOST_LOAD_SEVERE,
  type HostLoad,
  type HostLoadKind,
  type HostCpuReading,
  type HostDiskReading,
  type HostLoadReadings,
  type HostMemoryReading,
} from '@solus/contracts/host-resources'
import { cpuUtilizationBetween, readAvailableMemory, readCpuCounters, readDiskSpace, type CpuCounters } from './host-resources'

/**
 * Machine load warnings (docs/host-load-warnings.md). The grading is adapted
 * from T3 Code `HostResources.ts` (MIT, see resources/licenses/t3code-resource-monitor.txt):
 * only stalling counts, a busy machine is working as intended.
 */

/** What one sample could read. Null is "could not read", never "calm". */
export interface HostLoadSample {
  /** Linux PSI `memory full avg10`: the percent of time every task waited for memory. */
  memoryFull: number | null
  /** macOS `kern.memorystatus_vm_pressure_level`: 1 normal, 2 warning, 4 critical. */
  darwinMemoryLevel: number | null
  /** Linux PSI `cpu some avg60`: a minute, so a build's burst is not an overload. */
  cpuSome: number | null
  /** The one-minute load average per CPU, where PSI is missing. */
  loadPerCpu: number | null
  diskAvailableBytes: number | null
  diskTotalBytes: number | null
  cpuCount: number
  /** 0 to 1 over the whole machine since the previous sample; null for the first one. */
  cpuUtilization: number | null
}

/** Memory in use is read only while memory is severe: on macOS it costs a process. */
export interface HostMemorySample {
  availableBytes: number | null
  totalBytes: number
}

export type SevereKinds = ReadonlySet<HostLoadKind>

/** A cause is left only well below where it was entered, so the warning does not flicker. */
const EXIT_RATIO = 0.4
const GiB = 1024 ** 3

/** The free space under which a disk is severe: 5 GiB, or 5 % of a smaller disk. */
export function diskWarnBelowBytes(totalBytes: number): number {
  return Math.min(5 * GiB, totalBytes * 0.05)
}

function holds(wasSevere: boolean, value: number, threshold: number): boolean {
  return value >= (wasSevere ? threshold * EXIT_RATIO : threshold)
}

/** The severe causes after one sample. A cause with nothing readable keeps its
 *  state: a failed read is no evidence that the problem ended. */
export function nextSevereKinds(previous: SevereKinds, sample: HostLoadSample): Set<HostLoadKind> {
  const next = new Set<HostLoadKind>()
  const was = (kind: HostLoadKind) => previous.has(kind)

  if (sample.memoryFull !== null || sample.darwinMemoryLevel !== null) {
    const linux = sample.memoryFull !== null && holds(was('memory'), sample.memoryFull, HOST_LOAD_SEVERE.memoryStalledPercent)
    const darwin = sample.darwinMemoryLevel !== null && sample.darwinMemoryLevel >= HOST_LOAD_SEVERE.darwinMemoryLevel
    if (linux || darwin) next.add('memory')
  } else if (was('memory')) next.add('memory')

  if (sample.cpuSome !== null) {
    if (holds(was('cpu'), sample.cpuSome, HOST_LOAD_SEVERE.cpuWaitingPercent)) next.add('cpu')
  } else if (sample.loadPerCpu !== null) {
    if (holds(was('cpu'), sample.loadPerCpu, HOST_LOAD_SEVERE.loadPerCpu)) next.add('cpu')
  } else if (was('cpu')) next.add('cpu')

  if (sample.diskAvailableBytes !== null && sample.diskTotalBytes !== null) {
    const limit = diskWarnBelowBytes(sample.diskTotalBytes)
    if (sample.diskAvailableBytes < (was('disk') ? limit * 1.25 : limit)) next.add('disk')
  } else if (was('disk')) next.add('disk')

  return next
}

/** Sampling stops while no client watches. After a longer gap a problem may
 *  have cleared and returned unseen, so each severe cause starts a new episode. */
export const EPISODE_GAP_MS = 30_000

/** The episode start of each severe cause: kept while it stays severe and
 *  sampling continued, else this sample's time. */
export function nextSevereSince(
  previous: HostLoad['severeSince'],
  severe: SevereKinds,
  now: number,
  unwatched: boolean,
): HostLoad['severeSince'] {
  const since: HostLoad['severeSince'] = {}
  for (const kind of HOST_LOAD_KINDS) {
    if (severe.has(kind)) since[kind] = (unwatched ? undefined : previous[kind]) ?? now
  }
  return since
}

/** Up to about an eighth coarser, so a slowly filling disk does not push an update every sample. */
export function roundCoarsely(bytes: number): number {
  if (!Number.isFinite(bytes) || bytes <= 0) return 0
  const step = 2 ** Math.max(20, Math.floor(Math.log2(bytes)) - 3)
  return Math.ceil(bytes / step) * step
}

const roundTo = (value: number, step: number) => Math.round(value / step) * step

function memoryReading(sample: HostLoadSample, memory: HostMemorySample | null): HostMemoryReading | undefined {
  if (!memory) return undefined
  return {
    availableBytes: memory.availableBytes === null ? null : roundCoarsely(memory.availableBytes),
    totalBytes: memory.totalBytes,
    stalledPercent: sample.memoryFull === null ? null : roundTo(sample.memoryFull, 5),
    pressureLevel: sample.darwinMemoryLevel,
  }
}

function diskReading(sample: HostLoadSample): HostDiskReading | undefined {
  if (sample.diskAvailableBytes === null || sample.diskTotalBytes === null) return undefined
  return {
    availableBytes: roundCoarsely(sample.diskAvailableBytes),
    totalBytes: sample.diskTotalBytes,
    warnBelowBytes: diskWarnBelowBytes(sample.diskTotalBytes),
  }
}

function cpuReading(sample: HostLoadSample): HostCpuReading | undefined {
  if (sample.cpuSome === null && sample.loadPerCpu === null && sample.cpuUtilization === null) return undefined
  return {
    utilization: sample.cpuUtilization === null ? null : Math.round(sample.cpuUtilization * 20) / 20,
    cpuCount: sample.cpuCount,
    waitingPercent: sample.cpuSome === null ? null : roundTo(sample.cpuSome, 5),
    // The load average stands in only where PSI is missing.
    loadPerCpu: sample.cpuSome === null && sample.loadPerCpu !== null ? roundTo(sample.loadPerCpu, 0.5) : null,
  }
}

/**
 * The readings behind each severe cause, rounded so that a reading that moves
 * a little sends no event. A cause that this sample could not read keeps its
 * previous reading, as it keeps its state.
 */
export function loadReadings(
  severe: SevereKinds,
  sample: HostLoadSample,
  memory: HostMemorySample | null,
  previous: HostLoadReadings | undefined,
): HostLoadReadings {
  const next: HostLoadReadings = {
    memory: severe.has('memory') ? (memoryReading(sample, memory) ?? previous?.memory) : undefined,
    disk: severe.has('disk') ? (diskReading(sample) ?? previous?.disk) : undefined,
    cpu: severe.has('cpu') ? (cpuReading(sample) ?? previous?.cpu) : undefined,
  }
  // A calm cause is absent, not undefined, so equal loads compare equal.
  return Object.fromEntries(Object.entries(next).filter(([, reading]) => reading !== undefined))
}

/** One value of a PSI file line, such as `avg10` of `full`. */
export function psiValue(text: string, line: 'some' | 'full', field: 'avg10' | 'avg60'): number | null {
  const value = new RegExp(`^${line} .*\\b${field}=([0-9.]+)`, 'm').exec(text)?.[1]
  return value === undefined ? null : Number(value)
}

function sysctlMemoryLevel(): Promise<number | null> {
  return new Promise((resolve) => {
    execFile('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_vm_pressure_level'], { timeout: 1_000 }, (error, stdout) => {
      const level = Number(stdout.trim())
      resolve(error || !Number.isFinite(level) ? null : level)
    })
  })
}

/** CPU use is the difference of two counter reads. A gap longer than an
 *  episode gap is not a current reading, so it gives none. */
function createHostLoadSampler(): () => Promise<HostLoadSample> {
  let last: { at: number; counters: CpuCounters } | null = null
  return async () => {
    const counters = readCpuCounters()
    const at = Date.now()
    const cpuUtilization = last && at - last.at <= EPISODE_GAP_MS ? cpuUtilizationBetween(last.counters, counters) : null
    last = { at, counters }
    return { ...(await sampleHostLoad()), cpuCount: counters.count, cpuUtilization }
  }
}

async function readMemory(): Promise<HostMemorySample> {
  const totalBytes = totalmem()
  return { availableBytes: Math.min(totalBytes, Math.max(0, await readAvailableMemory())), totalBytes }
}

async function sampleHostLoad(): Promise<Omit<HostLoadSample, 'cpuCount' | 'cpuUtilization'>> {
  const linux = process.platform === 'linux'
  const [memoryPsi, cpuPsi, darwinMemoryLevel, disk] = await Promise.all([
    linux ? readFile('/proc/pressure/memory', 'utf8').catch(() => '') : '',
    linux ? readFile('/proc/pressure/cpu', 'utf8').catch(() => '') : '',
    process.platform === 'darwin' ? sysctlMemoryLevel() : null,
    readDiskSpace(),
  ])
  // Windows has no load average and reports 0, which a running machine never shows elsewhere.
  const load = loadavg()[0]
  return {
    memoryFull: psiValue(memoryPsi, 'full', 'avg10'),
    darwinMemoryLevel,
    cpuSome: psiValue(cpuPsi, 'some', 'avg60'),
    loadPerCpu: load ? load / availableParallelism() : null,
    diskAvailableBytes: disk?.availableBytes ?? null,
    diskTotalBytes: disk?.totalBytes ?? null,
  }
}

const SAMPLE_INTERVAL_MS = 5_000

export interface HostLoadWatchDeps {
  sample?: () => Promise<HostLoadSample>
  readMemory?: () => Promise<HostMemorySample>
  publish: (clientIds: string[], load: HostLoad) => void
  now?: () => number
  /** Calls `tick` every `ms` until the answer is called. */
  every?: (tick: () => void, ms: number) => () => void
}

function every(tick: () => void, ms: number): () => void {
  const timer = setInterval(tick, ms)
  timer.unref()
  return () => clearInterval(timer)
}

/**
 * Samples the machine every 5 s while a client watches, and tells the watchers
 * when a severe cause starts or ends. With no watcher it reads nothing.
 */
export class HostLoadWatch {
  private readonly watchers = new Set<string>()
  private severe: SevereKinds = new Set()
  private load: HostLoad = { severeSince: {}, diskAvailableBytes: null, readings: {} }
  private lastSampledAt: number | null = null
  private stopTimer: (() => void) | null = null
  private pending: Promise<HostLoad> | null = null
  private readonly sample: () => Promise<HostLoadSample>
  private readonly readMemory: () => Promise<HostMemorySample>
  private readonly now: () => number

  constructor(private readonly deps: HostLoadWatchDeps) {
    this.sample = deps.sample ?? createHostLoadSampler()
    this.readMemory = deps.readMemory ?? readMemory
    this.now = deps.now ?? Date.now
  }

  /** Start or keep watching. Idempotent; answers the load now. */
  async watch(clientId: string): Promise<HostLoad> {
    this.watchers.add(clientId)
    if (this.stopTimer) return this.pending ?? this.load
    this.stopTimer = (this.deps.every ?? every)(() => { void this.read() }, SAMPLE_INTERVAL_MS)
    return this.read()
  }

  unwatch(clientId: string): void {
    this.watchers.delete(clientId)
    if (this.watchers.size > 0 || !this.stopTimer) return
    this.stopTimer()
    this.stopTimer = null
  }

  private read(): Promise<HostLoad> {
    this.pending ??= this.sample()
      .catch((): HostLoadSample => ({ memoryFull: null, darwinMemoryLevel: null, cpuSome: null, loadPerCpu: null, diskAvailableBytes: null, diskTotalBytes: null, cpuCount: 0, cpuUtilization: null }))
      .then(async (sample) => {
        const severe = nextSevereKinds(this.severe, sample)
        const memory = severe.has('memory') ? await this.readMemory().catch(() => null) : null
        return this.apply(sample, severe, memory)
      })
      .finally(() => { this.pending = null })
    return this.pending
  }

  private apply(sample: HostLoadSample, severe: SevereKinds, memory: HostMemorySample | null): HostLoad {
    const now = this.now()
    const unwatched = this.lastSampledAt === null || now - this.lastSampledAt > EPISODE_GAP_MS
    this.lastSampledAt = now
    this.severe = severe
    const next: HostLoad = {
      severeSince: nextSevereSince(this.load.severeSince, this.severe, now, unwatched),
      diskAvailableBytes: this.severe.has('disk') && sample.diskAvailableBytes !== null
        ? roundCoarsely(sample.diskAvailableBytes)
        : null,
      readings: loadReadings(this.severe, sample, memory, this.load.readings),
    }
    const changed = JSON.stringify(next) !== JSON.stringify(this.load)
    this.load = next
    if (changed && this.watchers.size > 0) this.deps.publish([...this.watchers], next)
    return next
  }
}
