// Adapted from T3 Code's Sidebar.motion.ts (MIT, Copyright (c) 2026 T3 Tools Inc.).




const MAX_FADED_ROWS_PER_UPDATE = 40
const rowTravel = (height: number) => Math.min(height, 40)

type RowPosition = { top: number; left: number; width: number; height: number }
type Band = { top: number; bottom: number }
type Origin = { top: number; left: number }

type RowPlace = { node: HTMLElement; position: RowPosition; windowTop: number; windowLeft: number; isSeen: boolean }

type Pass = {
  apply: (glides: CrossListGlides) => void
  departures: Map<string, RowPlace>
  arrivals: Map<string, RowPlace>
}

type CrossListGlides = { departed: Set<HTMLElement>; arrived: Map<HTMLElement, RowPlace> }

const NO_GLIDES: CrossListGlides = { departed: new Set(), arrived: new Map() }

const ROW_KEY_ATTRIBUTE = 'data-sidebar-row-key'
const MOTION_LAYER_SELECTOR = '[data-sidebar-motion-layer]'

function progress(animation: Animation): number {
  return animation.playState === 'finished'
    ? 1
    : (animation.effect?.getComputedTiming().progress ?? 0)
}

function inertCopy(node: HTMLElement): HTMLElement {
  const clone = node.cloneNode(true) as HTMLElement
  for (const element of [clone, ...clone.querySelectorAll('*')]) {
    for (const attribute of Array.from(element.attributes)) {
      if (
        (attribute.name === 'id' && element.namespaceURI !== 'http://www.w3.org/2000/svg') ||
        attribute.name === 'role' ||
        attribute.name === 'tabindex' ||
        attribute.name.startsWith('data-') ||
        attribute.name.startsWith('aria-')
      ) {
        element.removeAttribute(attribute.name)
      }
    }
  }
  clone.setAttribute('aria-hidden', 'true')
  clone.inert = true
  return clone
}

function placeCopy(clone: HTMLElement, top: number, left: number, position: RowPosition): void {
  Object.assign(clone.style, {
    position: 'absolute',
    top: `${top}px`,
    left: `${left}px`,
    width: `${position.width}px`,
    height: `${position.height}px`,
    margin: '0',
    boxSizing: 'border-box',
    contentVisibility: 'visible',
    overflow: 'clip',
    transform: 'none',
    transition: 'none',
    pointerEvents: 'none',
  })
}

const pendingLists = new WeakMap<Window, { lists: Set<FrameList>; frame: number }>()

interface FrameList {
  read(): Pass | null
  endFrame(): void
}

function runPasses(motions: Iterable<FrameList>): void {
  const passes = [...motions].map((motion) => motion.read()).filter((pass): pass is Pass => pass !== null)
  const glides = new Map<Pass, CrossListGlides>()
  const glidesOf = (pass: Pass) => {
    let found = glides.get(pass)
    if (!found) glides.set(pass, (found = { departed: new Set(), arrived: new Map() }))
    return found
  }
  for (const to of passes) {
    for (const [key, arrival] of to.arrivals) {
      const from = passes.find((pass) => pass.departures.has(key))
      const departure = from?.departures.get(key)
      if (!from || !departure || !(departure.isSeen || arrival.isSeen)) continue
      glidesOf(from).departed.add(departure.node)
      glidesOf(to).arrived.set(arrival.node, departure)
    }
  }
  for (const pass of passes) pass.apply(glides.get(pass) ?? NO_GLIDES)
}

