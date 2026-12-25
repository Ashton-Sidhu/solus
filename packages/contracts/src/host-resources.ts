import type { AgentId } from './types'

export const MAX_TELEMETRY_PROCESS_ROWS = 20
export const MAX_TELEMETRY_NAME_LENGTH = 80
export const MAX_TELEMETRY_COMMAND_LENGTH = 200
export const MAX_TELEMETRY_HISTORY_POINTS = 150

export interface HostResources {
  alwaysOn?: boolean
  sampledAt: number
  cpuUtilization: number | null
  cpuCount: number
  availableMemoryBytes: number
  totalMemoryBytes: number
  disk: HostDiskSpace | null
}

export interface HostDiskSpace {
  availableBytes: number
  totalBytes: number
}

export interface HostMountedDisks {
  disks: Array<HostDiskSpace & { mount: string }>
  complete: boolean
}

export const HOST_LOAD_KINDS = ['memory', 'disk', 'cpu'] as const
export type HostLoadKind = (typeof HOST_LOAD_KINDS)[number]

export interface HostLoad {
  darwinMemoryLevel?: number
  severeSince: Partial<Record<HostLoadKind, number>>
  diskAvailableBytes: number | null
  mountedDisks?: HostMountedDisks
  dataDisk?: HostDiskSpace
  readings: HostLoadReadings
}

export const HOST_LOAD_SEVERE = {
  memoryStalledPercent: 10,
  darwinMemoryLimitBytes: 8 * 1024 ** 3,
  cpuWaitingPercent: 60,
  loadPerCpu: 3,
  windowsCpuUtilization: 0.9,
} as const

export interface HostLoadReadings {
  memory?: HostMemoryReading
  disk?: HostDiskReading
  cpu?: HostCpuReading
}

export interface HostMemoryReading {
  solus?: {
    totalBytes: number
    agentBytes: number
    agents: Array<{
      provider: AgentId
      bytes: number
      session?: { id: string; title: string }
    }>
  }
  availableBytes: number | null
  totalBytes: number
  stalledPercent: number | null
  pressureLevel: number | null
  warnBelowBytes?: number
}

export interface HostDiskReading {
  availableBytes: number
  totalBytes: number
  warnBelowBytes: number
}

export interface HostCpuReading {
  utilization: number | null
  cpuCount: number
  waitingPercent: number | null
  loadPerCpu: number | null
  warnAtUtilization?: number
}

export interface HostProcessRow {
  pid: number
  ppid: number
  name: string
  command: string
  cpuPercent: number
  residentBytes: number
}

export interface HostTelemetrySample {
  sampledAt: number
  processCount: number
  cpuPercent: number
  residentBytes: number
  processes: HostProcessRow[]
}

export type HostTelemetryPoint = Pick<HostTelemetrySample, 'sampledAt' | 'cpuPercent' | 'residentBytes'>

export type HostTelemetryUnavailableReason = 'missing' | 'failed'

export type HostTelemetry =
  | { state: 'live'; sample: HostTelemetrySample | null; history: HostTelemetryPoint[] }
  | { state: 'unavailable'; reason: HostTelemetryUnavailableReason }

export type HostTelemetryEvent =
  | { state: 'live'; sample: HostTelemetrySample }
  | { state: 'unavailable'; reason: HostTelemetryUnavailableReason }

export interface HostCpuHotspot {
  name: string
  place: string | null
  inside: string | null
  durationMs: number
}

export interface HostFreeze {
  endedAt: number
  durationMs: number
  hotspots: HostCpuHotspot[]
}

export interface HostDiagnostics {
  sampledAt: number
  startedAt: number
  mainThreadPercent: number
  gcPercent: number
  heapUsedBytes: number
  heapLimitBytes: number
  residentBytes: number
  freezes: HostFreeze[]
}

export const HOST_CPU_PROFILE_MAX_SECONDS = 10

export interface HostCpuProfile {
  durationMs: number
  hotspots: HostCpuHotspot[]
  filePath: string
}
