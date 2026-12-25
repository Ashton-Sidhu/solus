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
import { readMountedDisks } from './mounted-disks'
import { readSolusFootprint, visibleFootprint, type SolusFootprint, type VisibleSessions } from './agent-memory'

export interface HostLoadSample {
  mountedDisks?: HostLoad['mountedDisks']
  memoryFull: number | null
  darwinMemoryLevel: number | null
  cpuSome: number | null
  loadPerCpu: number | null
  diskAvailableBytes: number | null
  diskTotalBytes: number | null
  cpuCount: number
  cpuUtilization: number | null
  windows?: { minuteCpuUtilization: number | null; memory: HostMemorySample }
}

export interface HostMemorySample {
  availableBytes: number | null
  totalBytes: number
}

export type SevereKinds = ReadonlySet<HostLoadKind>

const EXIT_RATIO = 0.4
const GiB = 1024 ** 3

export function diskWarnBelowBytes(totalBytes: number): number {
  return Math.min(5 * GiB, totalBytes * 0.05)
}

export function windowsMemoryWarnBelowBytes(totalBytes: number): number {
  return Math.min(GiB, totalBytes * 0.05)
}

const WINDOWS_CPU_EXIT = 0.75
const WINDOWS_MEMORY_EXIT_RATIO = 1.5

function holds(wasSevere: boolean, value: number, threshold: number): boolean {
  return value >= (wasSevere ? threshold * EXIT_RATIO : threshold)
}

function underPressure(level: number | null): boolean {
  return level === 2 || level === 4
}

function memorySevere(was: boolean, sample: HostLoadSample, footprint?: SolusFootprint | null): boolean {
  if (sample.windows) {
    const { availableBytes, totalBytes } = sample.windows.memory
    if (availableBytes === null) return was
    return availableBytes < windowsMemoryWarnBelowBytes(totalBytes) * (was ? WINDOWS_MEMORY_EXIT_RATIO : 1)
  }
  if (sample.memoryFull === null && sample.darwinMemoryLevel === null) return was
  const linux = sample.memoryFull !== null && holds(was, sample.memoryFull, HOST_LOAD_SEVERE.memoryStalledPercent)
  const darwin = underPressure(sample.darwinMemoryLevel) && (footprint?.totalBytes ?? 0) > HOST_LOAD_SEVERE.darwinMemoryLimitBytes
  return linux || darwin
}

function cpuSevere(was: boolean, sample: HostLoadSample): boolean {
  if (sample.windows) {
    const busy = sample.windows.minuteCpuUtilization
    return busy !== null && busy >= (was ? WINDOWS_CPU_EXIT : HOST_LOAD_SEVERE.windowsCpuUtilization)
  }
  if (sample.cpuSome !== null) return holds(was, sample.cpuSome, HOST_LOAD_SEVERE.cpuWaitingPercent)
  if (sample.loadPerCpu !== null) return holds(was, sample.loadPerCpu, HOST_LOAD_SEVERE.loadPerCpu)
  return was
}

function diskSevere(was: boolean, sample: HostLoadSample): boolean {
  if (sample.diskAvailableBytes === null || sample.diskTotalBytes === null) return was
  const limit = diskWarnBelowBytes(sample.diskTotalBytes)
  return sample.diskAvailableBytes < (was ? limit * 1.25 : limit)
}

export function nextSevereKinds(previous: SevereKinds, sample: HostLoadSample, footprint?: SolusFootprint | null): Set<HostLoadKind> {
  const next = new Set<HostLoadKind>()
  if (memorySevere(previous.has('memory'), sample, footprint)) next.add('memory')
  if (cpuSevere(previous.has('cpu'), sample)) next.add('cpu')
  if (diskSevere(previous.has('disk'), sample)) next.add('disk')
  return next
}

export const EPISODE_GAP_MS = 30_000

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
    warnBelowBytes: sample.windows && windowsMemoryWarnBelowBytes(memory.totalBytes),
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
  const utilization = sample.windows ? sample.windows.minuteCpuUtilization : sample.cpuUtilization
  if (sample.cpuSome === null && sample.loadPerCpu === null && utilization === null) return undefined
  return {
    utilization: utilization === null ? null : Math.round(utilization * 20) / 20,
    cpuCount: sample.cpuCount,
    waitingPercent: sample.cpuSome === null ? null : roundTo(sample.cpuSome, 5),
    loadPerCpu: sample.cpuSome === null && sample.loadPerCpu !== null ? roundTo(sample.loadPerCpu, 0.5) : null,
    warnAtUtilization: sample.windows && HOST_LOAD_SEVERE.windowsCpuUtilization,
  }
}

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
  return Object.fromEntries(Object.entries(next).filter(([, reading]) => reading !== undefined))
}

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

