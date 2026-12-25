import { tick } from 'svelte'
import './vertical-reorder.css'

interface VerticalReorder {
  source(target: Element, event: PointerEvent): HTMLElement | null | undefined
  keyboardSource?(target: Element): HTMLElement | null | undefined
  siblings(source: HTMLElement): HTMLElement[]
  scroller(source: HTMLElement): HTMLElement
  bounds?(source: HTMLElement): Element
  move(source: HTMLElement, target: HTMLElement, placement: 'before' | 'after'): void
  durationMs?(): number
  nativeDrag?: boolean
}

const motion = { duration: 190, easing: 'cubic-bezier(0.2, 0.85, 0.25, 1)' }

function measure(item: HTMLElement, list: VerticalReorder) {
  const nodes = list.siblings(item)
  const from = nodes.indexOf(item)
  if (from < 0 || nodes.length < 2) return null
  const scroll = list.scroller(item)
  const boxes = nodes.map((node) => node.getBoundingClientRect())
  const bounds = list.bounds?.(item).getBoundingClientRect() ?? {
    left: boxes[0].left, right: boxes[0].right, top: boxes[0].top, bottom: boxes.at(-1)!.bottom,
  }
  const gap = boxes[1].top - boxes[0].bottom
  const box = boxes[from]
  return {
    nodes, from, boxes, pitch: box.height + gap,
    min: boxes[0].top - box.top,
    max: boxes.at(-1)!.bottom - box.bottom,
    scroll, scrollTop: scroll.scrollTop, bounds, viewport: scroll.getBoundingClientRect(),
  }
}

type Layout = NonNullable<ReturnType<typeof measure>>

// Compare against the original slots. Animated neighbours must never become moving hit targets.
export function reorderSlot(boxes: readonly Pick<DOMRect, 'top' | 'bottom'>[], from: number, delta: number) {
  let slot = from
  for (const [index, box] of boxes.entries()) {
    const middle = (box.top + box.bottom) / 2
    if (index < from && boxes[from].top + delta < middle) return index
    if (index > from && boxes[from].bottom + delta > middle) slot = index
  }
  return slot
}

function scrollAtEdge({ scroll, viewport }: Layout, y: number, elapsed: number) {
  const edge = 40 - Math.min(y - viewport.top, viewport.bottom - y)
  if (edge <= 0 || scroll.scrollHeight <= scroll.clientHeight) return false
  const before = scroll.scrollTop
  const direction = y < viewport.top + 40 ? -1 : 1
  scroll.scrollTop += direction * elapsed * 0.68 * (edge / 40) ** 2
  return scroll.scrollTop !== before
}

