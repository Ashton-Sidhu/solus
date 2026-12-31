import { DAY, HOUR } from '../../../lib/duration'
import type { Trend, TrendLine, TrendPoint } from './chart-shape'
import { formatDay, formatMeasure } from './format'
import { formatOffset, instantTickCount, instantTicks, offsetStep, type OffsetTick } from './time-ticks'
import type { TimeSelection } from './volume'

export interface TrendView extends TimeSelection {
  top: number
}

export interface ValueAxis {
  top: number
  ticks: Array<{ value: number; label: string }>
}

export interface PlacedTrendPoint {
  point: TrendPoint
  lineIndex: number
  x: number
  y: number
}

export interface LineName {
  lineIndex: number
  label: string
  y: number
}

const DAY_GRAIN_MS = DAY - HOUR
const VALUE_TICK_COUNT = 4
const FRIENDLY_DURATION_FROM_MS = 400
const LINE_NAME_HEIGHT_PX = 20
const DOT_SPACING_PX = 14
const HIT_RADIUS_PX = 14
const LONE_INSTANT_MARGIN_MS = 30_000

export function trendInstants(trend: Trend): number[] {
  return [...new Set(trend.lines.flatMap((line) => line.points.map((point) => point.at)))].sort((a, b) => a - b)
}

export function trendDomain(instants: number[]): TimeSelection {
  const from = instants[0]
  const to = instants[instants.length - 1]
  return from < to ? { from, to } : { from: from - LONE_INSTANT_MARGIN_MS, to: to + LONE_INSTANT_MARGIN_MS }
}

export function bucketLength(instants: number[]): number {
  return instants.reduce((least, at, index) => (index === 0 ? least : Math.min(least, at - instants[index - 1])), Infinity)
}

export function countsDays(bucketMs: number): boolean {
  return bucketMs >= DAY_GRAIN_MS && bucketMs < Infinity
}

function nearestIndex(instants: number[], at: number): number {
  let nearest = 0
  for (let index = 1; index < instants.length; index += 1) {
    if (Math.abs(instants[index] - at) < Math.abs(instants[nearest] - at)) nearest = index
  }
  return nearest
}

function snappedIndex(instants: number[], at: number, before: number | undefined): number {
  const index = nearestIndex(instants, at)
  if (before === undefined || at === before || instants[index] !== before) return index
  return Math.min(instants.length - 1, Math.max(0, index + Math.sign(at - before)))
}

export function snappedPeriod(period: TimeSelection, instants: number[], before: TimeSelection | null): TimeSelection {
  if (instants.length < 2) return period
  let from = snappedIndex(instants, period.from, before?.from)
  let to = snappedIndex(instants, period.to, before?.to)
  if (from >= to) {
    if (before && period.from !== before.from) from = Math.max(0, to - 1)
    to = Math.min(instants.length - 1, from + 1)
    from = Math.min(from, to - 1)
  }
  return { from: instants[from], to: instants[to] }
}

export function trendTicks(period: TimeSelection, instants: number[], bucketMs: number, width: number): OffsetTick[] {
  const room = instantTickCount(period.to - period.from, width)
  if (!countsDays(bucketMs)) {
    const buckets = Math.ceil((period.to - period.from) / bucketMs)
    return instantTicks(period.from, period.to, buckets > 0 ? Math.min(room, buckets) : room)
  }
  const shown = instants.filter((at) => at >= period.from && at <= period.to)
  const stride = Math.max(1, Math.ceil((period.to - period.from) / room / bucketMs))
  return shown.filter((_, index) => index % stride === 0).map((at) => ({ at, label: formatDay(at) }))
}

function roundStep(wanted: number): number {
  const magnitude = 10 ** Math.floor(Math.log10(wanted))
  return magnitude * ([1, 2, 5].find((factor) => factor * magnitude >= wanted) ?? 10)
}

