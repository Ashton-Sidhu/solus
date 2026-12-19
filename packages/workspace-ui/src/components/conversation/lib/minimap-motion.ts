import { ownerWindowOf } from '../../../lib/owner-window'

export function createMinimapMotion(scroll: HTMLElement, rail: HTMLElement) {
  const view = ownerWindowOf(scroll)
  const reduced = view.matchMedia('(prefers-reduced-motion: reduce)')
  let frame = 0
  let pendingWheel = 0
  let interruption: AbortController | undefined
  let forwarded: WheelEvent | undefined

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
      if (event !== forwarded && !event.composedPath().includes(rail)) stop()
    }, options)
    return () => signal.aborted
  }

  function glide(remaining: () => number, duration: number, wheel = false) {
    const start = view.performance.now()
    let previous = 0
    const step = (now: number) => {
      const progress = Math.min(1, Math.max(0, (now - start) / duration))
      // Apply only this frame's share. Virtualized rows can change height mid-glide.
      const share = 1 - ((1 - progress) / (1 - previous)) ** 3
      const top = scroll.scrollTop
      const distance = remaining()
      scroll.scrollTop = top + distance * share
      if (wheel) {
        pendingWheel -= scroll.scrollTop - top
      }
      previous = progress
      if (progress < 1 && Math.abs(distance * (1 - share)) > 0.5) frame = view.requestAnimationFrame(step)
      else stop()
    }
    frame = view.requestAnimationFrame(step)
  }

  function onWheel(event: WheelEvent & { wheelDeltaY?: number }) {
    const { deltaY, deltaX, deltaMode, wheelDeltaY } = event
    if (event.defaultPrevented || event.ctrlKey || !deltaY || Math.abs(deltaX) > Math.abs(deltaY)) return
    event.preventDefault()
    forwarded = new view.WheelEvent('wheel', event)
    const accepted = scroll.dispatchEvent(forwarded)
    forwarded = undefined
    if (!accepted) return stop()
    const distance = deltaY * (deltaMode === 1 ? 16 : deltaMode === 2 ? scroll.clientHeight : 1)
    // Chromium reports precise input at 1x or 3x. Unknown pixel devices retain native timing.
    const precise = deltaMode === 0 && (wheelDeltaY === undefined ||
      Math.abs(wheelDeltaY + deltaY) < 1 || Math.abs(wheelDeltaY + 3 * deltaY) < 1)
    if (precise || reduced.matches) {
      stop()
      scroll.scrollTop += distance
      return
    }
    const target = Math.min(scroll.scrollHeight - scroll.clientHeight, Math.max(0, scroll.scrollTop + pendingWheel + distance))
    begin()
    pendingWheel = target - scroll.scrollTop
    if (pendingWheel) glide(() => pendingWheel, 150, true)
    else stop()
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
    } else glide(remaining, 230)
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
