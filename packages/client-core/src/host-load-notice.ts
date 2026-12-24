import { HOST_LOAD_KINDS, HOST_LOAD_SEVERE, type HostCpuReading, type HostLoad, type HostLoadKind, type HostMemoryReading } from '@solus/contracts/host-resources'
import { AGENT_LABELS } from '@solus/contracts/types'
import { z } from 'zod'


export interface HostLoadDismissal {
  hostId: string
  kind: HostLoadKind
  since: number
  until: number | null
}

export type HostLoadHide = 'untilClear' | 'hour' | 'tomorrow'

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

// oxlint-disable-next-line anti-slop/no-unknown-parameters
export function readHostLoadDismissals(value: unknown): HostLoadDismissal[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => {
    const parsed = dismissalSchema.safeParse(entry)
    return parsed.success ? [parsed.data] : []
  })
}

export function severeHostLoadKinds(load: HostLoad): HostLoadKind[] {
  return HOST_LOAD_KINDS.filter((kind) => load.severeSince[kind] !== undefined)
}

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

export function tomorrowMorning(now: number): number {
  const date = new Date(now)
  date.setDate(date.getDate() + 1)
  date.setHours(9, 0, 0, 0)
  return date.getTime()
}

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

export function nextHostLoadDismissalExpiry(dismissals: readonly HostLoadDismissal[], now: number): number | null {
  let next: number | null = null
  for (const { until } of dismissals) {
    if (until !== null && until > now && (next === null || until < next)) next = until
  }
  return next
}

export interface HostLoadNotice {
  agents: Array<{ provider: string; value: string; session?: { id: string; title: string } }>
  title: string
  description: string
  headline: string | null
  metrics: HostLoadMetric[]
}

export interface HostLoadMetric {
  kind: HostLoadKind
  label: string
  value: string
  fill: number | null
  limit: number | null
  detail: string | null
}