export function valueAxis(lines: TrendLine[], period: TimeSelection, format: Trend['valueFormat']): ValueAxis {
  let most = 0
  for (const line of lines) {
    for (const point of line.points) {
      if (point.at >= period.from && point.at <= period.to) most = Math.max(most, point.value)
    }
  }
  if (most === 0) return { top: 1, ticks: [{ value: 0, label: '0' }] }
  const isLongDuration = format === 'duration' && most >= FRIENDLY_DURATION_FROM_MS
  const step = isLongDuration ? offsetStep(most, VALUE_TICK_COUNT) : roundStep(most / VALUE_TICK_COUNT)
  const count = Math.ceil(most / step - 1e-9)
  const labelOf = (value: number): string => {
    if (value === 0) return '0'
    if (isLongDuration) return formatOffset(value, step)
    return format === 'duration' || value >= 1_000 ? formatMeasure(value, format) : String(Number(value.toPrecision(6)))
  }
  return {
    top: count * step,
    ticks: Array.from({ length: count + 1 }, (_, index) => ({ value: index * step, label: labelOf(index * step) })),
  }
}

export function trendX(at: number, view: TimeSelection, width: number): number {
  return ((at - view.from) / (view.to - view.from)) * width
}

export function trendY(value: number, top: number, height: number): number {
  return height * (1 - Math.max(0, value) / top)
}

export function linePath(line: TrendLine, view: TrendView, width: number, height: number): string {
  return line.segments
    .filter((segment) => segment.length > 1)
    .map((segment) => segment
      .map((point, index) => `${index === 0 ? 'M' : 'L'}${trendX(point.at, view, width).toFixed(1)} ${trendY(point.value, view.top, height).toFixed(1)}`)
      .join(''))
    .join('')
}

export function placeTrendPoints(lines: TrendLine[], view: TrendView, width: number, height: number): PlacedTrendPoint[] {
  return lines.flatMap((line, lineIndex) =>
    line.points
      .filter((point) => point.at >= view.from && point.at <= view.to)
      .map((point) => ({ point, lineIndex, x: trendX(point.at, view, width), y: trendY(point.value, view.top, height) })),
  )
}

export function lonePoints(lines: TrendLine[]): ReadonlySet<TrendPoint> {
  return new Set(lines.flatMap((line) => line.segments.filter((segment) => segment.length === 1).flat()))
}

export function dotPath(placed: PlacedTrendPoint[], lineIndex: number, isFailed: boolean): string {
  return placed
    .filter((entry) => entry.lineIndex === lineIndex && entry.point.failed === isFailed)
    .map(({ x, y }) => `M${x.toFixed(1)} ${y.toFixed(1)}h0`)
    .join('')
}

export function hasRoomForDots(period: TimeSelection, bucketMs: number, width: number): boolean {
  return (bucketMs / (period.to - period.from)) * width >= DOT_SPACING_PX
}

export function trendPointAt(placed: PlacedTrendPoint[], x: number, y: number): PlacedTrendPoint | null {
  let nearest: PlacedTrendPoint | null = null
  let shortest = HIT_RADIUS_PX ** 2
  for (const candidate of placed) {
    const distance = (candidate.x - x) ** 2 + (candidate.y - y) ** 2
    if (distance > shortest) continue
    shortest = distance
    nearest = candidate
  }
  return nearest
}

export function trendPointsAt(placed: PlacedTrendPoint[], x: number): PlacedTrendPoint[] {
  const nearest = placed.reduce((best, entry) => Math.min(best, Math.abs(entry.x - x)), Infinity)
  const at = placed.find((entry) => Math.abs(entry.x - x) === nearest)?.point.at
  return placed
    .filter((entry) => entry.point.at === at)
    .sort((a, b) => b.point.value - a.point.value)
    .filter((entry, index, all) => all.findIndex((other) => other.lineIndex === entry.lineIndex) === index)
}

export function lineNames(trend: Trend, view: TrendView, height: number): LineName[] {
  const names = trend.lines.flatMap((line, lineIndex) => {
    const last = line.points.findLast((point) => point.at >= view.from && point.at <= view.to)
    if (!last) return []
    return [{ lineIndex, label: line.label, y: trend.time.mark === 'points' ? 0 : trendY(last.value, view.top, height) }]
  }).sort((a, b) => a.y - b.y)
  const half = LINE_NAME_HEIGHT_PX / 2
  let floor = half
  for (const name of names) {
    name.y = Math.max(name.y, floor)
    floor = name.y + LINE_NAME_HEIGHT_PX
  }
  let ceiling = height - half
  for (const name of [...names].reverse()) {
    name.y = Math.min(name.y, ceiling)
    ceiling = name.y - LINE_NAME_HEIGHT_PX
  }
  return names
}
