import { ownerWindowOf } from '../../../lib/owner-window'

function isWheelNotch({ deltaMode, deltaY, wheelDeltaY }: WheelEvent & { wheelDeltaY?: number }) {
  if (deltaMode !== 0) return true
  // Chromium reports mouse detents in multiples of 120. Leave precise and unknown pixel devices native.
  if (!wheelDeltaY || wheelDeltaY % 120 !== 0) return false
  return Math.abs(wheelDeltaY + deltaY) >= 1 && Math.abs(wheelDeltaY + 3 * deltaY) >= 1
}

export function createMinimapMotion(scroll: HTMLElement, rail: HTMLElement) {
  const view = ownerWindowOf(scroll)
  const reduced = view.matchMedia('(prefers-reduced-motion: reduce)')
  let frame = 0
  let pendingWheel = 0
  let interruption: AbortController | undefined
  let lastStep = 0
  let wheelEnd = 0

  function stop() {
    interruption?.abort()
    interruption = undefined
    view.cancelAnimationFrame(frame)
    pendingWheel = 0
  }

  function begin() {
    stop()
    interruption = new view.AbortController()
    const { signal } = interruption
    const options = { capture: true, passive: true, signal }
    view.addEventListener('pointerdown', stop, options)
    view.addEventListener('keydown', stop, options)
    view.addEventListener('wheel', (event) => {
      if (!event.composedPath().includes(rail)) stop()
    }, options)
    return () => signal.aborted
  }

  function glideToMessage(remaining: () => number) {
    const start = view.performance.now()
    let previous = 0
    const step = (now: number) => {
      const progress = Math.min(1, Math.max(0, (now - start) / 230))
      // Apply only this frame's share. Virtualized rows can change height mid-glide.
      const share = 1 - ((1 - progress) / (1 - previous)) ** 3
      const top = scroll.scrollTop
      const distance = remaining()
      scroll.scrollTop = top + distance * share
      previous = progress
      if (progress < 1 && Math.abs(distance * (1 - share)) > 0.5) frame = view.requestAnimationFrame(step)
      else stop()
    }
    frame = view.requestAnimationFrame(step)
  }

  function stepWheel(now: number) {
    // A burst adds distance without resetting the frame clock. Bound the tail even on pixel-rounded scrollers.
    const elapsed = Math.max(0, now - lastStep)
    lastStep = now
    const remaining = pendingWheel * Math.exp(-elapsed / 32)
    const done = now >= wheelEnd || Math.abs(remaining) < 1
    const top = scroll.scrollTop
    scroll.scrollTop = top + pendingWheel - (done ? 0 : remaining)
    pendingWheel -= scroll.scrollTop - top
    if (done || !pendingWheel) stop()
    else frame = view.requestAnimationFrame(stepWheel)
  }

  function onWheel(event: WheelEvent) {
    const { deltaY, deltaX, deltaMode } = event
    if (!isWheelNotch(event) || reduced.matches || !event.cancelable || event.defaultPrevented ||
      event.ctrlKey || !deltaY || Math.abs(deltaX) > Math.abs(deltaY)) {
      if (interruption) stop()
      return
    }
    event.preventDefault()
    const distance = deltaY * (deltaMode === 1 ? 16 : deltaMode === 2 ? scroll.clientHeight : 1)
    const now = view.performance.now()
    wheelEnd = now + 150
    if (distance * pendingWheel < 0) stop()
    if (!pendingWheel) {
      begin()
      lastStep = now
      frame = view.requestAnimationFrame(stepWheel)
    }
    const top = scroll.scrollTop
    const target = Math.min(scroll.scrollHeight - scroll.clientHeight, Math.max(0, top + pendingWheel + distance))
    pendingWheel = target - top
    if (!pendingWheel) stop()
  }

  async function jump(
    id: string,
    top: number,
    inset: number,
    prepare: (offset: number | undefined, cancelled: () => boolean) => Promise<void>,
  ) {
    const cancelled = begin()
    // Stage a distant turn within the virtualizer's 600px overscan before gliding into place.
    const travel = reduced.matches ? 0 : Math.min(480, scroll.clientHeight * 0.65)
    const distance = top - inset - scroll.scrollTop
    const offset = Math.abs(distance) > travel ? -inset - Math.sign(distance) * travel : undefined
    await prepare(offset, cancelled)
    if (cancelled()) return
    const node = scroll.querySelector<HTMLElement>(`[data-nav-msg-id="${CSS.escape(id)}"]`)
    if (!node) return stop()
    const remaining = () => node.isConnected ? node.getBoundingClientRect().top - scroll.getBoundingClientRect().top - inset : 0
    if (reduced.matches || Math.abs(remaining()) < 1) {
      scroll.scrollTop += remaining()
      stop()
    } else glideToMessage(remaining)
  }

  rail.addEventListener('wheel', onWheel, { passive: false })
  return {
    jump,
    destroy() {
      stop()
      rail.removeEventListener('wheel', onWheel)
    },
  }
}
