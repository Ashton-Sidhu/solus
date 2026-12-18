import type { TimeSelection } from './volume'

export type PeriodEdge = 'from' | 'to'

export type PeriodDrag =
  | { kind: 'draw'; anchor: number }
  | { kind: 'edge'; edge: PeriodEdge; start: TimeSelection }
  | { kind: 'move'; grabbedAt: number; start: TimeSelection }

export const DRAG_THRESHOLD_PX = 4

const MIN_PERIOD_SHARE = 0.005

export function clampInstant(at: number, domain: TimeSelection): number {
  return Math.min(domain.to, Math.max(domain.from, at))
}

export function instantAt(px: number, width: number, domain: TimeSelection): number {
  if (width <= 0) return domain.from
  return clampInstant(domain.from + (px / width) * (domain.to - domain.from), domain)
}

export function positionOf(at: number, domain: TimeSelection): number {
  const span = domain.to - domain.from
  return span <= 0 ? 0 : (clampInstant(at, domain) - domain.from) / span
}

export function minimumPeriod(domain: TimeSelection): number {
  return (domain.to - domain.from) * MIN_PERIOD_SHARE
}

export function widenedPeriod(period: TimeSelection, shortestMs: number, domain: TimeSelection): TimeSelection {
  const length = Math.min(shortestMs, domain.to - domain.from)
  if (period.to - period.from >= length) return period
  const middle = (period.from + period.to) / 2
  const from = Math.min(Math.max(middle - length / 2, domain.from), domain.to - length)
  return { from, to: from + length }
}

export function moveEdge(period: TimeSelection, edge: PeriodEdge, at: number, domain: TimeSelection): TimeSelection {
  const minimum = minimumPeriod(domain)
  return edge === 'from'
    ? { from: Math.max(domain.from, Math.min(at, period.to - minimum)), to: period.to }
    : { from: period.from, to: Math.min(domain.to, Math.max(at, period.from + minimum)) }
}

export function dragPeriod(drag: PeriodDrag, at: number, domain: TimeSelection): TimeSelection {
  if (drag.kind === 'draw') {
    const minimum = minimumPeriod(domain)
    const from = Math.min(drag.anchor, at)
    const to = Math.max(drag.anchor, at, from + minimum)
    return to > domain.to ? { from: domain.to - minimum, to: domain.to } : { from, to }
  }
  if (drag.kind === 'edge') return moveEdge(drag.start, drag.edge, at, domain)
  const length = drag.start.to - drag.start.from
  const from = Math.min(Math.max(drag.start.from + at - drag.grabbedAt, domain.from), domain.to - length)
  return { from, to: from + length }
}

export interface PlacedTick {
  at: number
  label: string
  strong: boolean
}

const TICK_CLEARANCE = 0.055
const JOINED_LABEL_CLEARANCE = 0.11

export function ticksWithPeriod(
  ticks: Array<{ at: number; label: string }>,
  period: TimeSelection | null,
  domain: TimeSelection,
  labelOf: (at: number) => string,
): PlacedTick[] {
  if (!period) return ticks.map((tick) => ({ ...tick, strong: false }))
  const span = domain.to - domain.from
  const isJoined = (period.to - period.from) / span < TICK_CLEARANCE * 1.5
  const middle = (period.from + period.to) / 2
  const strongTicks = isJoined
    ? [{ at: middle, label: `${labelOf(period.from)} to ${labelOf(period.to)}`, strong: true }]
    : [period.from, period.to].map((at) => ({ at, label: labelOf(at), strong: true }))
  const clearance = isJoined ? JOINED_LABEL_CLEARANCE : TICK_CLEARANCE
  const placed = ticks
    .filter((tick) => strongTicks.every((strong) => Math.abs(strong.at - tick.at) / span > clearance))
    .map((tick) => ({ ...tick, strong: false }))
  return [...placed, ...strongTicks].sort((a, b) => a.at - b.at)
}
