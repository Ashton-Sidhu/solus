import { HOUR, MINUTE } from '../../../lib/duration'
import type { DurationCount } from './tool-usage'

export interface DurationTick {
  ms: number
  label: string
}

export interface DurationScale {
  from: number
  to: number
  ticks: DurationTick[]
}

const TICKS: DurationTick[] = [
  { ms: 1, label: '1ms' },
  { ms: 10, label: '10ms' },
  { ms: 100, label: '0.1s' },
  { ms: 1000, label: '1s' },
  { ms: 10_000, label: '10s' },
  { ms: MINUTE, label: '1m' },
  { ms: 10 * MINUTE, label: '10m' },
  { ms: HOUR, label: '1h' },
]

export function durationScale(rows: ReadonlyArray<{ typicalMs: number; slowMs: number }>): DurationScale {
  const low = Math.max(1, Math.min(...rows.map((row) => row.typicalMs), 100))
  const high = Math.max(...rows.map((row) => row.slowMs), 10_000)
  const from = low / 1.6
  const to = high * 1.6
  return { from, to, ticks: TICKS.filter((tick) => tick.ms >= from && tick.ms <= to) }
}

export function scaledDuration(ms: number, scale: Pick<DurationScale, 'from' | 'to'>): number {
  const span = Math.log(scale.to) - Math.log(scale.from)
  if (span <= 0) return 0
  return Math.min(1, Math.max(0, (Math.log(Math.max(1, ms)) - Math.log(scale.from)) / span))
}

export interface DurationBar {
  from: number
  to: number
  calls: number
  height: number
  isSlow: boolean
}

export interface DurationHistogram {
  scale: { from: number; to: number }
  bars: DurationBar[]
}

const BAR_COUNT = 18

export function durationHistogram(counts: DurationCount[], slowMs: number): DurationHistogram | null {
  if (counts.length === 0) return null
  let low = Infinity
  let high = 0
  for (const { ms } of counts) {
    low = Math.min(low, Math.max(1, ms))
    high = Math.max(high, ms)
  }
  const from = low
  const to = Math.max(high, low * 4)
  const step = Math.log(to / from) / BAR_COUNT
  const calls = Array.from({ length: BAR_COUNT }, () => 0)
  for (const count of counts) {
    const at = Math.floor(Math.log(Math.max(1, count.ms) / from) / step)
    calls[Math.min(BAR_COUNT - 1, Math.max(0, at))] += count.calls
  }
  const tallest = Math.max(...calls)
  return {
    scale: { from, to },
    bars: calls.map((count, index) => {
      const start = from * Math.exp(step * index)
      return {
        from: start,
        to: from * Math.exp(step * (index + 1)),
        calls: count,
        height: count === 0 ? 0 : Math.max(0.02, count / tallest),
        isSlow: start >= slowMs,
      }
    }),
  }
}
