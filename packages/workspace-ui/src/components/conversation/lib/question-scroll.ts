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

export function answeredQuestionRoom(view: {
  scrollTop: number
  scrollHeight: number
  clientHeight: number
  contentHeight: number
  cardHeight: number
}): number | null {
  const endWithoutCard = Math.max(0, view.scrollHeight - view.cardHeight - view.clientHeight)
  if (endWithoutCard >= view.scrollTop) return null
  return Math.ceil(view.contentHeight)
}
