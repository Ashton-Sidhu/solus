
import { measureOpenStep } from '../../../lib/mount-timing'

export const COMPOSER_FOLD_DURATION_MS = 280
export const COMPOSER_FOLD_EASING = 'cubic-bezier(0.32, 0.72, 0, 1)'
const TOOLBAR_ARRIVAL_DRIFT_PX = 4
const CLEANUP_BUFFER_MS = 50

export const COMPOSER_SURFACE_ATTRIBUTE = 'data-composer-surface'
export const COMPOSER_PROMPT_ATTRIBUTE = 'data-composer-prompt'
export const COMPOSER_TOOLBAR_ATTRIBUTE = 'data-composer-toolbar'
export const COMPOSER_ACTIONS_ATTRIBUTE = 'data-composer-actions'
export const COMPOSER_COLLAPSED_ATTRIBUTE = 'data-composer-collapsed'

export function composerSurfaceOf(node: Element): HTMLElement | null {
  return node.closest<HTMLElement>(`[${COMPOSER_SURFACE_ATTRIBUTE}]`)
}

export interface FoldGeometry {
  height: number
  width?: number
  promptTop: number | null
  actionsTop?: number | null
  toolbar?: { top: number; height: number; opacity: number } | null
}

export function measureFold(surface: HTMLElement): FoldGeometry {
  const start = performance.now()
  const geometry = readFold(surface)
  measureOpenStep('composerFoldMeasure', start)
  return geometry
}

function readFold(surface: HTMLElement): FoldGeometry {
  const well = surface.querySelector<HTMLElement>(`[${COMPOSER_PROMPT_ATTRIBUTE}]`)
  const line = well?.querySelector<HTMLElement>('.cm-content') ?? well
  const actions = surface.querySelector<HTMLElement>(`[${COMPOSER_ACTIONS_ATTRIBUTE}]`)
  const toolbar = surface.querySelector<HTMLElement>(`[${COMPOSER_TOOLBAR_ATTRIBUTE}]`)
  const toolbarRect = toolbar?.getBoundingClientRect()
  const rect = surface.getBoundingClientRect()
  return {
    height: rect.height,
    width: rect.width,
    promptTop: line ? line.getBoundingClientRect().top : null,
    actionsTop: actions?.getBoundingClientRect().top ?? null,
    toolbar: toolbar && toolbarRect && toolbarRect.height > 0
      ? { top: toolbarRect.top, height: toolbarRect.height, opacity: Number(getComputedStyle(toolbar).opacity) }
      : null,
  }
}

export interface FoldTweenBounds {
  from: number
  to: number
}

export function foldTweenBounds(args: {
  previousHeight: number | null
  nextHeight: number
  previousWidth?: number
  nextWidth?: number
  reducedMotion: boolean
}): FoldTweenBounds | null {
  if (args.reducedMotion || args.previousHeight === null) return null
  if (
    args.previousWidth !== undefined &&
    args.nextWidth !== undefined &&
    Math.abs(args.previousWidth - args.nextWidth) >= 0.5
  ) return null
  if (Math.abs(args.previousHeight - args.nextHeight) < 0.5) return null
  return { from: args.previousHeight, to: args.nextHeight }
}

export function promptSlideOffset(previousTop: number | null, nextTop: number | null): number | null {
  if (previousTop === null || nextTop === null) return null
  const offset = previousTop - nextTop
  return Math.abs(offset) < 0.5 ? null : offset
}

export function toolbarArrival(
  collapsed: boolean,
  duration: number,
): { duration: number; delay: number } | null {
  if (collapsed) return null
  return { duration: duration / 2, delay: duration / 2 }
}

export interface ComposerFoldTween {
  cancel(): void
}

function slideElement(
  element: HTMLElement | null,
  previousTop: number | null,
  nextTop: number | null,
  options: KeyframeAnimationOptions,
  animations: Animation[],
): void {
  const offset = promptSlideOffset(previousTop, nextTop)
  if (!element || offset === null) return
  animations.push(element.animate([{ transform: `translateY(${offset}px)` }, { transform: 'none' }], options))
}

