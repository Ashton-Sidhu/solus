import type { MetricsQueryResult, MetricsValue } from '@solus/contracts/observability-types'
import {
  asFiniteNumber,
  columnIndex,
  composeLabel,
  dimensionColumns,
  measureColumns,
  measureFormat,
  numericColumns,
  parseBucketLabel,
  TIME_BUCKET_COLUMNS,
} from './result-columns'
import { SERIES_COLOR_COUNT } from './span-palette'







export interface TrendPoint {
  at: number
  value: number
  failed: boolean
  series: string
  traceId?: string | null
  spanId?: string | null
}

export interface TrendLine {
  label: string
  points: TrendPoint[]
  segments: TrendPoint[][]
}

export interface TrendTime {
  index: number
  mark: 'points' | 'line'
}

export interface Trend {
  time: TrendTime
  timeColumn: string
  valueColumn: string
  valueFormat: 'duration' | 'number'
  measures: string[]
  seriesColumn: string | null
  lines: TrendLine[]
  hiddenSeries: number
}

export interface RankingBar {
  label: string
  value: number
}

export interface Ranking {
  dimensionColumn: string
  valueColumn: string
  valueFormat: 'duration' | 'number'
  measures: string[]
  bars: RankingBar[]
  hiddenBars: number
}

export const MAX_TREND_SERIES = SERIES_COLOR_COUNT

export const MAX_RANKING_BARS = 12

function chooseMeasure(
  result: MetricsQueryResult,
  candidates: number[],
  chosen: string | undefined,
): number {
  const picked = candidates.find((index) => result.columns[index].name === chosen)
  if (picked !== undefined) return picked
  return candidates.find((index) => result.columns[index].name.endsWith('_ms')) ?? candidates[0]
}

function trendTime(result: MetricsQueryResult): TrendTime | null {
  const epochIndex = columnIndex(result, 'started_at')
  if (epochIndex !== -1) return { index: epochIndex, mark: 'points' }
  const bucketIndex = result.columns.findIndex((column) => TIME_BUCKET_COLUMNS.has(column.name))
  return bucketIndex === -1 ? null : { index: bucketIndex, mark: 'line' }
}

export function rowInstant(row: MetricsValue[], time: TrendTime): number | null {
  return time.mark === 'points' ? asFiniteNumber(row[time.index]) : parseBucketLabel(row[time.index])
}

export function trendChart(
  result: MetricsQueryResult | null,
  measure?: string,
): Trend | null {
  if (!result || result.rows.length === 0) return null
  const time = trendTime(result)
  if (!time) return null
  const { index: timeIndex, mark } = time

  const numeric = numericColumns(result)
  const candidates = measureColumns(result, numeric, new Set([timeIndex]))
  if (candidates.length === 0) return null
  const valueIndex = chooseMeasure(result, candidates, measure)
  const valueColumn = result.columns[valueIndex].name

  const breakdown = dimensionColumns(result, numeric, new Set([timeIndex, valueIndex]))
  const statusIndex = columnIndex(result, 'status')
  const byLabel = new Map<string, TrendPoint[]>()
  for (const row of result.rows) {
    const at = rowInstant(row, time)
    const measured = asFiniteNumber(row[valueIndex])
    if (at == null || measured == null) continue
    const status = statusIndex === -1 ? undefined : row[statusIndex]
    const label = composeLabel(row, breakdown)
    const points = byLabel.get(label) ?? []
    points.push({
      at,
      value: measured,
      failed: status === 'error' || status === 'interrupted',
      series: label,
    })
    byLabel.set(label, points)
  }
  if (byLabel.size === 0) return null

  const split = byLabel.size > 1 && (mark === 'line' || byLabel.size <= SERIES_COLOR_COUNT)
  const byTime = (a: TrendPoint, b: TrendPoint): number => a.at - b.at
  const ranked = split
    ? [...byLabel.entries()]
      .map(([label, points]) => ({
        label,
        points: points.sort(byTime),
        total: points.reduce((sum, point) => sum + point.value, 0),
      }))
      .sort((a, b) => b.total - a.total)
    : [{
        label: '',
        points: [...byLabel.values()].flat()
          .map((point) => ({ ...point, series: '' }))
          .sort(byTime),
        total: 0,
      }]
  const drawn = ranked.slice(0, MAX_TREND_SERIES).sort((a, b) => a.label.localeCompare(b.label))

  const grain = mark === 'line' ? bucketGrain(result.columns[timeIndex].name, drawn) : null
  return {
    time,
    timeColumn: result.columns[timeIndex].name,
    valueColumn,
    valueFormat: measureFormat(valueColumn),
    measures: candidates.map((index) => result.columns[index].name),
    seriesColumn: split ? breakdown.map((index) => result.columns[index].name).join(' · ') : null,
    lines: drawn.map(({ label, points }) => ({
      label,
      points,
      segments: lineSegments(points, grain),
    })),
    hiddenSeries: ranked.length - drawn.length,
  }
}

