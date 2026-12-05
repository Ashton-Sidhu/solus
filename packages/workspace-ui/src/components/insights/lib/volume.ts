import { providerMark } from './provider'
import type { TurnRow } from './turn-rows'
import type { MetricsTurnVolumeBucket } from '@solus/contracts/observability-types'





export const VOLUME_BUCKETS = 48

const BUCKET_SLOT_PX = 21

const BUCKET_RANGE = { min: 16, max: 112 }

export function bucketCountForWidth(width: number): number {
  if (!Number.isFinite(width) || width <= 0) return VOLUME_BUCKETS
  const slots = Math.round(width / BUCKET_SLOT_PX)
  return Math.min(BUCKET_RANGE.max, Math.max(BUCKET_RANGE.min, slots))
}

export interface VolumePoint {
  at: number
  provider: string | null
  failed: boolean
  costUsd: number | null
  durationMs: number | null
}

export interface VolumeBucket {
  at: number
  endAt: number
  total: number
  claudeCode: number
  codex: number
  antigravity: number
  unknownProvider: number
  costUsd: number
  costedCount: number
}

export interface TimeSelection {
  from: number
  to: number
}

export interface VolumeViewport {
  from: number
  to: number
}

export function volumeViewport(
  from: number,
  to: number,
  selection: TimeSelection | null,
): VolumeViewport {
  if (!selection) return { from, to }
  const selectedFrom = Math.max(from, selection.from)
  const selectedTo = Math.min(to, selection.to)
  return selectedTo > selectedFrom ? { from: selectedFrom, to: selectedTo } : { from, to }
}

export function isFailedStatus(status: string | null): boolean {
  return status === 'error' || status === 'interrupted'
}

export function turnPoints(rows: TurnRow[]): VolumePoint[] {
  return rows.map((row) => ({
    at: row.startedAt,
    provider: row.provider,
    failed: isFailedStatus(row.status),
    costUsd: row.costUsd,
    durationMs: row.durationMs,
  }))
}

export function pointExtent(points: VolumePoint[]): { from: number; to: number } | null {
  if (points.length === 0) return null
  let from = Infinity
  let to = -Infinity
  for (const point of points) {
    from = Math.min(from, point.at)
    to = Math.max(to, point.at)
  }
  if (to === from) return { from: from - 30_000, to: to + 30_000 }
  return { from, to: to + (to - from) / (VOLUME_BUCKETS - 1) }
}

export interface VolumeWindow {
  from: number
  to: number
  coversRange: boolean
}

export function volumeWindow(
  points: VolumePoint[],
  rangeFrom: number,
  rangeTo: number,
): VolumeWindow {
  const inRange = points.every((point) => point.at >= rangeFrom && point.at < rangeTo)
  if (inRange) return { from: rangeFrom, to: rangeTo, coversRange: true }
  const extent = pointExtent(points)
  return extent ? { ...extent, coversRange: false } : { from: rangeFrom, to: rangeTo, coversRange: true }
}

export function bucketPoints(
  points: VolumePoint[],
  from: number,
  to: number,
  count = VOLUME_BUCKETS,
): VolumeBucket[] {
  const width = Math.max(1, (to - from) / count)
  const buckets: VolumeBucket[] = Array.from({ length: count }, (_, index) => ({
    at: from + index * width,
    endAt: from + (index + 1) * width,
    total: 0,
    claudeCode: 0,
    codex: 0,
    antigravity: 0,
    unknownProvider: 0,
    costUsd: 0,
    costedCount: 0,
  }))
  for (const point of points) {
    const index = Math.floor((point.at - from) / width)
    if (index < 0 || index >= count) continue
    buckets[index].total += 1
    if (point.costUsd != null) {
      buckets[index].costUsd += point.costUsd
      buckets[index].costedCount += 1
    }
    const mark = providerMark(point.provider)
    if (mark === 'claude') {
      buckets[index].claudeCode += 1
    } else if (mark === 'codex') {
      buckets[index].codex += 1
    } else if (mark === 'antigravity') {
      buckets[index].antigravity += 1
    } else {
      buckets[index].unknownProvider += 1
    }
  }
  return buckets
}

