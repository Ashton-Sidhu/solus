import { BOOT_SPLASH_MARK_SIZE, LOADING_ARC_CLASS, LOADING_ARCS } from '../../../lib/boot-splash'

/**
 * The Draw intro (docs/plans/one-page-onboarding.md decision 8). It starts as the
 * loading screen: the same mark, at the splash's size and place, in its cycle
 * (`keepLoadingMarkInPhase`), so the loading screen flows into it with no cut. Then:
 * 1. finish: each arc draws on to whole from where its cycle is (0.45 s);
 * 2. lockup: the mark settles beside "Solus", which slides in; the line follows (0.75 s);
 * 3. hold (0.6 s);
 * 4. leave: the mark rises into the page and the cover fades out (0.5 s).
 * Transform and opacity only, all made at the start with their delays, so the
 * compositor runs it while the page mounts behind it. Nothing repeats.
 */
export interface IntroParts {
  /** The cover over the onboarding page. */
  cover: HTMLElement
  /** The mark's box in the lockup, with the loading mark's SVG inside. */
  mark: HTMLElement
  word: HTMLElement
  line: HTMLElement
}

const SETTLE = 'cubic-bezier(0.16, 1, 0.3, 1)'
const LEAVE = 'cubic-bezier(0.7, 0, 0.84, 0)'

/**
 * The transform that shows the lockup's mark where the loading screen shows it:
 * at the cover's centre, `loadingSize` pixels wide.
 */
export function loadingPlacement(mark: DOMRectReadOnly, cover: DOMRectReadOnly, loadingSize: number): string {
  const dx = cover.left + cover.width / 2 - (mark.left + mark.width / 2)
  const dy = cover.top + cover.height / 2 - (mark.top + mark.height / 2)
  return `translate3d(${dx}px, ${dy}px, 0) scale(${loadingSize / mark.width})`
}

/**
 * Where an arc finishes its drawing from. An arc turns under its clip
 * (`LOADING_MARK`): `rotate(-sweep)` is empty, 0 is whole, and a positive turn
 * erases. An arc with some stroke on screen goes on from its own turn (one that
 * erases draws back to whole); an arc that is not on screen yet, or erased, draws
 * on from its start.
 */
export function arcFinishFrom(turnDeg: number, sweepDeg: number, opacity: number): { transform: string; opacity: string } | null {
  if (opacity < 0.5) return { transform: `rotate(${-sweepDeg}deg)`, opacity: '1' }
  if (Math.abs(turnDeg) < 0.01) return null
  return { transform: `rotate(${turnDeg}deg)`, opacity: '1' }
}

/** The turn of a computed `transform` (`none` or a matrix), in degrees. */
export function turnOf(transform: string): number {
  const matrix = /^matrix\(([^,]+),\s*([^,]+)/.exec(transform)
  if (!matrix) return 0
  return (Math.atan2(Number.parseFloat(matrix[2]!), Number.parseFloat(matrix[1]!)) * 180) / Math.PI
}

// The phases, in ms from the start. Every animation is made at the start, each
// with its delay, so the compositor runs the whole intro: the page behind mounts
// on the main thread at the same time, and a phase that waited for the one before
// would start late after each long task.
const FINISH = 450
const LOCKUP_AT = FINISH
const LEAVE_AT = LOCKUP_AT + 750 + 600

/**
 * Plays the intro on its parts. True when it ran to its end; false when `signal`
 * stopped it (a key or a click skips it, and the page unmounts it).
 */
export async function playIntro(parts: IntroParts, signal: AbortSignal): Promise<boolean> {
  const { cover, mark, word, line } = parts

  // The mark where the loading screen showed it.
  const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
  const placement = loadingPlacement(mark.getBoundingClientRect(), cover.getBoundingClientRect(), Number.parseFloat(BOOT_SPLASH_MARK_SIZE) * rem)

  // Where each arc is in its cycle. Read all before any cycle stops, so one style
  // pass serves them.
  const arcs = [...mark.querySelectorAll<HTMLElement>(`.${LOADING_ARC_CLASS}`)]
  const finishFrom = arcs.map((arc, index) => {
    const style = getComputedStyle(arc)
    return arcFinishFrom(turnOf(style.transform), LOADING_ARCS[index]?.sweepDeg ?? 0, Number.parseFloat(style.opacity))
  })

  const words = { opacity: 0, transform: 'translate3d(-0.5rem, 0, 0)' }
  const animations: Animation[] = []
  // 1. Finish the drawing, each arc from where its cycle is, and stop the cycle.
  arcs.forEach((arc, index) => {
    arc.style.animation = 'none'
    const from = finishFrom[index]
    if (from) animations.push(arc.animate([from, { transform: 'rotate(0deg)', opacity: '1' }], { duration: FINISH, easing: 'ease-out', fill: 'forwards' }))
  })
  animations.push(
    // 2. The lockup.
    mark.animate([{ transform: placement }, { transform: 'none' }], { duration: 600, delay: LOCKUP_AT, easing: SETTLE, fill: 'both' }),
    word.animate([words, { opacity: 1, transform: 'none' }], { duration: 500, delay: LOCKUP_AT + 100, easing: SETTLE, fill: 'both' }),
    line.animate([words, { opacity: 1, transform: 'none' }], { duration: 500, delay: LOCKUP_AT + 250, easing: SETTLE, fill: 'both' }),
    // 3. Hold, then 4. into the page. Forwards only: before it starts, the lockup holds the mark.
    mark.animate([{ transform: 'none', opacity: 1 }, { transform: 'translate3d(0, -12rem, 0) scale(0.64)', opacity: 0 }], { duration: 500, delay: LEAVE_AT, easing: LEAVE, fill: 'forwards' }),
    cover.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 500, delay: LEAVE_AT, easing: 'ease-in', fill: 'forwards' }),
  )

  signal.addEventListener('abort', () => animations.forEach((animation) => animation.cancel()), { once: true })
  await Promise.all(animations.map((animation) => animation.finished)).catch(() => {})
  return !signal.aborted
}