const MINUTE_MS = 60_000

export class MinuteCpuUtilization {
  private samples: Array<{ at: number; counters: CpuCounters }> = []

  add(at: number, counters: CpuCounters): number | null {
    const last = this.samples.at(-1)
    if (last && (at < last.at || at - last.at > EPISODE_GAP_MS)) this.samples = []
    this.samples.push({ at, counters })
    while (this.samples.length > 1 && at - this.samples[1].at >= MINUTE_MS) this.samples.shift()
    const [first] = this.samples
    return at - first.at >= MINUTE_MS ? cpuUtilizationBetween(first.counters, counters) : null
  }
}

function createHostLoadSampler(): () => Promise<HostLoadSample> {
  let last: { at: number; counters: CpuCounters } | null = null
  const minute = process.platform === 'win32' ? new MinuteCpuUtilization() : null
  return async () => {
    const counters = readCpuCounters()
    const at = Date.now()
    const cpuUtilization = last && at - last.at <= EPISODE_GAP_MS ? cpuUtilizationBetween(last.counters, counters) : null
    last = { at, counters }
    const windows = minute ? { minuteCpuUtilization: minute.add(at, counters), memory: await readMemory() } : undefined
    return { ...(await sampleHostLoad()), cpuCount: counters.count, cpuUtilization, windows }
  }
}

async function readMemory(): Promise<HostMemorySample> {
  const totalBytes = totalmem()
  return { availableBytes: Math.min(totalBytes, Math.max(0, await readAvailableMemory())), totalBytes }
}

