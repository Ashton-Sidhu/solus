import type { PlanComment } from '@solus/contracts/types'

export interface MeasuredAnchor {
  id: string
  anchorTop: number
  anchorBottom: number
  anchorRight: number
  visible: boolean
}

export function measureAnchors(
  scrollContainer: HTMLElement | null,
  comments: PlanComment[],
): MeasuredAnchor[] {
  if (!scrollContainer) return []
  const containerRect = scrollContainer.getBoundingClientRect()
  const ids = new Set(comments.map((comment) => comment.id))
  const measured = new Map<string, MeasuredAnchor>()
  for (const part of scrollContainer.querySelectorAll<HTMLElement>("mark[data-plan-comment]")) {
    const id = part.dataset.planComment
    if (!id || !ids.has(id)) continue
    const rects = part.getClientRects()
    const first = rects[0] ?? part.getBoundingClientRect()
    const last = rects[rects.length - 1] ?? first
    const anchorTop = measured.get(id)?.anchorTop ?? first.top
    measured.set(id, {
      id,
      anchorTop,
      anchorBottom: last.bottom,
      anchorRight: last.right,
      visible: last.bottom > containerRect.top && anchorTop < containerRect.bottom,
    })
  }
  return [...measured.values()]
}

export function countThreadsByHeading(
  anchorPositions: { id: string; pos: number }[],
  headingPositions: number[],
): Map<number, number> {
  const counts = new Map<number, number>()
  const headings = [...headingPositions].sort((a, b) => a - b)
  for (const anchor of anchorPositions) {
    let owner: number | null = null
    for (const pos of headings) {
      if (pos <= anchor.pos) owner = pos
      else break
    }
    if (owner === null) continue
    counts.set(owner, (counts.get(owner) ?? 0) + 1)
  }
  return counts
}
