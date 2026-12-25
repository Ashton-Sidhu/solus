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
// A critically damped spring toward the end as it is on each frame, so content that
// arrives during the glide bends the motion instead of leaving a gap to jump across.
const GLIDE_STIFFNESS_PER_MS = 0.018
const GLIDE_STALLED_MS = 250

const heldScrollDeltas = new WeakMap<Element, number>()

export function holdScrollTop(element: HTMLElement, top: number): void {
  const before = element.scrollTop
  element.scrollTop = top
  const delta = element.scrollTop - before
  if (delta !== 0) heldScrollDeltas.set(element, (heldScrollDeltas.get(element) ?? 0) + delta)
}

interface Glide { frame: number; top: number; velocity: number; steppedAt: number; landing: Promise<void>; land: () => void }

export type EndFollow = ReturnType<typeof createEndFollow>

export function createEndFollow(element: HTMLElement, startsFollowing: boolean) {
  let isFollowing = startsFollowing
  let glide: Glide | undefined
  let isGlidePending = false
  let isDestroyed = false
  let readerIdleTimer: ReturnType<typeof setTimeout> | undefined
  let readerScrollUntil = 0
  let lastScrollTop = element.scrollTop
  const end = () => element.scrollHeight - element.clientHeight
  const distanceFromEnd = () => end() - element.scrollTop
  const pin = () => holdScrollTop(element, element.scrollHeight)
  const endGlide = () => {
    isGlidePending = false
    if (!glide) return
    cancelAnimationFrame(glide.frame)
    const { land } = glide
    glide = undefined
    land()
  }
  const finishGlide = () => {
    if (!glide) return
    endGlide()
    if (isFollowing) pin()
  }
  const release = () => {
    isFollowing = false
    endGlide()
  }
  const stepGlide = (now: number) => {
    if (!glide) return
    const elapsed = Math.max(0, now - glide.steppedAt)
    // Frames stop while the transcript is hidden, and nobody watches a glide then.
    if (elapsed > GLIDE_STALLED_MS || element.clientHeight === 0) return finishGlide()
    const target = end()
    const offset = Math.min(glide.top, target) - target
    const pull = glide.velocity + GLIDE_STIFFNESS_PER_MS * offset
    const decay = Math.exp(-GLIDE_STIFFNESS_PER_MS * elapsed)
    const nextOffset = (offset + pull * elapsed) * decay
    if (nextOffset > -0.5) return finishGlide()
    glide.velocity = (glide.velocity - GLIDE_STIFFNESS_PER_MS * pull * elapsed) * decay
    glide.top = target + nextOffset
    glide.steppedAt = now
    element.scrollTop = glide.top
    glide.frame = requestAnimationFrame(stepGlide)
  }
  const jump = () => {
    isFollowing = true
    endGlide()
    pin()
  }
  const glideToEnd = (): Promise<void> => {
    isFollowing = true
    if (glide) return glide.landing
    if (distanceFromEnd() < 1 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      jump()
      return Promise.resolve()
    }
    let land = () => {}
    const landing = new Promise<void>((resolve) => { land = resolve })
    glide = { frame: requestAnimationFrame(stepGlide), top: element.scrollTop, velocity: 0, steppedAt: performance.now(), landing, land }
    return landing
  }
  const readerIdled = () => {
    const remaining = readerScrollUntil - performance.now()
    if (remaining > 0) {
      readerIdleTimer = setTimeout(readerIdled, remaining)
      return
    }
    readerIdleTimer = undefined
    if (isFollowing && !glide && !isGlidePending && distanceFromEnd() >= 0.5) pin()
  }
  const readerScrolled = () => {
    readerScrollUntil = performance.now() + READER_SCROLL_IDLE_MS
    readerIdleTimer ??= setTimeout(readerIdled, READER_SCROLL_IDLE_MS)
  }
  const readerActed = (event: Event) => {
    if (!glide) return
    if (event instanceof WheelEvent && event.deltaY < 0) release()
    else finishGlide()
  }
  const inputEvents = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const
  const readerEvents = ['wheel', 'touchmove'] as const
  for (const event of inputEvents) element.addEventListener(event, readerActed, { passive: true })
  for (const event of readerEvents) element.addEventListener(event, readerScrolled, { passive: true })
  return {
    get isFollowing() { return isFollowing },
    get isGliding() { return !!glide || isGlidePending },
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
      if (glide || (Math.abs(moved) < 0.5 && distance >= 1)) {
        if (glide) lastScrollTop = top
        return
      }
      lastScrollTop = top
      if (distance < 1 || (moved > 0 && distance < AT_END_PX)) isFollowing = true
      else if (moved < 0) isFollowing = false
    },
    jump,
    glideToEnd,
    release,
    followWhenNearEnd() {
      if (!isFollowing && distanceFromEnd() < AT_END_PX) jump()
    },
    glideAfterPaint() {
      isFollowing = true
      if (glide || isGlidePending) return
      isGlidePending = true
      void afterPaint().then(() => {
        if (!isGlidePending) return
        isGlidePending = false
        if (!isDestroyed && isFollowing) void glideToEnd()
      })
    },
    destroy() {
      isDestroyed = true
      endGlide()
      if (readerIdleTimer) clearTimeout(readerIdleTimer)
      for (const event of inputEvents) element.removeEventListener(event, readerActed)
      for (const event of readerEvents) element.removeEventListener(event, readerScrolled)
    },
  }
}
