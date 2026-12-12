import type { TurnRow } from './turn-rows'

export interface TimeSelection {
  from: number
  to: number
}

export function pointWindow(points: ReadonlyArray<{ at: number }>, rangeFrom: number, rangeTo: number): TimeSelection {
  const inRange = points.every((point) => point.at >= rangeFrom && point.at < rangeTo)
  if (inRange) return { from: rangeFrom, to: rangeTo }
  let from = Infinity
  let to = -Infinity
  for (const { at } of points) {
    from = Math.min(from, at)
    to = Math.max(to, at)
  }
  const margin = Math.max(30_000, (to - from) * 0.02)
  return { from: from - margin, to: to + margin }
}

export function withinSelection(rows: TurnRow[], selection: TimeSelection | null): TurnRow[] {
  if (!selection) return rows
  return rows.filter((row) => row.startedAt >= selection.from && row.startedAt < selection.to)
}

export function isZoom(from: TimeSelection, to: TimeSelection): boolean {
  const ratio = (to.to - to.from) / (from.to - from.from)
  return ratio < 0.9 || ratio > 1.1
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

export function bucketAxisTicks(buckets: readonly { at: number }[], count = 5): number[] {
  if (buckets.length <= count) return buckets.map((bucket) => bucket.at)
  const steps = Math.max(1, count - 1)
  const indexes = new Set(
    Array.from({ length: count }, (_, step) => Math.round((step * (buckets.length - 1)) / steps)),
  )
  return [...indexes].map((index) => buckets[index].at)
}
