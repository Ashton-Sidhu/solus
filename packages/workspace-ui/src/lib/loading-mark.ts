import { LOADING_DRAW_ANIMATION } from './boot-splash'

/**
 * The loading mark draws on repeat (`LOADING_MARK` in `boot-splash.ts`). The splash
 * shows the first one; a cover in the app, and then the onboarding intro, take its
 * place. Each new copy would start its own cycle, and the drawing would jump back
 * at each handover. So every copy starts its cycle at one document time: the time
 * the first copy the page showed started its own.
 */
let cycleStart: number | null = null

function drawAnimations(root: Element): Animation[] {
  return root
    .getAnimations({ subtree: true })
    .filter((animation) => animation instanceof CSSAnimation && animation.animationName.startsWith(LOADING_DRAW_ANIMATION))
}

function startTimeOf(animations: Animation[]): number | null {
  const started = animations.find((animation) => animation.startTime !== null)
  return started ? Number(started.startTime) : null
}

/**
 * Puts the loading marks under `root` in the page's one cycle. Call it on the splash
 * before it goes, and on each mark that takes its place (`{@attach keepLoadingMarkInPhase}`).
 * With reduced motion the mark does not move, and there is nothing to align.
 */
export function keepLoadingMarkInPhase(root: Element): void {
  const animations = drawAnimations(root)
  if (animations.length === 0) return
  cycleStart ??= startTimeOf(animations) ?? Number(document.timeline.currentTime ?? 0)
  for (const animation of animations) animation.startTime = cycleStart
}
