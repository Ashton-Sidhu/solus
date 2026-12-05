import { LOADING_DRAW_ANIMATION } from './boot-splash'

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

export function keepLoadingMarkInPhase(root: Element): void {
  const animations = drawAnimations(root)
  if (animations.length === 0) return
  cycleStart ??= startTimeOf(animations) ?? Number(document.timeline.currentTime ?? 0)
  for (const animation of animations) animation.startTime = cycleStart
}
