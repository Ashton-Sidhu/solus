import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PerformanceObserver } from 'node:perf_hooks'
import { setTimeout as delay } from 'node:timers/promises'
import { getHeapStatistics } from 'node:v8'
import type { HostCpuProfile, HostDiagnostics } from '@solus/contracts/host-resources'
import { logsDir } from '../platform/paths'
import { cpuHotspots } from './cpu-hotspots'
import type { CpuProfiler } from './cpu-profiler'
import { recentFreezes } from './event-loop-stalls'

const WINDOW_MS = 5_000

function mainThreadMs(): number {
  const { user, system } = process.threadCpuUsage()
  return (user + system) / 1_000
}

export class ProcessDiagnostics {
  private gcMs = 0
  private windowStart = { at: performance.now(), mainThreadMs: mainThreadMs(), gcMs: 0 }
  private lastWindow = { mainThreadPercent: 0, gcPercent: 0 }
  private readonly gcObserver = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) this.gcMs += entry.duration
  })
  private readonly timer: ReturnType<typeof setInterval>

  constructor(private readonly profiler: CpuProfiler) {
    this.gcObserver.observe({ entryTypes: ['gc'] })
    this.timer = setInterval(() => this.closeWindow(), WINDOW_MS)
    this.timer.unref()
  }

  read(): HostDiagnostics {
    const heap = getHeapStatistics()
    return {
      sampledAt: Date.now(),
      startedAt: Math.round(Date.now() - process.uptime() * 1_000),
      ...this.lastWindow,
      heapUsedBytes: heap.used_heap_size,
      heapLimitBytes: heap.heap_size_limit,
      residentBytes: process.memoryUsage.rss(),
      freezes: recentFreezes(),
    }
  }

  async recordCpuProfile(seconds: number): Promise<HostCpuProfile> {
    const label = this.profiler.begin()
    await delay(seconds * 1_000)
    const profile = this.profiler.end(label)
    if (!profile) throw new Error('The CPU profile could not be recorded.')
    const startedAt = profile.startTime / 1_000
    const endedAt = profile.endTime / 1_000
    const filePath = join(logsDir(), `cpu-${new Date().toISOString().replaceAll(':', '-')}.cpuprofile`)
    await mkdir(logsDir(), { recursive: true })
    await writeFile(filePath, JSON.stringify(profile), { mode: 0o600 })
    return { durationMs: Math.round(endedAt - startedAt), hotspots: cpuHotspots(profile, { startedAt, endedAt }), filePath }
  }

  stop(): void {
    clearInterval(this.timer)
    this.gcObserver.disconnect()
  }

  private closeWindow(): void {
    const now = { at: performance.now(), mainThreadMs: mainThreadMs(), gcMs: this.gcMs }
    const elapsed = now.at - this.windowStart.at
    this.lastWindow = {
      mainThreadPercent: Math.min(100, Math.round(((now.mainThreadMs - this.windowStart.mainThreadMs) / elapsed) * 100)),
      gcPercent: Math.round(((now.gcMs - this.windowStart.gcMs) / elapsed) * 1_000) / 10,
    }
    this.windowStart = now
  }
}
