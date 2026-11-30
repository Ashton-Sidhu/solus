import { HOST_LOAD_KINDS, HOST_LOAD_SEVERE, type HostLoad, type HostLoadKind } from '@solus/contracts/host-resources'
import { z } from 'zod'

/**
 * Machine load warnings and how a person puts them away on this device
 * (docs/host-load-warnings.md). Adapted from T3 Code `hostPressureDismissals.ts`
 * (MIT, see resources/licenses/t3code-resource-monitor.txt). Desktop, web, and
 * mobile share these rules; each keeps the dismissals in its own device storage.
 */

/** One host's warning of one cause, hidden on this device. */
export interface HostLoadDismissal {
  hostId: string
  kind: HostLoadKind
  /** The episode's `severeSince` when it was hidden. */
  since: number
  /** When it may show again, in ms since the epoch on this device; null hides it until the episode ends. */
  until: number | null
}

export type HostLoadHide = 'untilClear' | 'hour' | 'tomorrow'

/** A host's severe load with the causes its notice shows. */
export interface ShownHostLoad {
  hostId: string
  load: HostLoad
  kinds: readonly HostLoadKind[]
}

const HOUR_MS = 60 * 60 * 1000

const dismissalSchema = z.object({
  hostId: z.string(),
  kind: z.enum(HOST_LOAD_KINDS),
  since: z.number(),
  until: z.number().nullable(),
})

/** The dismissals saved on this device. Storage is an I/O boundary: an entry
 *  this client cannot read is dropped, never the whole list. */
// oxlint-disable-next-line anti-slop/no-unknown-parameters
export function readHostLoadDismissals(value: unknown): HostLoadDismissal[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => {
    const parsed = dismissalSchema.safeParse(entry)
    return parsed.success ? [parsed.data] : []
  })
}

/** Severe causes, most actionable first. */
export function severeHostLoadKinds(load: HostLoad): HostLoadKind[] {
  return HOST_LOAD_KINDS.filter((kind) => load.severeSince[kind] !== undefined)
}

/**
 * Severe causes this device has not hidden. A timed hide lasts until its time,
 * since the person chose it. "Until it clears" covers one episode, so the
 * problem returning, or a span no client watched, shows it again.
 */
export function shownHostLoadKinds(
  dismissals: readonly HostLoadDismissal[],
  hostId: string,
  load: HostLoad,
  now: number,
): HostLoadKind[] {
  return severeHostLoadKinds(load).filter((kind) => !dismissals.some((dismissal) =>
    dismissal.hostId === hostId
    && dismissal.kind === kind
    && (dismissal.until === null ? dismissal.since === load.severeSince[kind] : now < dismissal.until)))
}

/** 9:00 the next local day. */
export function tomorrowMorning(now: number): number {
  const date = new Date(now)
  date.setDate(date.getDate() + 1)
  date.setHours(9, 0, 0, 0)
  return date.getTime()
}

/**
 * Hides the causes the notice showed and drops hides that expired. The shown
 * causes are not computed again here: a hide that expires between render and
 * press would hide a cause the person never saw.
 */
export function hideHostLoad(
  dismissals: readonly HostLoadDismissal[],
  shown: readonly ShownHostLoad[],
  hide: HostLoadHide,
  now: number,
): HostLoadDismissal[] {
  const added = shown.flatMap((entry) => entry.kinds.flatMap((kind): HostLoadDismissal[] => {
    const since = entry.load.severeSince[kind]
    if (since === undefined) return []
    const until = hide === 'tomorrow' ? tomorrowMorning(now) : hide === 'hour' ? now + HOUR_MS : null
    return [{ hostId: entry.hostId, kind, since, until }]
  }))
  const replaced = (dismissal: HostLoadDismissal) =>
    added.some((next) => next.hostId === dismissal.hostId && next.kind === dismissal.kind)
  return [
    ...dismissals.filter((dismissal) => !replaced(dismissal) && (dismissal.until === null || now < dismissal.until)),
    ...added,
  ]
}

/** When the next timed hide ends, so a notice can show again on time; null when none is pending. */
export function nextHostLoadDismissalExpiry(dismissals: readonly HostLoadDismissal[], now: number): number | null {
  let next: number | null = null
  for (const { until } of dismissals) {
    if (until !== null && until > now && (next === null || until < next)) next = until
  }
  return next
}

export interface HostLoadNotice {
  title: string
  description: string
  /** The main number of the first cause, short enough to sit beside the title. Null for an older host. */
  headline: string | null
  /** The readings behind the causes, in the order of the causes. Empty for an older host. */
  metrics: HostLoadMetric[]
}

/** One reading in a notice. */
export interface HostLoadMetric {
  kind: HostLoadKind
  label: string
  value: string
  /** How full the bar is, 0 to 1; null shows no bar. */
  fill: number | null
  /** Where the bar becomes severe, 0 to 1; null when the bar has no limit. */
  limit: number | null
  /** What the limit is and where the reading comes from. */
  detail: string | null
}

