import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { availableParallelism, loadavg } from 'node:os'
import { HOST_LOAD_KINDS, type HostLoad, type HostLoadKind } from '@solus/contracts/host-resources'
import { readDiskSpace } from './host-resources'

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
}

export type SevereKinds = ReadonlySet<HostLoadKind>

/** A cause is left only well below where it was entered, so the warning does not flicker. */
const EXIT_RATIO = 0.4
const GiB = 1024 ** 3

function holds(wasSevere: boolean, value: number, threshold: number): boolean {
  return value >= (wasSevere ? threshold * EXIT_RATIO : threshold)
}

/** The severe causes after one sample. A cause with nothing readable keeps its
 *  state: a failed read is no evidence that the problem ended. */
export function nextSevereKinds(previous: SevereKinds, sample: HostLoadSample): Set<HostLoadKind> {
  const next = new Set<HostLoadKind>()
  const was = (kind: HostLoadKind) => previous.has(kind)

  if (sample.memoryFull !== null || sample.darwinMemoryLevel !== null) {
    const linux = sample.memoryFull !== null && holds(was('memory'), sample.memoryFull, 10)
    const darwin = sample.darwinMemoryLevel !== null && sample.darwinMemoryLevel >= 4
    if (linux || darwin) next.add('memory')
  } else if (was('memory')) next.add('memory')

  if (sample.cpuSome !== null) {
    if (holds(was('cpu'), sample.cpuSome, 60)) next.add('cpu')
  } else if (sample.loadPerCpu !== null) {
    if (holds(was('cpu'), sample.loadPerCpu, 3)) next.add('cpu')
  } else if (was('cpu')) next.add('cpu')

  if (sample.diskAvailableBytes !== null && sample.diskTotalBytes !== null) {
    const limit = Math.min(5 * GiB, sample.diskTotalBytes * 0.05)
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

async function sampleHostLoad(): Promise<HostLoadSample> {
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
  private load: HostLoad = { severeSince: {}, diskAvailableBytes: null }
  private lastSampledAt: number | null = null
  private stopTimer: (() => void) | null = null
  private pending: Promise<HostLoad> | null = null
  private readonly sample: () => Promise<HostLoadSample>
  private readonly now: () => number

  constructor(private readonly deps: HostLoadWatchDeps) {
    this.sample = deps.sample ?? sampleHostLoad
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
      .catch((): HostLoadSample => ({ memoryFull: null, darwinMemoryLevel: null, cpuSome: null, loadPerCpu: null, diskAvailableBytes: null, diskTotalBytes: null }))
      .then((sample) => this.apply(sample))
      .finally(() => { this.pending = null })
    return this.pending
  }

  private apply(sample: HostLoadSample): HostLoad {
    const now = this.now()
    const unwatched = this.lastSampledAt === null || now - this.lastSampledAt > EPISODE_GAP_MS
    this.lastSampledAt = now
    this.severe = nextSevereKinds(this.severe, sample)
    const next: HostLoad = {
      severeSince: nextSevereSince(this.load.severeSince, this.severe, now, unwatched),
      diskAvailableBytes: this.severe.has('disk') && sample.diskAvailableBytes !== null
        ? roundCoarsely(sample.diskAvailableBytes)
        : null,
    }
    const changed = JSON.stringify(next) !== JSON.stringify(this.load)
    this.load = next
    if (changed && this.watchers.size > 0) this.deps.publish([...this.watchers], next)
    return next
  }
}
