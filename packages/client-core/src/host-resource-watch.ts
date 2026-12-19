import { MAX_TELEMETRY_HISTORY_POINTS, type HostCpuHotspot, type HostDiagnostics, type HostDiskSpace, type HostResources, type HostTelemetry, type HostTelemetryEvent, type HostTelemetryPoint, type HostTelemetrySample, type HostTelemetryUnavailableReason } from '@solus/contracts/host-resources'
import type { HostApi } from './host-api'
import type { HostEventSubscriber } from './host-event-subscriber'

const REFRESH_MS = 5_000

export function watchHostResources(
  api: Pick<HostApi, 'hostResources'>,
  onSample: (sample: HostResources | null) => void,
): () => void {
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  async function read() {
    const sample = await api.hostResources().catch(() => null)
    if (stopped) return
    onSample(sample)
    timer = setTimeout(read, REFRESH_MS)
  }
  void read()
  return () => {
    stopped = true
    clearTimeout(timer)
  }
}

export function resourceMeterTone(percent: number, severe = false) {
  if (severe || percent >= 90) return 'danger'
  if (percent >= 80) return 'warning'
  return undefined
}

function capacityMeter(available: number, total: number) {
  if (total <= 0) return null
  const used = Math.min(total, Math.max(0, total - available))
  return {
    percent: Math.round(100 * used / total),
    value: `${formatResourceBytes(used)} / ${formatResourceBytes(total)}`,
  }
}

export function hostResourceMeters(sample: HostResources) {
  const cpu = sample.cpuUtilization === null ? null : Math.round(sample.cpuUtilization * 100)
  return {
    cpu: cpu === null ? null : { percent: cpu, value: `${cpu}%` },
    memory: capacityMeter(sample.availableMemoryBytes, sample.totalMemoryBytes),
    disk: sample.disk && capacityMeter(sample.disk.availableBytes, sample.disk.totalBytes),
  }
}

export type HostTelemetryView =
  | { state: 'hidden' }
  | { state: 'loading' }
  | { state: 'live'; sample: HostTelemetrySample | null; history: HostTelemetryPoint[] }
  | { state: 'unavailable'; reason: HostTelemetryUnavailableReason }

export interface HostResourceView {
  telemetry: HostTelemetryView
  diagnostics: HostDiagnostics | null
}

export const EMPTY_HOST_RESOURCE_VIEW: HostResourceView = { telemetry: { state: 'loading' }, diagnostics: null }

export interface HostResourceWatchOptions {
  api: Pick<HostApi, 'hostTelemetrySubscribe' | 'hostTelemetryUnsubscribe' | 'hostDiagnostics'>
  events: HostEventSubscriber
  mayReadProcesses: () => boolean
  onChange: (view: HostResourceView) => void
}

export class HostResourceWatch {
  private view: HostResourceView = EMPTY_HOST_RESOURCE_VIEW
  private timer: ReturnType<typeof setInterval> | null = null
  private stopEvents: (() => void) | null = null
  private subscribed = false

  constructor(private readonly options: HostResourceWatchOptions) {}

  start(): void {
    if (this.timer) return
    this.stopEvents = this.options.events.subscribe('host.telemetry', (event) => this.receive(event))
    this.timer = setInterval(() => this.refresh(), REFRESH_MS)
    this.refresh()
  }

  stop(): void {
    if (!this.timer) return
    clearInterval(this.timer)
    this.timer = null
    this.stopEvents?.()
    this.stopEvents = null
    if (this.subscribed) void this.options.api.hostTelemetryUnsubscribe().catch(() => {})
    this.subscribed = false
  }

  private get running(): boolean {
    return this.timer !== null
  }

  private update(change: Partial<HostResourceView>): void {
    this.view = { ...this.view, ...change }
    this.options.onChange(this.view)
  }

  private refresh(): void {
    void this.refreshTelemetry()
    void this.refreshDiagnostics()
  }

  private async refreshDiagnostics(): Promise<void> {
    if (!this.options.mayReadProcesses()) return
    const diagnostics = await this.options.api.hostDiagnostics().catch(() => null)
    if (this.running) this.update({ diagnostics })
  }

  private async refreshTelemetry(): Promise<void> {
    if (!this.options.mayReadProcesses()) {
      this.update({ telemetry: { state: 'hidden' }, diagnostics: null })
      return
    }
    try {
      const telemetry = await this.options.api.hostTelemetrySubscribe()
      if (!this.running) {
        void this.options.api.hostTelemetryUnsubscribe().catch(() => {})
        return
      }
      this.subscribed = true
      this.update({ telemetry: this.withSample(telemetry) })
    } catch {
    }
  }

  private withSample(telemetry: HostTelemetry): HostTelemetryView {
    if (telemetry.state !== 'live') return telemetry
    const current = this.view.telemetry
    const held = current.state === 'live' ? current.sample : null
    const sample = held && (!telemetry.sample || held.sampledAt > telemetry.sample.sampledAt) ? held : telemetry.sample
    return { state: 'live', sample, history: telemetry.history }
  }

  private receive(event: HostTelemetryEvent): void {
    if (event.state === 'unavailable') {
      this.update({ telemetry: event })
      return
    }
    const current = this.view.telemetry
    const history = current.state === 'live' ? current.history : []
    const point: HostTelemetryPoint = { sampledAt: event.sample.sampledAt, cpuPercent: event.sample.cpuPercent, residentBytes: event.sample.residentBytes }
    this.update({ telemetry: { state: 'live', sample: event.sample, history: [...history, point].slice(-MAX_TELEMETRY_HISTORY_POINTS) } })
  }
}

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB']

export function formatResourceBytes(bytes: number): string {
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value >= 100 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${UNITS[unit]}`
}

export function diskUsedPercent(disk: HostDiskSpace): number {
  return Math.round((1 - disk.availableBytes / disk.totalBytes) * 100)
}

export function diskFreeText(disk: HostDiskSpace): string {
  return `${formatResourceBytes(disk.availableBytes)} free`
}

export function telemetrySummaryText(sample: HostTelemetrySample): string {
  const processes = `${sample.processCount} ${sample.processCount === 1 ? 'process' : 'processes'}`
  return `${Math.round(sample.cpuPercent)}% CPU · ${formatResourceBytes(sample.residentBytes)} · ${processes}`
}

export function telemetryUnavailableText(reason: HostTelemetryUnavailableReason): string {
  return reason === 'missing'
    ? 'This host has no resource monitor. Machine load shows above.'
    : 'The resource monitor stopped. Solus tries again while this page is open.'
}

export function diagnosticsSummaryText(diagnostics: HostDiagnostics): string {
  const heap = `${formatResourceBytes(diagnostics.heapUsedBytes)} of ${formatResourceBytes(diagnostics.heapLimitBytes)} heap`
  return `Main thread ${diagnostics.mainThreadPercent}% busy · ${heap} · ${diagnostics.gcPercent}% of time in garbage collection`
}

export function hotspotText(hotspot: HostCpuHotspot): string {
  const call = hotspot.inside ? `${hotspot.name} → ${hotspot.inside}` : hotspot.name
  return hotspot.place ? `${call} (${hotspot.place})` : call
}

export function telemetryCpuPeak(history: readonly HostTelemetryPoint[]): number {
  return Math.max(100, ...history.map((point) => point.cpuPercent))
}

export function telemetryCpuShares(history: readonly HostTelemetryPoint[]): number[] {
  const peak = telemetryCpuPeak(history)
  return history.map((point) => (point.cpuPercent / peak) * 100)
}
