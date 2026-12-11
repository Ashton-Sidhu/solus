import { Session, type Profiler } from 'node:inspector'
import type { HostCpuHotspot } from '@solus/contracts/host-resources'
import { cpuHotspots } from './cpu-hotspots'

const SAMPLE_INTERVAL_US = 2_000
const WINDOW_MS = 30_000

export class CpuProfiler {
  private session: Session | null = null
  private readonly finished = new Map<string, Profiler.Profile>()
  private labels = 0
  private window: { label: string; startedAt: number } | null = null

  begin(): string {
    if (!this.session) {
      const session = new Session()
      session.connect()
      session.on('Profiler.consoleProfileFinished', ({ params }) => {
        if (params.title) this.finished.set(params.title, params.profile)
      })
      session.post('Profiler.enable')
      session.post('Profiler.setSamplingInterval', { interval: SAMPLE_INTERVAL_US })
      this.session = session
    }
    const label = `solus-${++this.labels}`
    console.profile(label)
    return label
  }

  end(label: string): Profiler.Profile | null {
    console.profileEnd(label)
    const profile = this.finished.get(label) ?? null
    this.finished.clear()
    return profile
  }

  keepWindow(now: number): void {
    if (this.window && now - this.window.startedAt < WINDOW_MS) return
    this.takeWindow(now)
  }

  hotspotsOfLast(durationMs: number, now: number): HostCpuHotspot[] {
    const profile = this.takeWindow(now)
    if (!profile) return []
    const endedAt = profile.endTime / 1_000
    return cpuHotspots(profile, { startedAt: endedAt - durationMs, endedAt })
  }

  private takeWindow(now: number): Profiler.Profile | null {
    const previous = this.window
    this.window = { label: this.begin(), startedAt: now }
    return previous ? this.end(previous.label) : null
  }
}
