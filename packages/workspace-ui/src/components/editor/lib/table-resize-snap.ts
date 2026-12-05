
export const SNAP_TOLERANCE_PX = 4

export function columnSnapCandidates(
  tableWidth: number,
  columnCount: number,
  contentWidth: number | null,
): number[] {
  const candidates: number[] = []
  if (columnCount > 0 && tableWidth > 0) candidates.push(tableWidth / columnCount)
  if (contentWidth !== null && contentWidth > 0) candidates.push(contentWidth)
  return candidates
}

export function snapWidth(
  width: number,
  candidates: number[],
  tolerance = SNAP_TOLERANCE_PX,
): number {
  let best: number | null = null
  let bestGap = tolerance
  for (const candidate of candidates) {
    const gap = Math.abs(candidate - width)
    if (gap <= bestGap) {
      best = candidate
      bestGap = gap
    }
  }
  return best ?? width
}

export function snappedClientX(
  dragging: { startX: number; startWidth: number },
  clientX: number,
  candidates: number[],
  tolerance = SNAP_TOLERANCE_PX,
): number {
  const requested = dragging.startWidth + clientX - dragging.startX
  const snapped = snapWidth(requested, candidates, tolerance)
  if (snapped === requested) return clientX
  return dragging.startX + snapped - dragging.startWidth
}
