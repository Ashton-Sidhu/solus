import type { MetricsTurnListingSummary, MetricsTurnPoint } from '@solus/contracts/observability-types'
import { HOUR, MINUTE } from '../../../lib/duration'
import { formatCost, formatCostTick, formatDuration, formatTokens, singleLine } from './format'
import { positionOf } from './period-selection'
import type { EventRow } from './result-shape'
import { isRunningTurn, tokenTotal, type TurnRow } from './turn-rows'
import type { TimeSelection } from './volume'

export type TurnMeasure = 'duration' | 'cost' | 'tokens'

export type PointTone = 'finished' | 'stopped' | 'failed' | 'running'

export interface GraphPoint {
  key: string
  traceId: string
  spanId: string | null
  at: number
  status: string
  title: string
  durationMs: number | null
  costUsd: number | null
  tokens: number | null
}

export interface GraphData {
  points: GraphPoint[] | null
  buckets: ReadonlyArray<{ at: number; endAt: number; total: number }>
}

export interface PlacedPoint {
  point: GraphPoint
  x: number
  y: number
  tone: PointTone
}

export interface MeasureScale {
  low: number
  high: number
  ticks: Array<{ value: number; label: string }>
}

const MEASURES = {
  duration: { floor: 10, steps: [10, 100, 1_000, 10_000, MINUTE, 10 * MINUTE, HOUR, 10 * HOUR], empty: [10_000, HOUR], label: shortDuration },
  cost: { floor: 0.001, steps: [0.001, 0.01, 0.1, 1, 10, 100, 1_000], empty: [0.01, 10], label: formatCostTick },
  tokens: { floor: 10, steps: [10, 100, 1_000, 10_000, 100_000, 1_000_000, 10_000_000], empty: [100, 100_000], label: shortCount },
} satisfies Record<TurnMeasure, { floor: number; steps: number[]; empty: [number, number]; label: (value: number) => string }>

const TONE_LABELS = { finished: null, running: 'Running', stopped: 'Stopped', failed: 'Failed' } satisfies Record<PointTone, string | null>

export const POINT_TONES: PointTone[] = ['finished', 'running', 'stopped', 'failed']

const HIT_RADIUS_PX = 14
const MIN_POINTS_FOR_SLOWEST = 20
const SHORTEST_SHARE = 0.02
const LINE_LABEL_WIDTH_PX = 190
const LINE_LABEL_HEIGHT_PX = 26
const LINE_LABEL_STEP_PX = 16

function shortDuration(ms: number): string {
  if (ms < 1_000) return `${ms}ms`
  if (ms < MINUTE) return `${ms / 1_000}s`
  return ms < HOUR ? `${ms / MINUTE}m` : `${ms / HOUR}h`
}

function shortCount(count: number): string {
  if (count >= 1_000_000) return `${count / 1_000_000}M`
  return count >= 1_000 ? `${count / 1_000}k` : String(count)
}

export function pointTone(status: string): PointTone {
  if (status === 'error') return 'failed'
  if (status === 'interrupted') return 'stopped'
  return status === 'unknown' ? 'running' : 'finished'
}

export function graphFromSummary(summary: Pick<MetricsTurnListingSummary, 'points' | 'volume'> | null | undefined): GraphData {
  return { points: summary?.points ? pointsFromListing(summary.points) : null, buckets: summary?.volume ?? [] }
}

function pointsFromListing(points: MetricsTurnPoint[]): GraphPoint[] {
  return points.map((point) => ({ ...point, key: point.traceId, spanId: null, title: singleLine(point.title) }))
}

export function pointsFromTurns(rows: TurnRow[]): GraphPoint[] {
  return rows.map((row) => ({
    key: row.traceId,
    traceId: row.traceId,
    spanId: null,
    at: row.startedAt,
    status: row.status,
    title: singleLine(row.prompt),
    durationMs: row.durationMs,
    costUsd: row.costUsd,
    tokens: tokenTotal(row),
  }))
}

export function pointsFromEvents(rows: EventRow[], label: string): GraphPoint[] {
  return rows.flatMap((row, index) =>
    row.traceId
      ? [{
          key: `${row.traceId}/${row.spanId ?? index}`,
          traceId: row.traceId,
          spanId: row.spanId,
          at: row.startedAt,
          status: row.status ?? 'ok',
          title: label,
          durationMs: row.durationMs,
          costUsd: null,
          tokens: null,
        }]
      : [],
  )
}

export function measureValue(point: GraphPoint, measure: TurnMeasure, now: number): number | null {
  if (measure === 'cost') return point.costUsd
  if (measure === 'tokens') return point.tokens
  return isRunningTurn(point) ? Math.max(0, now - point.at) : point.durationMs
}

