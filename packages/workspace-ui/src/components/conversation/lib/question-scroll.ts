const MAX_CONTEXT_HEIGHT = 160
const CONTEXT_VIEWPORT_RATIO = 0.25

export function questionAnchorScrollTop(
  scrollTop: number,
  cardTopWithinViewport: number,
  viewportHeight: number,
): number {
  const contextHeight = Math.min(
    MAX_CONTEXT_HEIGHT,
    viewportHeight * CONTEXT_VIEWPORT_RATIO,
  )
  return Math.max(0, scrollTop + cardTopWithinViewport - contextHeight)
}