export function verticalReorder(root: HTMLElement, list: VerticalReorder) {
  const view = root.ownerDocument.defaultView!
  const reduced = view.matchMedia('(prefers-reduced-motion: reduce)')
  const settling = new Map<HTMLElement, Animation>()
  let cancelPress: (() => void) | undefined
  let suppressClick = false

  function stopMotion() {
    for (const [node, animation] of settling) {
      animation.cancel()
      delete node.dataset.reorderLanding
    }
    settling.clear()
  }

  async function settle(nodes: HTMLElement[], source: HTMLElement, target?: HTMLElement, focus?: HTMLElement) {
    const tops = nodes.map((node) => node.getBoundingClientRect().top)
    stopMotion()
    const lifted = source.hasAttribute('data-reorder-dragging')
    delete root.dataset.reorderSorting
    delete source.dataset.reorderDragging
    for (const node of nodes) {
      delete node.dataset.reorderSliding
      node.style.removeProperty('translate')
    }
    if (target && source !== target && source.isConnected && target.isConnected) {
      list.move(source, target, nodes.indexOf(target) < nodes.indexOf(source) ? 'before' : 'after')
    }
    await tick()
    if (!source.isConnected || controller.signal.aborted) return
    focus?.focus({ preventScroll: true })
    const duration = list.durationMs?.() ?? motion.duration
    if (!reduced.matches && duration > 0) {
      const offsets = nodes.map((node, i) => tops[i] - node.getBoundingClientRect().top)
      for (const [index, node] of nodes.entries()) {
        if (node === source && lifted) node.dataset.reorderLanding = ''
        else if (Math.abs(offsets[index]) < 0.5) continue
        const animation = node.animate({ translate: [`0 ${offsets[index]}px`, '0 0'] }, { ...motion, duration })
        settling.set(node, animation)
        animation.onfinish = () => {
          if (settling.get(node) !== animation) return
          delete node.dataset.reorderLanding
          settling.delete(node)
        }
      }
    }
    if (focus) source.scrollIntoView({ block: 'nearest' })
  }

  function down(press: PointerEvent) {
    if (!press.isPrimary || press.button !== 0 || cancelPress || !(press.target instanceof Element)) return
    suppressClick = false
    if (press.target.closest('input, textarea, [contenteditable], [role=switch], a, [aria-haspopup]')) return
    const source = list.source(press.target, press)
    if (source && root.contains(source)) track(press, source)
  }

  function track(press: PointerEvent, source: HTMLElement) {
    const listeners = new AbortController()
    const options = { signal: listeners.signal, capture: true }
    let layout: Layout | null = null
    let current = press
    let slot = -1
    let frame = 0
    let lastTime = 0

    function preview(time: number) {
      frame = 0
      if (!layout) return
      const { scroll, viewport, bounds, min, max, boxes, nodes, from, pitch } = layout
      const { clientX: x, clientY: y } = current
      const inside = x >= bounds.left && x <= bounds.right && y >= viewport.top && y <= viewport.bottom
      const elapsed = Math.min(32, time - lastTime)
      lastTime = time
      const localY = y + scroll.scrollTop - layout.scrollTop
      const withinList = scroll === source.parentElement || (localY >= bounds.top && localY <= bounds.bottom)
      if (inside && withinList && elapsed > 0 && scrollAtEdge(layout, y, elapsed)) frame = view.requestAnimationFrame(preview)
      const shift = scroll.scrollTop - layout.scrollTop
      const delta = Math.max(min, Math.min(max, y - press.clientY + shift))
      source.style.translate = `0 ${delta}px`
      const next = inside && withinList ? reorderSlot(boxes, from, delta) : from
      if (next === slot) return
      for (let index = Math.min(slot, next); index <= Math.max(slot, next); index++) {
        if (index === from) continue
        const offset = index >= next && index < from ? pitch : index <= next && index > from ? -pitch : 0
        nodes[index].style.translate = `0 ${offset}px`
      }
      slot = next
    }

    function horizontal() {
      return Math.abs(current.clientX - press.clientX) >= Math.abs(current.clientY - press.clientY)
    }

    function move(event: PointerEvent) {
      if (event.pointerId !== press.pointerId) return
      current = event
      if (!layout) {
        if (Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) < 5) return
        if (list.nativeDrag && horizontal()) return finish()
        stopMotion()
        layout = measure(source, list)
        if (!layout) return finish()
        layout.scroll.addEventListener('scroll', () => {
          if (layout && !frame) frame = view.requestAnimationFrame(preview)
        }, options)
        slot = layout.from
        suppressClick = true
        root.setPointerCapture(press.pointerId)
        root.dataset.reorderSorting = ''
        source.dataset.reorderDragging = ''
        for (const node of layout.nodes) if (node !== source) node.dataset.reorderSliding = ''
      }
      if (!frame) frame = view.requestAnimationFrame(preview)
    }

    function finish(event?: PointerEvent) {
      if (event && event.pointerId !== press.pointerId) return
      listeners.abort()
      cancelPress = undefined
      if (!layout) return
      view.cancelAnimationFrame(frame)
      const drop = event?.type === 'pointerup'
      if (drop) {
        current = event
        preview(lastTime)
      }
      if (root.hasPointerCapture(press.pointerId)) root.releasePointerCapture(press.pointerId)
      void settle(layout.nodes, source, drop ? layout.nodes[slot] : undefined)
      layout = null
    }

    cancelPress = () => finish()
    // A vertical drag sorts in place. Leave horizontal drags to the browser's DataTransfer.
    if (list.nativeDrag) {
      root.addEventListener('dragstart', (event) => {
        if (!layout && horizontal()) return finish()
        event.preventDefault()
        event.stopPropagation()
      }, options)
    }
    view.addEventListener('pointermove', move, options)
    view.addEventListener('pointerup', finish, options)
    view.addEventListener('pointercancel', finish, options)
    view.addEventListener('blur', cancelPress, { signal: listeners.signal })
    root.addEventListener('lostpointercapture', (event) => { if (event.target === root) finish(event) }, options)
    view.addEventListener('keydown', (event) => {
      if (!layout || event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      finish()
    }, options)
  }

  function keydown(event: KeyboardEvent) {
    if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key) || !(event.target instanceof HTMLElement)) return
    const item = list.keyboardSource?.(event.target)
    if (!item?.parentElement || event.target.closest('input, textarea, [contenteditable]')) return
    event.preventDefault()
    event.stopPropagation()
    const peers = list.siblings(item)
    const neighbor = peers[peers.indexOf(item) + (event.key === 'ArrowDown' ? 1 : -1)]
    if (neighbor && !cancelPress) void settle(peers, item, neighbor, event.target)
  }

  const controller = new AbortController()
  const options = { signal: controller.signal, capture: true }
  root.addEventListener('pointerdown', down, options)
  root.addEventListener('click', (event) => {
    if (!suppressClick || !event.detail) return
    suppressClick = false
    event.preventDefault()
    event.stopPropagation()
  }, options)
  if (list.keyboardSource) root.addEventListener('keydown', keydown, options)
  return {
    destroy() {
      controller.abort()
      cancelPress?.()
      stopMotion()
    },
  }
}