export function measureScale(points: GraphPoint[], measure: TurnMeasure, now: number): MeasureScale {
  const { floor, steps, empty, label } = MEASURES[measure]
  const values = points
    .map((point) => measureValue(point, measure, now))
    .filter((value): value is number => value != null)
    .sort((a, b) => a - b)
  const most = values.at(-1) ?? 0
  const low = most === 0 ? empty[0] : Math.max(floor, values[Math.floor(values.length * SHORTEST_SHARE)] * 0.6)
  const high = most === 0 ? empty[1] : Math.max(most * 1.6, low * 12)
  return {
    low,
    high,
    ticks: steps.filter((value) => value >= low && value <= high).map((value) => ({ value, label: label(value) })),
  }
}

export function scaledY(value: number, scale: MeasureScale, height: number): number {
  const clamped = Math.min(scale.high, Math.max(scale.low, value))
  return height * (1 - Math.log(clamped / scale.low) / Math.log(scale.high / scale.low))
}

export function placePoints(
  points: GraphPoint[],
  measure: TurnMeasure,
  scale: MeasureScale,
  domain: TimeSelection,
  width: number,
  height: number,
  now: number,
): PlacedPoint[] {
  const placed: PlacedPoint[] = []
  for (const point of points) {
    const value = measureValue(point, measure, now)
    if (value == null || point.at < domain.from || point.at > domain.to) continue
    placed.push({ point, x: positionOf(point.at, domain) * width, y: scaledY(value, scale, height), tone: pointTone(point.status) })
  }
  return placed
}

export function pointPaths(placed: PlacedPoint[]): Map<PointTone, string> {
  const commands = new Map<PointTone, string[]>()
  for (const { x, y, tone } of placed) {
    const command = `M${x.toFixed(1)} ${y.toFixed(1)}h0`
    const list = commands.get(tone)
    if (list) list.push(command)
    else commands.set(tone, [command])
  }
  return new Map([...commands].map(([tone, list]) => [tone, list.join('')]))
}

export function placedPointAt(placed: PlacedPoint[], x: number, y: number): PlacedPoint | null {
  let nearest: PlacedPoint | null = null
  let shortest = HIT_RADIUS_PX ** 2
  for (const candidate of placed) {
    const distance = (candidate.x - x) ** 2 + (candidate.y - y) ** 2
    if (distance > shortest) continue
    shortest = distance
    nearest = candidate
  }
  return nearest
}

export function slowestShareStart(points: GraphPoint[], measure: TurnMeasure, period: TimeSelection | null): number | null {
  const values = points
    .filter((point) => !isRunningTurn(point) && (!period || (point.at >= period.from && point.at < period.to)))
    .map((point) => measureValue(point, measure, 0))
    .filter((value): value is number => value != null)
    .sort((a, b) => a - b)
  return values.length < MIN_POINTS_FOR_SLOWEST ? null : values[Math.floor(values.length * 0.95)]
}

export function slowestLabel(value: number, measure: TurnMeasure): string {
  if (measure === 'duration') return `5% took longer than ${formatDuration(value)}`
  return measure === 'cost' ? `5% cost more than ${formatCost(value)}` : `5% used more than ${formatTokens(value)} tokens`
}

export function clearestLabelX(placed: PlacedPoint[], lineY: number, width: number): number {
  const covered = placed.filter((entry) => Math.abs(entry.y - lineY) < LINE_LABEL_HEIGHT_PX / 2).map((entry) => entry.x)
  const half = LINE_LABEL_WIDTH_PX / 2
  let clearest = { x: width / 2, hidden: Infinity }
  for (let offset = 0; offset <= width / 2 - half; offset += LINE_LABEL_STEP_PX) {
    for (const x of [width / 2 + offset, width / 2 - offset]) {
      const hidden = covered.filter((at) => Math.abs(at - x) < half).length
      if (hidden < clearest.hidden) clearest = { x, hidden }
    }
  }
  return clearest.x
}

export function pointReading(point: GraphPoint, measure: TurnMeasure): string {
  return [
    TONE_LABELS[pointTone(point.status)],
    isRunningTurn(point) ? null : formatDuration(point.durationMs),
    point.costUsd == null ? null : formatCost(point.costUsd),
    measure !== 'tokens' || point.tokens == null ? null : `${formatTokens(point.tokens)} tokens`,
  ].filter((part) => part !== null).join(', ')
}

export function bucketBars(
  buckets: GraphData['buckets'],
  domain: TimeSelection,
  width: number,
  height: number,
) {
  const top = buckets.reduce((most, bucket) => Math.max(most, bucket.total), 0)
  if (top === 0) return { path: '', top }
  const path = buckets
    .filter((bucket) => bucket.total > 0 && bucket.endAt > domain.from && bucket.at < domain.to)
    .map((bucket) => {
      const left = positionOf(bucket.at, domain) * width
      const right = positionOf(bucket.endAt, domain) * width
      const barHeight = Math.max(2, (bucket.total / top) * height)
      return `M${left.toFixed(1)} ${height}v${-barHeight.toFixed(1)}h${Math.max(1, right - left - 2).toFixed(1)}v${barHeight.toFixed(1)}z`
    })
    .join('')
  return { path, top }
}