function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value >= 10 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`
}

function causeTitle(kind: HostLoadKind, hostLabel: string): string {
  switch (kind) {
    case 'memory':
      return `Memory is slowing agents on ${hostLabel}`
    case 'disk':
      return `${hostLabel} is almost out of disk space`
    case 'cpu':
      return `${hostLabel} is overloaded`
  }
}

function causeExplanation(kind: HostLoadKind, load: HostLoad): string {
  switch (kind) {
    case 'memory':
      return 'Agents keep waiting while the system frees memory, so they may stop responding. Stopping an agent helps the rest.'
    case 'disk':
      // The disk reading shows the free space, so the text does not repeat it.
      return load.diskAvailableBytes === null || load.readings?.disk
        ? 'Agents fail once the disk is full. Remove worktrees you no longer need.'
        : `${formatBytes(load.diskAvailableBytes)} left where Solus keeps its data and worktrees. Agents fail once it is full. Remove worktrees you no longer need.`
    case 'cpu':
      return 'Work waits for a free CPU most of the time, so agents and builds run slowly.'
  }
}

const percent = (fraction: number) => `${Math.round(fraction * 100)}%`
const clamp = (value: number) => Math.min(1, Math.max(0, value))
const MEMORY_PRESSURE = new Map([[1, 'Normal'], [2, 'Warning'], [4, 'Critical']])

function causeMetrics(kind: HostLoadKind, load: HostLoad): HostLoadMetric[] {
  const metrics: HostLoadMetric[] = []
  const add = (metric: Omit<HostLoadMetric, 'kind'>) => metrics.push({ kind, ...metric })
  switch (kind) {
    case 'memory': {
      const memory = load.readings?.memory
      if (!memory) break
      if (memory.availableBytes !== null && memory.totalBytes > 0) {
        const used = clamp((memory.totalBytes - memory.availableBytes) / memory.totalBytes)
        add({
          label: 'Memory in use',
          value: `${formatBytes(memory.totalBytes - memory.availableBytes)} of ${formatBytes(memory.totalBytes)} · ${percent(used)}`,
          fill: used,
          limit: null,
          detail: null,
        })
      }
      if (memory.stalledPercent !== null) {
        add({
          label: 'Memory stalled',
          value: `${memory.stalledPercent}% of the last 10 s`,
          fill: clamp(memory.stalledPercent / 100),
          limit: HOST_LOAD_SEVERE.memoryStalledPercent / 100,
          detail: `Warns at ${HOST_LOAD_SEVERE.memoryStalledPercent}% · Linux memory pressure`,
        })
      }
      if (memory.pressureLevel !== null) {
        add({
          label: 'Memory pressure',
          value: MEMORY_PRESSURE.get(memory.pressureLevel) ?? `Level ${memory.pressureLevel}`,
          fill: null,
          limit: null,
          detail: `macOS pressure level ${memory.pressureLevel} of ${HOST_LOAD_SEVERE.darwinMemoryLevel}`,
        })
      }
      break
    }
    case 'disk': {
      const disk = load.readings?.disk
      if (!disk || disk.totalBytes <= 0) break
      add({
        label: 'Disk free',
        value: `${formatBytes(disk.availableBytes)} of ${formatBytes(disk.totalBytes)}`,
        fill: clamp(1 - disk.availableBytes / disk.totalBytes),
        limit: clamp(1 - disk.warnBelowBytes / disk.totalBytes),
        detail: `Warns below ${formatBytes(disk.warnBelowBytes)} · the disk of the Solus data folder`,
      })
      break
    }
    case 'cpu': {
      const cpu = load.readings?.cpu
      if (!cpu) break
      if (cpu.waitingPercent !== null) {
        add({
          label: 'CPU waiting',
          value: `${cpu.waitingPercent}% of the last minute`,
          fill: clamp(cpu.waitingPercent / 100),
          limit: HOST_LOAD_SEVERE.cpuWaitingPercent / 100,
          detail: `Warns at ${HOST_LOAD_SEVERE.cpuWaitingPercent}% · Linux CPU pressure`,
        })
      } else if (cpu.loadPerCpu !== null) {
        // The bar ends at twice the limit, so the limit is at its middle.
        add({
          label: 'Load per CPU',
          value: `${cpu.loadPerCpu}`,
          fill: clamp(cpu.loadPerCpu / (HOST_LOAD_SEVERE.loadPerCpu * 2)),
          limit: 0.5,
          detail: `Warns at ${HOST_LOAD_SEVERE.loadPerCpu} · one-minute load average`,
        })
      }
      if (cpu.utilization !== null) {
        add({
          label: 'CPU in use',
          value: `${percent(cpu.utilization)} · ${cpu.cpuCount} CPUs`,
          fill: clamp(cpu.utilization),
          limit: null,
          detail: null,
        })
      }
      break
    }
  }
  return metrics
}

/** The number a person reads first: memory in use, free disk, CPU in use. */
function causeHeadline(kind: HostLoadKind, load: HostLoad): string | null {
  switch (kind) {
    case 'memory': {
      const memory = load.readings?.memory
      if (!memory) return null
      if (memory.availableBytes !== null && memory.totalBytes > 0) {
        return percent(clamp((memory.totalBytes - memory.availableBytes) / memory.totalBytes))
      }
      if (memory.stalledPercent !== null) return `${memory.stalledPercent}%`
      return memory.pressureLevel === null ? null : (MEMORY_PRESSURE.get(memory.pressureLevel) ?? null)
    }
    case 'disk': {
      const available = load.readings?.disk?.availableBytes ?? load.diskAvailableBytes
      return available === null ? null : formatBytes(available)
    }
    case 'cpu': {
      const cpu = load.readings?.cpu
      if (!cpu) return null
      if (cpu.utilization !== null) return percent(cpu.utilization)
      if (cpu.waitingPercent !== null) return `${cpu.waitingPercent}%`
      return cpu.loadPerCpu === null ? null : `${cpu.loadPerCpu}×`
    }
  }
}

/** The text and readings of one named host's notice. */
export function hostLoadNotice(load: HostLoad, kinds: readonly HostLoadKind[], hostLabel: string): HostLoadNotice | null {
  const [first] = kinds
  if (first === undefined) return null
  return {
    title: causeTitle(first, hostLabel),
    description: kinds.map((kind) => causeExplanation(kind, load)).join(' '),
    headline: causeHeadline(first, load),
    metrics: kinds.flatMap((kind) => causeMetrics(kind, load)),
  }
}
