import { DAY, HOUR, MINUTE } from '../../../lib/duration'

const SECOND = 1000

const STEPS = [
  100, 200, 500,
  SECOND, 2 * SECOND, 5 * SECOND, 10 * SECOND, 15 * SECOND, 30 * SECOND,
  MINUTE, 2 * MINUTE, 5 * MINUTE, 10 * MINUTE, 15 * MINUTE, 30 * MINUTE,
  HOUR, 2 * HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR, DAY,
]

export interface OffsetTick {
  at: number
  label: string
}

export function offsetStep(spanMs: number, maxTicks: number): number {
  const wanted = spanMs / Math.max(1, maxTicks)
  return STEPS.find((step) => step >= wanted) ?? Math.ceil(wanted / DAY) * DAY
}

export function formatOffset(ms: number, stepMs: number): string {
  if (ms === 0) return '0'
  if (stepMs < SECOND) return `${(ms / SECOND).toFixed(1)}s`
  const totalSeconds = Math.round(ms / SECOND)
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = stepMs < MINUTE ? totalSeconds % 60 : 0
  const parts = [
    hours > 0 ? `${hours}h` : '',
    minutes > 0 ? `${minutes}m` : '',
    seconds > 0 ? `${seconds}s` : '',
  ].filter(Boolean)
  return parts.length > 0 ? parts.join(' ') : `${totalSeconds}s`
}

export function offsetTicks(from: number, to: number, maxTicks: number): OffsetTick[] {
  const step = offsetStep(to - from, maxTicks)
  const ticks: OffsetTick[] = []
  for (let at = Math.ceil(from / step) * step; at <= to; at += step) {
    ticks.push({ at, label: formatOffset(at, step) })
  }
  return ticks
}