export function rankingChart(
  result: MetricsQueryResult | null,
  measure?: string,
): Ranking | null {
  if (!result || result.rows.length === 0) return null
  if (result.columns.some(({ name }) => name === 'started_at' || TIME_BUCKET_COLUMNS.has(name))) {
    return null
  }

  const numeric = numericColumns(result)
  const candidates = measureColumns(result, numeric, new Set())
  if (candidates.length === 0) return null
  const dimensions = dimensionColumns(result, numeric, new Set(candidates))
  if (dimensions.length === 0) return null
  const valueIndex = chooseMeasure(result, candidates, measure ?? rankedMeasure(result, candidates))
  const valueColumn = result.columns[valueIndex].name

  const bars: RankingBar[] = []
  for (const row of result.rows) {
    const value = asFiniteNumber(row[valueIndex])
    if (value == null) continue
    bars.push({ label: composeLabel(row, dimensions), value })
  }
  if (bars.length < 2) return null

  return {
    dimensionColumn: dimensions.map((index) => result.columns[index].name).join(' · '),
    valueColumn,
    valueFormat: measureFormat(valueColumn),
    measures: candidates.map((index) => result.columns[index].name),
    bars: bars.slice(0, MAX_RANKING_BARS),
    hiddenBars: Math.max(0, bars.length - MAX_RANKING_BARS),
  }
}

function rankedMeasure(result: MetricsQueryResult, candidates: number[]): string | undefined {
  const monotonic = candidates.filter((index) => {
    const values = result.rows
      .map((row) => asFiniteNumber(row[index]))
      .filter((value): value is number => value != null)
    if (values.length < 3) return false
    return values.every((value, at) => at === 0 || value <= values[at - 1])
      || values.every((value, at) => at === 0 || value >= values[at - 1])
  })
  return monotonic.length === 0 ? undefined : result.columns[monotonic[monotonic.length - 1]].name
}

export function isReadableTrend(trend: Trend): boolean {
  const total = trend.lines.reduce((sum, line) => sum + line.points.length, 0)
  if (total < 2) return false
  return trend.time.mark === 'points' || trend.lines.some((line) => line.points.length >= 2)
}


type NamedGrain = 'minute' | 'hour' | 'day' | 'week' | 'month'

type BucketGrain = { named: NamedGrain } | { ms: number }

const GRAIN_BY_COLUMN = new Map<string, NamedGrain>([
  ['minute', 'minute'],
  ['hour', 'hour'],
  ['day', 'day'],
  ['date', 'day'],
  ['week', 'week'],
  ['month', 'month'],
])

function bucketGrain(timeColumn: string, lines: { points: TrendPoint[] }[]): BucketGrain | null {
  const named = GRAIN_BY_COLUMN.get(timeColumn)
  if (named !== undefined) return { named }

  const instants = [...new Set(lines.flatMap((line) => line.points.map((point) => point.at)))]
    .sort((a, b) => a - b)
  if (instants.length < 3) return null
  const counts = new Map<number, number>()
  for (let at = 1; at < instants.length; at += 1) {
    const step = instants[at] - instants[at - 1]
    counts.set(step, (counts.get(step) ?? 0) + 1)
  }
  const modal = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]
  return modal ? { ms: modal[0] } : null
}

function nextBucketStart(at: number, grain: BucketGrain): number {
  if ('ms' in grain) return at + grain.ms
  const next = new Date(at)
  if (grain.named === 'minute') next.setMinutes(next.getMinutes() + 1)
  else if (grain.named === 'hour') next.setHours(next.getHours() + 1)
  else if (grain.named === 'day') next.setDate(next.getDate() + 1)
  else if (grain.named === 'week') next.setDate(next.getDate() + 7)
  else next.setMonth(next.getMonth() + 1)
  return next.getTime()
}

export function lineSegments(points: TrendPoint[], grain: BucketGrain | null): TrendPoint[][] {
  if (grain === null || points.length < 2) return [points]
  const slack = 'ms' in grain ? 1.5 : 1
  const segments: TrendPoint[][] = [[points[0]]]
  for (let at = 1; at < points.length; at += 1) {
    const gapStartsAfter = nextBucketStart(points[at - 1].at, grain)
    const tolerated = points[at - 1].at + (gapStartsAfter - points[at - 1].at) * slack
    if (points[at].at > tolerated) segments.push([points[at]])
    else segments[segments.length - 1].push(points[at])
  }
  return segments
}
