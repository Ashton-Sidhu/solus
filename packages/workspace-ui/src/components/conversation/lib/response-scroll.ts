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
const READER_SCROLL_IDLE_MS = 150
const GLIDE_MAX_MS = 600

const heldScrollDeltas = new WeakMap<Element, number>()

export function holdScrollTop(element: HTMLElement, top: number): void {
  const before = element.scrollTop
  element.scrollTop = top
  const delta = element.scrollTop - before
  if (delta !== 0) heldScrollDeltas.set(element, (heldScrollDeltas.get(element) ?? 0) + delta)
}

export type EndFollow = ReturnType<typeof createEndFollow>

export function createEndFollow(element: HTMLElement, startsFollowing: boolean) {
  let isFollowing = startsFollowing
  let isGliding = false
  let isGlidePending = false
  let isDestroyed = false
  let glideTimer: ReturnType<typeof setTimeout> | undefined
  let readerIdleTimer: ReturnType<typeof setTimeout> | undefined
  let readerScrollUntil = 0
  let lastScrollTop = element.scrollTop
  const distanceFromEnd = () => element.scrollHeight - element.scrollTop - element.clientHeight
  const pin = () => holdScrollTop(element, element.scrollHeight)
  const endGlide = () => {
    isGliding = false
    isGlidePending = false
    if (glideTimer) clearTimeout(glideTimer)
    glideTimer = undefined
  }
  const finishGlide = () => {
    if (!isGliding) return
    endGlide()
    if (isFollowing) pin()
  }
  const release = () => {
    isFollowing = false
    const wasGliding = isGliding
    endGlide()
    if (wasGliding) element.scrollTo({ top: element.scrollTop, behavior: 'instant' })
  }
  const go = (smooth: boolean) => {
    endGlide()
    if (!smooth || distanceFromEnd() < 1 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return pin()
    isGliding = true
    element.scrollTo({ top: element.scrollHeight, behavior: 'smooth' })
    glideTimer = setTimeout(finishGlide, GLIDE_MAX_MS)
  }
  const jump = (smooth = false) => {
    isFollowing = true
    go(smooth)
  }
  const readerIdled = () => {
    const remaining = readerScrollUntil - performance.now()
    if (remaining > 0) {
      readerIdleTimer = setTimeout(readerIdled, remaining)
      return
    }
    readerIdleTimer = undefined
    if (isFollowing && !isGliding && !isGlidePending && distanceFromEnd() >= 0.5) pin()
  }
  const readerScrolled = () => {
    readerScrollUntil = performance.now() + READER_SCROLL_IDLE_MS
    readerIdleTimer ??= setTimeout(readerIdled, READER_SCROLL_IDLE_MS)
  }
  const readerActed = (event: Event) => {
    if (!isGliding) return
    if (event instanceof WheelEvent && event.deltaY < 0) release()
    else finishGlide()
  }
  const glideStopped = () => {
    if (isGliding && distanceFromEnd() < 1) finishGlide()
  }
  const inputEvents = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const
  const readerEvents = ['wheel', 'touchmove'] as const
  for (const event of inputEvents) element.addEventListener(event, readerActed, { passive: true })
  for (const event of readerEvents) element.addEventListener(event, readerScrolled, { passive: true })
  element.addEventListener('scrollend', glideStopped)
  return {
    get isFollowing() { return isFollowing },
    get isGliding() { return isGliding || isGlidePending },
    get isReaderScrolling() { return performance.now() < readerScrollUntil },
    get isAwayFromEnd() { return !isFollowing && distanceFromEnd() >= AT_END_PX },
    scrolled() {
      if (element.clientHeight === 0) {
        heldScrollDeltas.delete(element)
        return
      }
      const top = element.scrollTop
      lastScrollTop += heldScrollDeltas.get(element) ?? 0
      heldScrollDeltas.delete(element)
      if (performance.now() < readerScrollUntil) readerScrolled()
      const moved = top - lastScrollTop
      const distance = distanceFromEnd()
      if (isGliding || (Math.abs(moved) < 0.5 && distance >= 1)) {
        if (isGliding) lastScrollTop = top
        return
      }
      lastScrollTop = top
      if (distance < 1 || (moved > 0 && distance < AT_END_PX)) isFollowing = true
      else if (moved < 0) isFollowing = false
    },
    jump,
    release,
    followWhenNearEnd() {
      if (!isFollowing && distanceFromEnd() < AT_END_PX) jump()
    },
    glideAfterPaint() {
      endGlide()
      isFollowing = true
      isGlidePending = true
      void afterPaint().then(() => {
        if (!isGlidePending) return
        isGlidePending = false
        if (!isDestroyed && isFollowing) go(true)
      })
    },
    destroy() {
      isDestroyed = true
      endGlide()
      if (readerIdleTimer) clearTimeout(readerIdleTimer)
      for (const event of inputEvents) element.removeEventListener(event, readerActed)
      for (const event of readerEvents) element.removeEventListener(event, readerScrolled)
      element.removeEventListener('scrollend', glideStopped)
    },
  }
}
