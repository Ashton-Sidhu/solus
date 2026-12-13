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