export function createSidebarListMotion(
  parent: HTMLElement,
  durationMs: () => number,
  scroller: () => HTMLElement | undefined = () => undefined,
) {
  const motionTiming = (): KeyframeAnimationOptions => ({ duration: durationMs(), easing: 'ease-out' })
  let positions: Map<HTMLElement, RowPosition> | null = null
  let readOrigin: Origin = { top: 0, left: 0 }
  let readScrollTop = 0
  let disposed = false
  const view = parent.ownerDocument.defaultView
  const reducedMotion = view?.matchMedia('(prefers-reduced-motion: reduce)')
  let scrollElement: HTMLElement | undefined
  let scrollTop = 0
  let isFramePending = false
  const trackScroll = () => {
    if (!isFramePending) scrollTop = scrollElement?.scrollTop ?? 0
  }
  const bindScroller = (element: HTMLElement | undefined) => {
    if (scrollElement === element) return
    scrollElement?.removeEventListener('scroll', trackScroll)
    scrollElement = element
    scrollTop = element?.scrollTop ?? 0
    element?.addEventListener('scroll', trackScroll, { passive: true })
  }
  const isRow = (node: Element): node is HTMLElement =>
    !!view && node instanceof view.HTMLElement && !exiting.has(node)
  const resized = new Map<Element, number>()
  const rowSizes = view?.ResizeObserver && new view.ResizeObserver((entries) => {
    for (const { target, borderBoxSize } of entries) {
      const position = isRow(target) && positions?.get(target)
      if (!position || !borderBoxSize[0]) continue
      const height = Math.round(borderBoxSize[0].blockSize)
      if (height === position.height) resized.delete(target)
      else resized.set(target, height)
    }
  })
  const running = new Map<HTMLElement, { animation: Animation; offset: number }>()
  const entering = new Map<HTMLElement, { animation: Animation; travel: number }>()
  const exiting = new Map<HTMLElement, Animation>()

  const remainingOffset = (node: HTMLElement) => {
    const current = running.get(node)
    const run = current ? current.offset * (1 - progress(current.animation)) : 0
    const entry = entering.get(node)
    const enter = entry ? entry.travel * (1 - progress(entry.animation)) : 0
    return run + enter
  }
  const clearFades = () => {
    for (const entry of entering.values()) entry.animation.cancel()
    for (const animation of exiting.values()) animation.cancel()
    for (const node of exiting.keys()) node.remove()
    entering.clear()
    exiting.clear()
  }
  const track = (copy: HTMLElement, animation: Animation) => {
    exiting.set(copy, animation)
    animation.addEventListener(
      'finish',
      () => {
        copy.remove()
        exiting.delete(copy)
      },
      { once: true },
    )
  }
  const fadeOut = (node: HTMLElement, position: RowPosition, travel: number, shift: number) => {
    if (position.height === 0) return
    const copy = inertCopy(node)
    placeCopy(copy, position.top + remainingOffset(node) + shift, position.left, position)
    parent.append(copy)
    const entry = entering.get(node)
    const entryProgress = entry ? progress(entry.animation) : 1
    track(copy, copy.animate(
      [
        { opacity: entryProgress, transform: 'translateY(0px)' },
        { opacity: 0, transform: `translateY(${travel}px)` },
      ],
      motionTiming(),
    ))
  }

  const cancel = (node: HTMLElement) => {
    running.get(node)?.animation.cancel()
    running.delete(node)
  }
  const suspend = () => {
    for (const node of running.keys()) cancel(node)
    clearFades()
    rowSizes?.disconnect()
    resized.clear()
    positions = null
  }
  const move = (node: HTMLElement, offset: number) => {
    cancel(node)
    const entry = entering.get(node)
    if (entry) entry.travel = 0
    if (offset === 0 && !entry) return
    const animation = node.animate(
      [{ transform: `translateY(${offset}px)` }, { transform: 'translateY(0px)' }],
      motionTiming(),
    )
    running.set(node, { animation, offset })
    animation.addEventListener(
      'finish',
      () => {
        if (running.get(node)?.animation === animation) running.delete(node)
      },
      { once: true },
    )
  }
  const fadeIn = (node: HTMLElement, travel: number) => {
    const animation = node.animate(
      [
        { opacity: 0, transform: `translateY(${travel}px)` },
        { opacity: 1, transform: 'translateY(0px)' },
      ],
      motionTiming(),
    )
    entering.set(node, { animation, travel })
    animation.addEventListener(
      'finish',
      () => {
        if (entering.get(node)?.animation === animation) entering.delete(node)
      },
      { once: true },
    )
  }

  const glideIn = (node: HTMLElement, arrival: RowPlace, departure: RowPlace) => {
    const layer = parent.closest<HTMLElement>(MOTION_LAYER_SELECTOR)
    const distance = arrival.windowTop - departure.windowTop
    if (!layer) {
      fadeIn(node, -rowTravel(arrival.position.height))
      return
    }
    const layerBox = layer.getBoundingClientRect()
    const copy = inertCopy(departure.node)
    placeCopy(copy, departure.windowTop - layerBox.top, departure.windowLeft - layerBox.left, departure.position)
    copy.style.zIndex = '1'
    layer.append(copy)
    const keepsRowHeight = Math.abs(departure.position.height - arrival.position.height) < 1
    track(copy, copy.animate(
      [
        { opacity: 1, transform: 'translateY(0px)' },
        { opacity: keepsRowHeight ? 1 : 0, transform: `translateY(${distance}px)` },
      ],
      motionTiming(),
    ))
    const animation = node.animate(
      keepsRowHeight
        ? [{ opacity: 0 }, { opacity: 0, offset: 0.99 }, { opacity: 1 }]
        : [{ opacity: 0, transform: `translateY(${-distance}px)` }, { opacity: 1, transform: 'translateY(0px)' }],
      motionTiming(),
    )
    entering.set(node, { animation, travel: keepsRowHeight ? 0 : -distance })
    animation.addEventListener(
      'finish',
      () => {
        if (entering.get(node)?.animation === animation) entering.delete(node)
      },
      { once: true },
    )
  }

  const visibleBand = (element: HTMLElement | undefined, origin: Origin): Band => {
    if (!element) return { top: -Infinity, bottom: Infinity }
    const top = element.getBoundingClientRect().top - origin.top
    return { top, bottom: top + element.clientHeight }
  }
  const isSeen = (band: Band, from: number, to: number, height: number) =>
    height > 0 && Math.min(from, to) < band.bottom && Math.max(from, to) + height > band.top

  const readPositions = () =>
    new Map(
      Array.from(parent.children)
        .filter(isRow)
        .map((node) => [
          node,
          {
            top: node.offsetTop,
            left: node.offsetLeft,
            width: node.offsetWidth,
            height: node.offsetHeight,
          },
        ]),
    )

  const previousPositions = (next: Map<HTMLElement, RowPosition>) => {
    const previous = positions
    if (resized.size && previous) {
      let offset = 0
      for (const [node, position] of previous) {
        position.top += offset
        const height = resized.get(node)
        if (height === undefined) continue
        offset += height - position.height
        position.height = height
      }
      resized.clear()
    }
    if (rowSizes) {
      if (previous) {
        for (const node of previous.keys()) if (!next.has(node)) rowSizes.unobserve(node)
      }
      for (const node of next.keys()) {
        if (!previous?.has(node) && node.hasAttribute(ROW_KEY_ATTRIBUTE)) rowSizes.observe(node, { box: 'border-box' })
      }
    }
    return previous
  }

  const readScroll = (element: HTMLElement | undefined) => {
    if (!element) return { shift: 0, scrolledSinceRead: 0 }
    const max = Math.max(0, element.scrollHeight - element.clientHeight)
    const currentScrollTop = element.scrollTop
    const shift = scrollTop > max && currentScrollTop >= max - 1 ? currentScrollTop - scrollTop : 0
    const scrolledSinceRead = scrollTop - readScrollTop
    scrollTop = currentScrollTop
    return { shift, scrolledSinceRead }
  }

  const countFades = (previous: Map<HTMLElement, RowPosition>, next: Map<HTMLElement, RowPosition>, band: Band, shift: number) => {
    let count = 0
    for (const [node, { top, height }] of previous) {
      const drawnTop = top + remainingOffset(node) + shift
      if (!next.has(node) && isSeen(band, drawnTop, drawnTop, height)) count++
    }
    for (const [node, { top, height }] of next) {
      if (!previous.has(node) && isSeen(band, top, top, height)) count++
    }
    return count
  }

  const rowPlaces = (
    previous: Map<HTMLElement, RowPosition>,
    next: Map<HTMLElement, RowPosition>,
    from: Origin,
    to: Origin,
    band: Band,
    shift: number,
  ) => {
    const departures = new Map<string, RowPlace>()
    const arrivals = new Map<string, RowPlace>()
    for (const [node, position] of previous) {
      const key = next.has(node) ? null : node.getAttribute(ROW_KEY_ATTRIBUTE)
      if (!key) continue
      const drawnTop = position.top + remainingOffset(node)
      departures.set(key, {
        node,
        position,
        windowTop: from.top + drawnTop,
        windowLeft: from.left + position.left,
        isSeen: isSeen(band, drawnTop + shift, drawnTop + shift, position.height),
      })
    }
    for (const [node, position] of next) {
      const key = previous.has(node) ? null : node.getAttribute(ROW_KEY_ATTRIBUTE)
      if (!key) continue
      arrivals.set(key, {
        node,
        position,
        windowTop: to.top + position.top,
        windowLeft: to.left + position.left,
        isSeen: isSeen(band, position.top, position.top, position.height),
      })
    }
    return { departures, arrivals }
  }

  const slideDeltas = (previous: Map<HTMLElement, RowPosition>, next: Map<HTMLElement, RowPosition>, shift: number) => {
    const movedDelta = new Map<HTMLElement, number>()
    for (const [node, position] of next) {
      const previousTop = previous.get(node)?.top
      if (previousTop === undefined || previousTop + shift === position.top) continue
      movedDelta.set(node, previousTop + remainingOffset(node) - position.top + shift)
    }
    const ridingDelta = (order: readonly HTMLElement[], index: number, retained: (node: HTMLElement) => boolean) => {
      for (let cursor = index - 1; cursor >= 0; cursor--) {
        const node = order[cursor]!
        const delta = movedDelta.get(node)
        if (delta !== undefined) return delta
        if (retained(node)) return remainingOffset(node)
      }
      return undefined
    }
    return { movedDelta, ridingDelta }
  }

  const dropLeftRows = (next: Map<HTMLElement, RowPosition>) => {
    for (const [node, entry] of entering) {
      if (!next.has(node)) {
        entry.animation.cancel()
        entering.delete(node)
      }
    }
    for (const node of running.keys()) {
      if (!next.has(node)) cancel(node)
    }
  }

  const read = (animate: boolean): Pass | null => {
    if (disposed) return null
    const element = scroller()
    bindScroller(element)
    if (parent.getClientRects().length === 0) {
      suspend()
      return null
    }
    const next = readPositions()
    const box = parent.getBoundingClientRect()
    const origin = { top: box.top, left: box.left }
    const { shift, scrolledSinceRead } = readScroll(element)
    const previous = previousPositions(next)
    const previousOrigin = { top: readOrigin.top - scrolledSinceRead, left: readOrigin.left }
    const band = visibleBand(element, origin)
    const shouldAnimate =
      animate &&
      !parent.querySelector(':scope > [data-reorder-landing]') &&
      previous !== null &&
      !reducedMotion?.matches &&
      durationMs() > 0 &&
      countFades(previous, next, band, shift) <= MAX_FADED_ROWS_PER_UPDATE
    const { departures, arrivals } = shouldAnimate
      ? rowPlaces(previous!, next, previousOrigin, origin, band, shift)
      : { departures: new Map<string, RowPlace>(), arrivals: new Map<string, RowPlace>() }
    positions = next
    readOrigin = origin
    readScrollTop = scrollTop

    const apply = (glides: CrossListGlides) => {
      if (!shouldAnimate || !previous) {
        clearFades()
        for (const node of running.keys()) cancel(node)
        return
      }
      const { movedDelta, ridingDelta } = slideDeltas(previous, next, shift)
      const oldOrder = [...previous.keys()]
      for (const [index, node] of oldOrder.entries()) {
        if (next.has(node) || glides.departed.has(node)) continue
        const position = previous.get(node)!
        const drawnTop = position.top + remainingOffset(node) + shift
        if (!isSeen(band, drawnTop, drawnTop, position.height)) continue
        const delta = ridingDelta(oldOrder, index, (candidate) => next.has(candidate))
        fadeOut(node, position, delta === undefined ? rowTravel(position.height) : -delta, shift)
      }
      dropLeftRows(next)
      const nextOrder = [...next.keys()]
      for (const [index, node] of nextOrder.entries()) {
        const position = next.get(node)!
        const departure = glides.arrived.get(node)
        const arrival = arrivals.get(node.getAttribute(ROW_KEY_ATTRIBUTE) ?? '')
        if (departure && arrival) glideIn(node, arrival, departure)
        else if (!previous.has(node)) {
          if (!isSeen(band, position.top, position.top, position.height)) continue
          const delta = ridingDelta(nextOrder, index, (candidate) => previous.has(candidate))
          fadeIn(node, delta === undefined ? -rowTravel(position.height) : delta)
        } else {
          const delta = movedDelta.get(node)
          if (delta === undefined) continue
          if (isSeen(band, position.top + delta, position.top, position.height)) move(node, delta)
          else cancel(node)
        }
      }
    }
    return { apply, departures, arrivals }
  }

  const motion: FrameList & { update(animate: boolean): void; scheduleUpdate(): void; dispose(): void } = {
    read: () => read(true),
    update(animate: boolean) {
      if (!animate) {
        read(false)?.apply(NO_GLIDES)
        return
      }
      runPasses([motion])
    },
    scheduleUpdate() {
      if (!view || disposed || isFramePending) return
      isFramePending = true
      let pending = pendingLists.get(view)
      if (!pending) pendingLists.set(view, (pending = { lists: new Set(), frame: 0 }))
      pending.lists.add(motion)
      if (pending.frame) return
      const shared = pending
      shared.frame = view.requestAnimationFrame(() => {
        shared.frame = 0
        const lists = [...shared.lists]
        shared.lists.clear()
        for (const list of lists) list.endFrame()
        runPasses(lists)
      })
    },
    endFrame() {
      isFramePending = false
    },
    dispose() {
      if (view) pendingLists.get(view)?.lists.delete(motion)
      isFramePending = false
      bindScroller(undefined)
      suspend()
      disposed = true
    },
  }
  return motion
}

export function sidebarListMotion(
  orderKey: () => string,
  durationMs: () => number,
  scroller: () => HTMLElement | undefined,
) {
  return (list: HTMLElement) => {
    const motion = createSidebarListMotion(list, durationMs, scroller)
    const key = $derived(orderKey())
    $effect(() => {
      void key
      motion.scheduleUpdate()
    })
    return () => motion.dispose()
  }
}