function formatBytes(bytes: number, binary = false): string {
  const units = binary ? ['B', 'KiB', 'MiB', 'GiB', 'TiB'] : ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${(!binary && value >= 10) || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`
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
      if (load.readings.memory?.solus) {
        return load.readings.memory.solus.agents.some((agent) => agent.session)
          ? 'Open a session to stop work you no longer need.'
          : 'Stop work you no longer need to free memory on this Mac.'
      }
      if (load.readings.memory?.warnBelowBytes !== undefined) return 'This machine has almost no free memory, so agents may run slowly or stop. Stopping an agent helps the rest.'
      return 'Agents keep waiting while the system frees memory, so they may stop responding. Stopping an agent helps the rest.'
    case 'disk':
      return load.diskAvailableBytes === null || load.readings.disk
        ? 'Agents fail once the disk is full. Remove worktrees you no longer need.'
        : `${formatBytes(load.diskAvailableBytes)} left where Solus keeps its data and worktrees. Agents fail once it is full. Remove worktrees you no longer need.`
    case 'cpu':
      if (load.readings.cpu?.warnAtUtilization !== undefined) return 'The CPU has been almost fully busy for a minute, so agents and builds run slowly.'
      return 'Work waits for a free CPU most of the time, so agents and builds run slowly.'
  }
}

const percent = (fraction: number) => `${Math.round(fraction * 100)}%`
const clamp = (value: number) => Math.min(1, Math.max(0, value))
const MEMORY_PRESSURE = new Map([[1, 'Normal'], [2, 'Warning'], [4, 'Critical']])

function memoryLimit({ warnBelowBytes, totalBytes }: HostMemoryReading): Pick<HostLoadMetric, 'limit' | 'detail'> {
  if (warnBelowBytes === undefined) return { limit: null, detail: null }
  return { limit: clamp(1 - warnBelowBytes / totalBytes), detail: `Warns below ${formatBytes(warnBelowBytes)} free` }
}

function cpuLimit({ warnAtUtilization }: HostCpuReading): Pick<HostLoadMetric, 'limit' | 'detail'> {
  if (warnAtUtilization === undefined) return { limit: null, detail: null }
  return { limit: warnAtUtilization, detail: `Warns at ${percent(warnAtUtilization)} · average of the last minute` }
}

function causeMetrics(kind: HostLoadKind, load: HostLoad): HostLoadMetric[] {
  const metrics: HostLoadMetric[] = []
  const add = (metric: Omit<HostLoadMetric, 'kind'>) => metrics.push({ kind, ...metric })
  switch (kind) {
    case 'memory': {
      const memory = load.readings.memory
      if (!memory) break
      if (memory.availableBytes !== null && memory.totalBytes > 0) {
        const used = clamp((memory.totalBytes - memory.availableBytes) / memory.totalBytes)
        add({
          label: 'Memory in use',
          value: memory.warnBelowBytes === undefined
            ? `${formatBytes(memory.totalBytes - memory.availableBytes, !!memory.solus)} of ${formatBytes(memory.totalBytes, !!memory.solus)} · ${percent(used)}`
            : `${percent(used)} · ${formatBytes(memory.availableBytes)} free`,
          fill: used,
          ...memoryLimit(memory),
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
          detail: null,
        })
      }
      if (memory.solus) {
        const { agentBytes, totalBytes } = memory.solus
        add({
          label: 'Solus and tools',
          value: formatBytes(totalBytes, true),
          fill: null,
          limit: null,
          detail: agentBytes > 0 ? `Local agents and their tools use about ${formatBytes(agentBytes, true)} of this total.` : null,
        })
      }
      break
    }
    case 'disk': {
      const disk = load.readings.disk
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
      const cpu = load.readings.cpu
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
          ...cpuLimit(cpu),
        })
      }
      break
    }
  }
  return metrics
}

function causeHeadline(kind: HostLoadKind, load: HostLoad): string | null {
  switch (kind) {
    case 'memory': {
      const memory = load.readings.memory
      if (!memory) return null
      if (memory.availableBytes !== null && memory.totalBytes > 0) {
        return percent(clamp((memory.totalBytes - memory.availableBytes) / memory.totalBytes))
      }
      if (memory.stalledPercent !== null) return `${memory.stalledPercent}%`
      return memory.pressureLevel === null ? null : (MEMORY_PRESSURE.get(memory.pressureLevel) ?? null)
    }
    case 'disk': {
      const available = load.readings.disk?.availableBytes ?? load.diskAvailableBytes
      return available === null ? null : formatBytes(available)
    }
    case 'cpu': {
      const cpu = load.readings.cpu
      if (!cpu) return null
      if (cpu.utilization !== null) return percent(cpu.utilization)
      if (cpu.waitingPercent !== null) return `${cpu.waitingPercent}%`
      return cpu.loadPerCpu === null ? null : `${cpu.loadPerCpu}×`
    }
  }
}

export function hostLoadNotice(load: HostLoad, kinds: readonly HostLoadKind[], hostLabel: string): HostLoadNotice | null {
  const [first] = kinds
  if (first === undefined) return null
  const usage = first === 'memory' ? load.readings.memory?.solus : undefined
  return {
    agents: usage?.agents.map(({ provider, bytes, session }) => ({
      provider: provider === 'codex' && !session ? 'Codex (shared)' : AGENT_LABELS[provider] ?? provider,
      value: formatBytes(bytes, true),
      session,
    })) ?? [],
    title: usage || (first === 'memory' && load.readings.memory?.warnBelowBytes !== undefined) ? `Low memory on ${hostLabel}` : causeTitle(first, hostLabel),
    description: kinds.map((kind) => causeExplanation(kind, load)).join(' '),
    headline: usage?.agentBytes ? `Agents ${formatBytes(usage.agentBytes, true)}` : causeHeadline(first, load),
    metrics: kinds.flatMap((kind) => causeMetrics(kind, load)),
  }
}