async function sampleHostLoad(): Promise<Omit<HostLoadSample, 'cpuCount' | 'cpuUtilization'>> {
  const linux = process.platform === 'linux'
  const [memoryPsi, cpuPsi, darwinMemoryLevel, disk, mountedDisks] = await Promise.all([
    linux ? readFile('/proc/pressure/memory', 'utf8').catch(() => '') : '',
    linux ? readFile('/proc/pressure/cpu', 'utf8').catch(() => '') : '',
    process.platform === 'darwin' ? sysctlMemoryLevel() : null,
    readDiskSpace(),
    readMountedDisks(),
  ])
  const load = loadavg()[0]
  return {
    mountedDisks,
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
  readFootprint?: () => Promise<SolusFootprint | null>
  sample?: () => Promise<HostLoadSample>
  readMemory?: () => Promise<HostMemorySample>
  publish: (clientIds: string[], load: HostLoad) => void
  now?: () => number
  every?: (tick: () => void, ms: number) => () => void
}

function every(tick: () => void, ms: number): () => void {
  const timer = setInterval(tick, ms)
  timer.unref()
  return () => clearInterval(timer)
}

interface Watcher {
  readSessions?: VisibleSessions
  load?: HostLoad
}

export class HostLoadWatch {
  private readonly watchers = new Map<string, Watcher>()
  private footprint: SolusFootprint | null = null
  private macWarning: { since: number; lastSeen: number; critical: boolean } | null = null
  private severe: SevereKinds = new Set()
  private load: HostLoad = { severeSince: {}, diskAvailableBytes: null, readings: {} }
  private lastSampledAt: number | null = null
  private stopTimer: (() => void) | null = null
  private pending: Promise<void> | null = null
  private readonly sample: () => Promise<HostLoadSample>
  private readonly readMemory: () => Promise<HostMemorySample>
  private readonly now: () => number

  constructor(private readonly deps: HostLoadWatchDeps) {
    this.sample = deps.sample ?? createHostLoadSampler()
    this.readMemory = deps.readMemory ?? readMemory
    this.now = deps.now ?? Date.now
  }

  async watch(clientId: string, readSessions?: VisibleSessions): Promise<HostLoad> {
    const watcher: Watcher = { readSessions }
    this.watchers.set(clientId, watcher)
    if (!this.stopTimer) {
      this.stopTimer = (this.deps.every ?? every)(() => { void this.read() }, SAMPLE_INTERVAL_MS)
      await this.read()
    } else if (this.pending) await this.pending
    if (!watcher.load) watcher.load = await this.visibleLoad(watcher)
    return watcher.load
  }

  unwatch(clientId: string): void {
    this.watchers.delete(clientId)
    if (this.watchers.size > 0 || !this.stopTimer) return
    this.stopTimer()
    this.stopTimer = null
  }

  private read(): Promise<void> {
    this.pending ??= this.sample()
      .catch((): HostLoadSample => ({ memoryFull: null, darwinMemoryLevel: null, cpuSome: null, loadPerCpu: null, diskAvailableBytes: null, diskTotalBytes: null, cpuCount: 0, cpuUtilization: null }))
      .then(async (sample) => {
        const level = sample.darwinMemoryLevel
        const footprint = underPressure(level) && this.watchers.size
          ? await (this.deps.readFootprint ?? readSolusFootprint)().catch(() => null) : null
        const severe = nextSevereKinds(this.severe, sample, footprint)
        if (level === null && this.load.darwinMemoryLevel !== undefined) severe.delete('memory')
        const memory = severe.has('memory')
          ? sample.windows?.memory ?? await this.readMemory().catch(() => ({ totalBytes: totalmem(), availableBytes: null }))
          : null
        this.footprint = severe.has('memory') ? footprint : null
        await this.apply(sample, severe, memory)
      })
      .finally(() => { this.pending = null })
    return this.pending
  }

  private async visibleLoad(watcher: Watcher): Promise<HostLoad> {
    const load = this.load
    const memory = load.readings.memory
    if (!this.footprint || !memory) return load
    const solus = await visibleFootprint(this.footprint, watcher.readSessions)
    return { ...load, readings: { ...load.readings, memory: { ...memory, solus } } }
  }

  private episodeStarts(level: number | null, severe: SevereKinds): HostLoad['severeSince'] {
    const now = this.now()
    const unwatched = this.lastSampledAt === null || now - this.lastSampledAt > EPISODE_GAP_MS
    this.lastSampledAt = now
    if (unwatched || (level === 1 && this.load.darwinMemoryLevel === 1)) this.macWarning = null
    const severeSince = nextSevereSince(this.load.severeSince, severe, now, unwatched)
    if (this.footprint) {
      const last = this.macWarning
      const critical = level === 4
      const since = !last || now - last.lastSeen > EPISODE_GAP_MS || (critical && !last.critical) ? now : last.since
      this.macWarning = { since, lastSeen: now, critical }
      severeSince.memory = since
    }
    return severeSince
  }

  private async apply(sample: HostLoadSample, severe: SevereKinds, memory: HostMemorySample | null): Promise<void> {
    this.severe = severe
    const next: HostLoad = {
      severeSince: this.episodeStarts(sample.darwinMemoryLevel, severe),
      darwinMemoryLevel: sample.darwinMemoryLevel ?? undefined,
      diskAvailableBytes: this.severe.has('disk') && sample.diskAvailableBytes !== null
        ? roundCoarsely(sample.diskAvailableBytes)
        : null,
      mountedDisks: sample.mountedDisks,
      dataDisk: sample.diskTotalBytes !== null && sample.diskAvailableBytes !== null
        ? { totalBytes: sample.diskTotalBytes, availableBytes: sample.diskAvailableBytes }
        : undefined,
      readings: loadReadings(this.severe, sample, memory, this.load.readings),
    }
    if (next.dataDisk && next.mountedDisks === this.load.mountedDisks &&
      this.load.dataDisk?.totalBytes === next.dataDisk.totalBytes) next.dataDisk = this.load.dataDisk
    const changed = JSON.stringify(next) !== JSON.stringify(this.load)
    this.load = next
    if (!this.footprint) {
      if (changed && this.watchers.size > 0) this.deps.publish([...this.watchers.keys()], next)
      for (const watcher of this.watchers.values()) watcher.load = next
      return
    }
    await Promise.all([...this.watchers].map(async ([clientId, watcher]) => {
      const visible = await this.visibleLoad(watcher)
      if (this.watchers.get(clientId) !== watcher) return
      if (JSON.stringify(visible) !== JSON.stringify(watcher.load)) this.deps.publish([clientId], visible)
      watcher.load = visible
    }))
  }
}
