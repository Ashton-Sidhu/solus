const INPUT_BAR_CLEARANCE = 100

function scrollerFor(element: HTMLElement): HTMLElement | null {
  let node = element.parentElement
  while (node) {
    const { overflowY } = getComputedStyle(node)
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) {
      return node
    }
    node = node.parentElement
  }
  return null
}

export function revealInTranscript(element: HTMLElement): void {
  const scroller = scrollerFor(element)
  if (!scroller) return
  const card = element.getBoundingClientRect()
  const view = scroller.getBoundingClientRect()

  const hidden = card.bottom - (view.bottom - INPUT_BAR_CLEARANCE)
  if (hidden <= 0) return
  const headroom = Math.max(0, card.top - view.top)
  scroller.scrollBy({ top: Math.min(hidden, headroom), behavior: 'smooth' })
}

export function revealTurnItem(from: HTMLElement, itemKey: string): void {
  const turn = from.closest('[data-slot="transcript-turn"]')
  const item = turn?.querySelector<HTMLElement>(`[data-item-key="${CSS.escape(itemKey)}"]`)
  if (!item) return
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  item.scrollIntoView({ block: 'center', behavior: reduceMotion ? 'instant' : 'smooth' })
  item.querySelector<HTMLElement>('button:not(:disabled), a[href]')?.focus({ preventScroll: true })
}
