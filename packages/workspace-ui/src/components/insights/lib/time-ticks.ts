import { DAY, HOUR, MINUTE } from '../../../lib/duration'
import { formatClock, formatDay } from './format'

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

export const TICK_SPACING_PX = 80

export function instantTickCount(spanMs: number, width: number): number {
  const room = Math.max(2, Math.floor(width / TICK_SPACING_PX))
  const step = spanMs / room
  if (step >= MINUTE) return room
  // Edge labels sit fully inside the axis, so allow an extra half label.
  const spacing = step < SECOND ? 136 : 96
  return Math.max(1, Math.floor(width / spacing))
}

const DAY_STEPS = [1, 2, 3, 7, 14, 30, 90]

export function instantTicks(from: number, to: number, maxTicks: number): OffsetTick[] {
  const span = to - from
  const step = [1, 2, 5, 10, 20, 50].find((ms) => ms * maxTicks >= span) ?? offsetStep(span, maxTicks)
  const cursor = new Date(from)
  cursor.setHours(0, 0, 0, 0)
  const ticks: OffsetTick[] = []
  if (step >= DAY) {
    const wantedDays = (to - from) / DAY / Math.max(1, maxTicks)
    const days = DAY_STEPS.find((choice) => choice >= wantedDays) ?? Math.ceil(wantedDays)
    if (cursor.getTime() < from) cursor.setDate(cursor.getDate() + 1)
    for (; cursor.getTime() <= to; cursor.setDate(cursor.getDate() + days)) {
      ticks.push({ at: cursor.getTime(), label: formatDay(cursor.getTime()) })
    }
    return ticks
  }
  const midnight = cursor.getTime()
  for (let at = midnight + Math.ceil((from - midnight) / step) * step; at <= to; at += step) {
    const isMidnight = step >= MINUTE && new Date(at).getHours() === 0 && new Date(at).getMinutes() === 0
    ticks.push({ at, label: isMidnight ? formatDay(at) : formatClock(at, step) })
  }
  return ticks
}
