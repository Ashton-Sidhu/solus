import { availableParallelism, loadavg } from 'node:os'
import type { HostEventLoopStall } from '@solus/contracts/host-api'
import type { HostFreeze } from '@solus/contracts/host-resources'
import { createLogger, isDebugEnabled } from '../logger'
import { CpuProfiler } from './cpu-profiler'

const log = createLogger('main', 'event-loop-stalls.ts')

const NOTICEABLE_STALL_MS = 5_000
const NOTICEABLE_STALL_MAX_AGE_MS = 5 * 60_000
const MAX_FREEZES = 20

export interface StallMonitorOptions {
  tickMs: number
  logAtMs: number
  monotonicNow: () => number
  wallNow: () => number
  machineLoad: () => { loadAverage?: number; cpuCount: number }
  profiler?: Pick<CpuProfiler, 'keepWindow' | 'hotspotsOfLast'>
}

export class EventLoopStallMonitor {
  private lastCheckAt: number
  private readonly freezes: HostFreeze[] = []
  private noticeable: { stall: HostEventLoopStall; seenAt: number } | null = null

  constructor(private readonly options: StallMonitorOptions) {
    this.lastCheckAt = options.monotonicNow()
  }

  check(): void {
    const now = this.options.monotonicNow()
    const stalledMs = Math.round(now - this.lastCheckAt - this.options.tickMs)
    this.lastCheckAt = now
    if (stalledMs < this.options.logAtMs) {
      this.options.profiler?.keepWindow(now)
      return
    }
    const load = this.options.machineLoad()
    const hotspots = this.options.profiler?.hotspotsOfLast(stalledMs + this.options.tickMs, now) ?? []
    log.warn('event_loop_stalled', { stalledMs, ...load, ...(hotspots.length > 0 && { hotspots }) })
    this.freezes.unshift({ endedAt: this.options.wallNow(), durationMs: stalledMs, hotspots })
    if (this.freezes.length > MAX_FREEZES) this.freezes.pop()
    if (stalledMs < NOTICEABLE_STALL_MS) return
    const stall: HostEventLoopStall = { endedAt: this.options.wallNow(), durationMs: stalledMs, cpuCount: load.cpuCount }
    if (load.loadAverage !== undefined) stall.loadAverage = Math.round(load.loadAverage * 10) / 10
    this.noticeable = { stall, seenAt: now }
  }

  recentFreezes(): HostFreeze[] {
    return [...this.freezes]
  }

  recentStall(): HostEventLoopStall | undefined {
    this.check()
    if (!this.noticeable) return undefined
    return this.options.monotonicNow() - this.noticeable.seenAt <= NOTICEABLE_STALL_MAX_AGE_MS ? this.noticeable.stall : undefined
  }
}

let current: EventLoopStallMonitor | null = null

export function useEventLoopStallMonitor(monitor: EventLoopStallMonitor | null): void {
  current = monitor
}

export function recentEventLoopStall(): HostEventLoopStall | undefined {
  return current?.recentStall()
}

export function recentFreezes(): HostFreeze[] {
  return current?.recentFreezes() ?? []
}

export const hostCpuProfiler = new CpuProfiler()

export function watchEventLoopStalls(): void {
  if (current) return
  const debug = isDebugEnabled()
  if (debug) hostCpuProfiler.keepWindow(performance.now())
  const monitor = new EventLoopStallMonitor({
    tickMs: debug ? 50 : 1_000,
    logAtMs: debug ? 100 : 250,
    monotonicNow: () => performance.now(),
    wallNow: Date.now,
    profiler: debug ? hostCpuProfiler : undefined,
    machineLoad: () => {
      const loadAverage = loadavg()[0] || undefined
      return loadAverage === undefined ? { cpuCount: availableParallelism() } : { loadAverage, cpuCount: availableParallelism() }
    },
  })
  useEventLoopStallMonitor(monitor)
  setInterval(() => monitor.check(), debug ? 50 : 1_000).unref()
}
