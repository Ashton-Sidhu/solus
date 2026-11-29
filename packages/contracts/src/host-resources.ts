// ─── Host resources ───
//
// docs/plans/resource-telemetry.md. Machine load is the whole machine at one
// time. Process telemetry is what the resource monitor reports for the Solus
// server's process tree. Both cross the network, so each has a fixed size.

/** The most process rows one sample carries. `processCount` names the whole tree. */
export const MAX_TELEMETRY_PROCESS_ROWS = 20
/** The longest process name and command line a row carries, in characters. */
export const MAX_TELEMETRY_NAME_LENGTH = 80
export const MAX_TELEMETRY_COMMAND_LENGTH = 200
/** The history points a client gets and keeps: 5 minutes at one sample each 2 s. */
export const MAX_TELEMETRY_HISTORY_POINTS = 150

/** Machine load. It reads no process table, so a host without the monitor has it too. */
export interface HostResources {
  /** On the host's clock. A client compares receipt times, never clocks of two machines. */
  sampledAt: number
  /** 0 to 1 over the whole machine. Null when the host could not measure it. */
  cpuUtilization: number | null
  cpuCount: number
  availableMemoryBytes: number
  totalMemoryBytes: number
  /** The disk that holds the Solus data folder, where task folders live.
   *  Absent from an older host; null when the host could not read it. */
  disk?: HostDiskSpace | null
}

/** The space of one disk volume, in bytes. `availableBytes` is what a person can write, not the root reserve. */
export interface HostDiskSpace {
  availableBytes: number
  totalBytes: number
}

/** The causes of a machine load warning, most actionable first: memory and
 *  disk failures end turns, an overloaded CPU only slows them. */
export const HOST_LOAD_KINDS = ['memory', 'disk', 'cpu'] as const
export type HostLoadKind = (typeof HOST_LOAD_KINDS)[number]

/**
 * Whether work on the machine is stalling, by cause (`hostLoadWatch`). Busy is
 * not stalling: only a severe cause is listed. A cause that is absent is calm.
 */
export interface HostLoad {
  /** When each severe cause became severe, on the host's clock. One episode has
   *  one time: a cause that clears and returns, or a span no client watched,
   *  starts a new one. A client compares these times for equality only. */
  severeSince: Partial<Record<HostLoadKind, number>>
  /** Free space on the disk of the Solus data folder while `disk` is severe, coarsely rounded. */
  diskAvailableBytes: number | null
}

export interface HostProcessRow {
  pid: number
  ppid: number
  name: string
  /** Cut to `MAX_TELEMETRY_COMMAND_LENGTH`. */
  command: string
  /** 100 is one core. */
  cpuPercent: number
  residentBytes: number
}

/** One read of the server's process tree. */
export interface HostTelemetrySample {
  sampledAt: number
  /** Every process in the tree, also those `processes` leaves out. */
  processCount: number
  /** The tree's total. 100 is one core. */
  cpuPercent: number
  residentBytes: number
  /** The busiest rows, at most `MAX_TELEMETRY_PROCESS_ROWS`. */
  processes: HostProcessRow[]
}

/** One history point of the process tree's totals. */
export type HostTelemetryPoint = Pick<HostTelemetrySample, 'sampledAt' | 'cpuPercent' | 'residentBytes'>

/** Why a host has no process telemetry. `missing`: this package has no monitor.
 *  `failed`: the monitor stopped, or it speaks another protocol. */
export type HostTelemetryUnavailableReason = 'missing' | 'failed'

export type HostTelemetry =
  /** `sample` is null until the first read after sampling starts. */
  | { state: 'live'; sample: HostTelemetrySample | null; history: HostTelemetryPoint[] }
  | { state: 'unavailable'; reason: HostTelemetryUnavailableReason }

/** What a subscribed client gets for each read. */
export type HostTelemetryEvent =
  | { state: 'live'; sample: HostTelemetrySample }
  | { state: 'unavailable'; reason: HostTelemetryUnavailableReason }
