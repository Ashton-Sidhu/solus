import { afterPaint } from '../../../lib/after-paint'

export function scrollConversationTo(element: HTMLElement, top: number): void {
  element.scrollTo({
    top: Math.max(0, Math.min(top, element.scrollHeight - element.clientHeight)),
    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
  })
}

const SETTLE_MAX_FRAMES = 60

export function settleScroll(
  element: HTMLElement,
  target: () => number | undefined,
  isCancelled: () => boolean,
): Promise<void> {
  return new Promise((resolve) => {
    let stableFrames = 0
    let frames = 0
    const clampToTarget = () => {
      const top = target()
      if (top === undefined) return undefined
      const clamped = Math.max(0, Math.min(top, element.scrollHeight - element.clientHeight))
      if (Math.abs(element.scrollTop - clamped) > 1) {
        element.scrollTop = clamped
        return true
      }
      return false
    }
    if (isCancelled()) return resolve()
    const initial = clampToTarget()
    if (initial === undefined) return resolve()
    const reconcile = () => {
      frames += 1
      if (isCancelled() || frames > SETTLE_MAX_FRAMES) return resolve()
      const wrote = clampToTarget()
      if (wrote === undefined) return resolve()
      if (wrote) {
        stableFrames = 0
      } else if (++stableFrames >= 1) return resolve()
      requestAnimationFrame(reconcile)
    }
    requestAnimationFrame(reconcile)
  })
}

const NEW_TURN_TOP_GAP_PX = 16

export function newTurnMinHeight(viewHeight: number, occupiedHeight: number): string {
  return `max(0px, calc(${viewHeight - occupiedHeight - NEW_TURN_TOP_GAP_PX}px - var(--solus-composer-inset, 0px)))`
}

export const AT_END_PX = 60
const HOLD_MS = 160
const READER_SCROLL_IDLE_MS = 150

export function createEndFollow(element: HTMLElement, startAtEnd: boolean) {
  let atEnd = startAtEnd
  let moving = false
  let isGlideAfterPaintPending = false
  let isDestroyed = false
  let settleTimer: ReturnType<typeof setTimeout> | undefined
  let heldUntil = 0
  let readerScrollUntil = 0
  let lastScrollTop = element.scrollTop
  let isFollowQueued = false
  const settle = () => {
    moving = false
    if (settleTimer) clearTimeout(settleTimer)
    settleTimer = undefined
  }
  const cancel = () => {
    isFollowQueued = false
    if (moving) element.scrollTo({ top: element.scrollTop, behavior: 'instant' })
    settle()
  }
  const readerScrolled = () => { readerScrollUntil = performance.now() + READER_SCROLL_IDLE_MS }
  const distanceFromEnd = () => element.scrollHeight - element.scrollTop - element.clientHeight
  const scrolled = () => {
    const movedUp = element.scrollTop < lastScrollTop
    lastScrollTop = element.scrollTop
    if (performance.now() < readerScrollUntil) return readerScrolled()
    if (!atEnd || !movedUp || distanceFromEnd() < 1) return
    cancel()
    readerScrolled()
  }
  const go = (smooth: boolean) => {
    const animate = smooth && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (settleTimer) clearTimeout(settleTimer)
    moving = animate
    element.scrollTo({ top: element.scrollHeight, behavior: animate ? 'smooth' : 'instant' })
    if (animate) settleTimer = setTimeout(glideEnded, 600)
  }
  const jump = (smooth = false) => {
    atEnd = true
    heldUntil = 0
    go(smooth)
  }
  const inputEvents = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const
  const readerEvents = ['wheel', 'touchmove'] as const
  for (const event of inputEvents) element.addEventListener(event, cancel, { passive: true })
  for (const event of readerEvents) element.addEventListener(event, readerScrolled, { passive: true })
  element.addEventListener('scroll', scrolled, { passive: true })
  const glideEnded = () => {
    settle()
    if (!isFollowQueued) return
    isFollowQueued = false
    if (atEnd && performance.now() >= readerScrollUntil) go(true)
  }
  element.addEventListener('scrollend', glideEnded)
  return {
    get atEnd() { return atEnd },
    get moving() { return moving },
    get isReaderScrolling() { return performance.now() < readerScrollUntil },
    measure() {
      if (moving) return
      const isLeavingEnd = !atEnd && element.scrollTop < lastScrollTop
      atEnd = !isLeavingEnd && distanceFromEnd() < AT_END_PX
    },
    follow(smooth: boolean) {
      if (isGlideAfterPaintPending || !atEnd || performance.now() < heldUntil || performance.now() < readerScrollUntil) return
      if (moving) isFollowQueued = true
      else go(smooth)
    },
    jump,
    glideAfterPaint() {
      isGlideAfterPaintPending = true
      void afterPaint().then(() => {
        isGlideAfterPaintPending = false
        if (!isDestroyed) jump(true)
      })
    },
    hold() { heldUntil = performance.now() + HOLD_MS },
    release() {
      atEnd = false
      cancel()
    },
    destroy() {
      isDestroyed = true
      cancel()
      for (const event of inputEvents) element.removeEventListener(event, cancel)
      for (const event of readerEvents) element.removeEventListener(event, readerScrolled)
      element.removeEventListener('scroll', scrolled)
      element.removeEventListener('scrollend', glideEnded)
    },
  }
}
