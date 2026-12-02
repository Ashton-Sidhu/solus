const MAX_CONTEXT_HEIGHT = 160
const CONTEXT_VIEWPORT_RATIO = 0.25

/**
 * Place a newly mounted question below a slice of the preceding transcript.
 * Pinning the card's bottom would let a tall question consume the whole
 * viewport and make the context it asks about appear to have disappeared.
 */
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

/**
 * The least height of the transcript after a question card leaves, or null
 * when the card can leave without moving the view. A card that leaves while
 * the reader is near the end shortens the transcript, and the browser then
 * moves the whole transcript down by the card's height before the reply
 * pushes it back up. Keeping the height lets the answer, the reply, and a
 * steer sent with the answer fill the card's room in place.
 */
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
