import { ownerWindowOf } from '../../../lib/owner-window'

export function stashDrawerVerticalPosition(
  edgeTop: number,
  viewportTop: number,
  viewportHeight: number,
) {
  const margin = Math.min(12, viewportHeight / 4)
  const top = viewportTop + margin
  const availableHeight = viewportHeight - margin * 2
  const bottom = Math.min(top + availableHeight, Math.max(edgeTop, top + 96))
  return { bottom, maxHeight: bottom - top }
}

export function attachStashDrawer(drawer: HTMLElement, anchor: HTMLElement) {
  const card = anchor.closest<HTMLElement>('[data-slot="composer"]') ?? anchor
  card.parentElement?.insertBefore(drawer, card)
  const ownerWindow = ownerWindowOf(anchor)
  const viewport = ownerWindow.visualViewport
  let frame = 0

  function position() {
    frame = 0
    const container = drawer.offsetParent
    if (!(container instanceof HTMLElement)) return
    const box = container.getBoundingClientRect()
    const bounds = card.getBoundingClientRect()
    const radius = parseFloat(getComputedStyle(card).borderTopLeftRadius) || 0
    const inset = Math.min(radius + 6, bounds.width / 10)
    const { bottom, maxHeight } = stashDrawerVerticalPosition(
      bounds.top + 1,
      viewport?.offsetTop ?? 0,
      viewport?.height ?? ownerWindow.innerHeight,
    )
    drawer.style.left = `${bounds.left - box.left - container.clientLeft + inset}px`
    drawer.style.width = `${bounds.width - inset * 2}px`
    drawer.style.bottom = `${box.bottom - bottom}px`
    drawer.style.maxHeight = `${maxHeight}px`
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(position)
  }

  position()
  const observer = new ResizeObserver(schedule)
  observer.observe(card)
  if (drawer.offsetParent) observer.observe(drawer.offsetParent)
  ownerWindow.addEventListener('resize', schedule)
  viewport?.addEventListener('resize', schedule)

  return {
    destroy() {
      if (frame) cancelAnimationFrame(frame)
      observer.disconnect()
      ownerWindow.removeEventListener('resize', schedule)
      viewport?.removeEventListener('resize', schedule)
      drawer.remove()
    },
  }
}
