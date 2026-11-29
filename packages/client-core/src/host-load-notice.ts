import { HOST_LOAD_KINDS, type HostLoad, type HostLoadKind } from '@solus/contracts/host-resources'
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

function causeTitle(kind: HostLoadKind, hostLabel: string | null): string {
  switch (kind) {
    case 'memory':
      return hostLabel === null ? 'Memory is slowing agents down' : `Memory is slowing agents on ${hostLabel}`
    case 'disk':
      return hostLabel === null ? 'Almost out of disk space' : `${hostLabel} is almost out of disk space`
    case 'cpu':
      return hostLabel === null ? 'Machine overloaded' : `${hostLabel} is overloaded`
  }
}

function causeExplanation(kind: HostLoadKind, load: HostLoad): string {
  switch (kind) {
    case 'memory':
      return 'Agents keep waiting while the system frees memory, so they may stop responding. Stopping an agent helps the rest.'
    case 'disk':
      return load.diskAvailableBytes === null
        ? 'Agents fail once the disk is full. Remove worktrees you no longer need.'
        : `${formatBytes(load.diskAvailableBytes)} left where Solus keeps its data and worktrees. Agents fail once it is full. Remove worktrees you no longer need.`
    case 'cpu':
      return 'Work waits for a free CPU most of the time, so agents and builds run slowly.'
  }
}

/** The text of one host's notice. `hostLabel` is null when the person has one host, so the title need not name it. */
export function hostLoadNotice(load: HostLoad, kinds: readonly HostLoadKind[], hostLabel: string | null): HostLoadNotice | null {
  const [first] = kinds
  if (first === undefined) return null
  return {
    title: causeTitle(first, hostLabel),
    description: kinds.map((kind) => causeExplanation(kind, load)).join(' '),
  }
}