export function rebucketVolume(
  source: MetricsTurnVolumeBucket[],
  from: number,
  to: number,
  count: number,
): VolumeBucket[] {
  const width = Math.max(1, (to - from) / count)
  const buckets: VolumeBucket[] = Array.from({ length: count }, (_, index) => ({
    at: from + index * width,
    endAt: from + (index + 1) * width,
    total: 0,
    claudeCode: 0,
    codex: 0,
    antigravity: 0,
    unknownProvider: 0,
    costUsd: 0,
    costedCount: 0,
  }))
  for (const item of source) {
    const midpoint = item.at + (item.endAt - item.at) / 2
    const index = Math.min(count - 1, Math.max(0, Math.floor((midpoint - from) / width)))
    const bucket = buckets[index]
    bucket.total += item.total
    bucket.claudeCode += item.claudeCode
    bucket.codex += item.codex
    bucket.antigravity += item.antigravity
    bucket.unknownProvider += item.unknownProvider
    bucket.costUsd += item.costUsd
    bucket.costedCount += item.costedCount
  }
  return buckets
}

const COST_AXIS_STEPS = [1, 2, 5]

export function costAxisMax(buckets: VolumeBucket[]): number {
  const peak = Math.max(0, ...buckets.map((bucket) => bucket.costUsd))
  if (peak <= 0) return 0
  const magnitude = 10 ** Math.floor(Math.log10(peak))
  const step = COST_AXIS_STEPS.find((rung) => peak <= rung * magnitude)
  return step ? step * magnitude : 10 * magnitude
}

export function providerTotals(
  buckets: VolumeBucket[],
): Pick<VolumeBucket, 'claudeCode' | 'codex' | 'antigravity' | 'unknownProvider'> {
  const totals = { claudeCode: 0, codex: 0, antigravity: 0, unknownProvider: 0 }
  for (const bucket of buckets) {
    totals.claudeCode += bucket.claudeCode
    totals.codex += bucket.codex
    totals.antigravity += bucket.antigravity
    totals.unknownProvider += bucket.unknownProvider
  }
  return totals
}

export function countAxisTicks(tallestBar: number): number[] {
  if (tallestBar <= 1) return [0, 1]
  const top = 2 * Math.ceil(tallestBar / 2)
  return [0, top / 2, top]
}

export const STACK_GAP_PX = 2

export function stackGapUnits(axisTop: number, plotHeightPx: number): number {
  if (!(axisTop > 0) || !(plotHeightPx > 0)) return 0
  return (axisTop * STACK_GAP_PX) / plotHeightPx
}

export function stackedSegment(from: number, to: number, gap: number): [number, number] {
  if (to - from <= gap * 2) return [from, to]
  return [from + gap, to]
}

export function pointsWithinSelection(
  points: VolumePoint[],
  selection: TimeSelection | null,
): VolumePoint[] {
  if (!selection) return points
  return points.filter((point) => point.at >= selection.from && point.at < selection.to)
}

export function withinSelection(rows: TurnRow[], selection: TimeSelection | null): TurnRow[] {
  if (!selection) return rows
  return rows.filter((row) => row.startedAt >= selection.from && row.startedAt < selection.to)
}

export function bucketAxisTicks(buckets: readonly { at: number }[], count = 5): number[] {
  if (buckets.length <= count) return buckets.map((bucket) => bucket.at)
  const steps = Math.max(1, count - 1)
  const indexes = new Set(
    Array.from({ length: count }, (_, step) => Math.round((step * (buckets.length - 1)) / steps)),
  )
  return [...indexes].map((index) => buckets[index].at)
}

export interface VolumeStats {
  counted: number
  failed: number
  failureRate: number
  totalCostUsd: number | null
  p50DurationMs: number | null
  p95DurationMs: number | null
}

function percentile(sorted: number[], fraction: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))]
}

export function volumeStats(points: VolumePoint[]): VolumeStats {
  const failed = points.filter((point) => point.failed).length
  const costed = points.filter((point) => point.costUsd != null)
  const durations = points
    .map((point) => point.durationMs)
    .filter((value): value is number => value != null)
    .sort((a, b) => a - b)
  return {
    counted: points.length,
    failed,
    failureRate: points.length ? failed / points.length : 0,
    totalCostUsd: costed.length ? costed.reduce((sum, point) => sum + (point.costUsd ?? 0), 0) : null,
    p50DurationMs: durations.length ? percentile(durations, 0.5) : null,
    p95DurationMs: durations.length >= 4 ? percentile(durations, 0.95) : null,
  }
}