export function tweenComposerFold(
  surface: HTMLElement,
  previous: FoldGeometry | null,
  collapsed: boolean,
): ComposerFoldTween | null {
  const host = surface.parentElement
  if (!host) return null
  const next = measureFold(surface)
  const bounds = foldTweenBounds({
    previousHeight: previous?.height ?? null,
    nextHeight: next.height,
    previousWidth: previous?.width,
    nextWidth: next.width,
    reducedMotion: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
  })
  if (!bounds) return null

  const duration = COMPOSER_FOLD_DURATION_MS
  const easing = COMPOSER_FOLD_EASING
  const hostHeight = host.getBoundingClientRect().height
  const hostWasStatic = getComputedStyle(host).position === 'static'

  host.style.height = `${hostHeight}px`
  if (hostWasStatic) host.style.position = 'relative'
  surface.style.position = 'absolute'
  surface.style.left = '0'
  surface.style.right = '0'
  surface.style.bottom = '0'
  surface.style.overflow = 'clip'

  const animations: Animation[] = [
    surface.animate([{ height: `${bounds.from}px` }, { height: `${bounds.to}px` }], {
      duration,
      easing,
    }),
  ]

  const animated = measureFold(surface)
  const motion = { duration, easing }
  slideElement(
    surface.querySelector<HTMLElement>(`[${COMPOSER_PROMPT_ATTRIBUTE}]`),
    previous?.promptTop ?? null,
    animated.promptTop,
    motion,
    animations,
  )
  slideElement(
    surface.querySelector<HTMLElement>(`[${COMPOSER_ACTIONS_ATTRIBUTE}]`),
    previous?.actionsTop ?? null,
    animated.actionsTop ?? null,
    motion,
    animations,
  )

  const toolbar = surface.querySelector<HTMLElement>(`[${COMPOSER_TOOLBAR_ATTRIBUTE}]`)
  const arrival = toolbarArrival(collapsed, duration)
  if (toolbar && arrival) {
    animations.push(
      toolbar.animate(
        [
          { opacity: 0, transform: `translateY(${TOOLBAR_ARRIVAL_DRIFT_PX}px)` },
          { opacity: 1, transform: 'none' },
        ],
        { ...arrival, fill: 'backwards', easing },
      ),
    )
  }

  const restoreToolbar = collapsed
    ? animateCollapseContents(surface, previous, animations)
    : null

  let settled = false
  const settle = () => {
    if (settled) return
    settled = true
    clearTimeout(fallback)
    for (const animation of animations) animation.cancel()
    restoreToolbar?.()
    host.style.removeProperty('height')
    if (hostWasStatic) host.style.removeProperty('position')
    surface.style.removeProperty('position')
    surface.style.removeProperty('left')
    surface.style.removeProperty('right')
    surface.style.removeProperty('bottom')
    surface.style.removeProperty('overflow')
  }
  const fallback = setTimeout(settle, duration + CLEANUP_BUFFER_MS)
  animations[0]!.finished.then(settle, () => undefined)
  return { cancel: settle }
}

function animateCollapseContents(
  surface: HTMLElement,
  previous: FoldGeometry | null,
  animations: Animation[],
): (() => void) | null {
  const duration = COMPOSER_FOLD_DURATION_MS
  const easing = COMPOSER_FOLD_EASING

  const toolbar = surface.querySelector<HTMLElement>(`[${COMPOSER_TOOLBAR_ATTRIBUTE}]`)
  const toolbarStyle = toolbar?.getAttribute('style') ?? null
  const geometry = previous?.toolbar
  if (!toolbar || !geometry) return null
  Object.assign(toolbar.style, {
    position: 'absolute', left: '0', right: '0', bottom: '0',
    height: `${geometry.height}px`, visibility: 'visible',
    gridTemplateRows: '1fr',
  })
  const offset = geometry.top - toolbar.getBoundingClientRect().top
  animations.push(toolbar.animate(
    [{ transform: `translateY(${offset}px)` }, { transform: 'none' }],
    { duration, easing },
  ))
  animations.push(toolbar.animate(
    [{ opacity: geometry.opacity }, { opacity: 0 }],
    { duration: duration / 2, easing, fill: 'forwards' },
  ))

  return () => {
    if (toolbarStyle === null) toolbar.removeAttribute('style')
    else toolbar.setAttribute('style', toolbarStyle)
  }
}
