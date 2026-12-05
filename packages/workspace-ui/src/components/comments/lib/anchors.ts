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
  const measured: MeasuredAnchor[] = []
  for (const comment of comments) {
    const anchor = measureOne(scrollContainer, containerRect, comment.id, `mark[data-plan-comment="${comment.id}"]`)
    if (anchor) measured.push(anchor)
  }
  return measured
}

function measureOne(
  scrollContainer: HTMLElement,
  containerRect: DOMRect,
  id: string,
  selector: string,
): MeasuredAnchor | null {
  const parts = scrollContainer.querySelectorAll<HTMLElement>(selector)
  const rects: DOMRect[] = []
  for (const part of parts) {
    const own = part.getClientRects()
    if (own.length === 0) rects.push(part.getBoundingClientRect())
    else for (const rect of own) rects.push(rect)
  }
  if (rects.length === 0) return null
  const first = rects[0]
  const last = rects[rects.length - 1]
  return {
    id,
    anchorTop: first.top,
    anchorBottom: last.bottom,
    anchorRight: last.right,
    visible: last.bottom > containerRect.top && first.top < containerRect.bottom,
  }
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
