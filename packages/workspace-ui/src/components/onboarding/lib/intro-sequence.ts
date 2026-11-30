import { BOOT_SPLASH_MARK_SIZE } from '../../../lib/boot-splash'

/**
 * The Draw intro (docs/plans/one-page-onboarding.md decision 8). It starts as the
 * loading screen: the same mark, at the splash's size and place, in its cycle
 * (`keepLoadingMarkInPhase`), so the loading screen flows into it with no cut. Then:
 * 1. finish: each arc draws on to whole from where its cycle is (0.45 s);
 * 2. lockup: the mark settles beside "Solus", which slides in; the line follows (0.75 s);
 * 3. hold (0.6 s);
 * 4. leave: the mark rises into the page and the cover fades out (0.5 s).
 * Transform, opacity, and stroke-dashoffset only, and nothing repeats.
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
 * Where an arc finishes its drawing from. An arc with some stroke on screen goes on
 * from its own offset (one that erases draws back to whole); an arc that is not
 * on screen yet, or erased, draws on from its start.
 */
export function arcFinishFrom(offset: number, opacity: number): { strokeDashoffset: string; opacity: string } | null {
  if (opacity < 0.5) return { strokeDashoffset: '1', opacity: '1' }
  if (Math.abs(offset) < 0.01) return null
  return { strokeDashoffset: String(offset), opacity: '1' }
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
  })
}

/**
 * Plays the intro on its parts. True when it ran to its end; false when `signal`
 * stopped it (a key or a click skips it, and the page unmounts it).
 */
export async function playIntro(parts: IntroParts, signal: AbortSignal): Promise<boolean> {
  const { cover, mark, word, line } = parts
  const running: Animation[] = []
  signal.addEventListener('abort', () => running.forEach((animation) => animation.cancel()), { once: true })
  const run = async (animations: Animation[]): Promise<boolean> => {
    running.push(...animations)
    await Promise.all(animations.map((animation) => animation.finished)).catch(() => {})
    return !signal.aborted
  }

  // Before the first frame: the mark where the loading screen showed it.
  const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
  const placement = loadingPlacement(mark.getBoundingClientRect(), cover.getBoundingClientRect(), Number.parseFloat(BOOT_SPLASH_MARK_SIZE) * rem)
  mark.style.transform = placement

  // 1. Finish the drawing, each arc from where its cycle is, and stop the cycle.
  const finishing: Animation[] = []
  for (const path of mark.querySelectorAll<SVGPathElement>('path')) {
    const style = getComputedStyle(path)
    const from = arcFinishFrom(Number.parseFloat(style.strokeDashoffset), Number.parseFloat(style.opacity))
    path.style.animation = 'none'
    if (from) finishing.push(path.animate([from, { strokeDashoffset: '0', opacity: '1' }], { duration: 450, easing: 'ease-out', fill: 'forwards' }))
  }
  if (!(await run(finishing))) return false

  // 2. The lockup.
  const words = { opacity: 0, transform: 'translate3d(-0.5rem, 0, 0)' }
  if (!(await run([
    mark.animate([{ transform: placement }, { transform: 'none' }], { duration: 600, easing: SETTLE, fill: 'forwards' }),
    word.animate([words, { opacity: 1, transform: 'none' }], { duration: 500, delay: 100, easing: SETTLE, fill: 'both' }),
    line.animate([words, { opacity: 1, transform: 'none' }], { duration: 500, delay: 250, easing: SETTLE, fill: 'both' }),
  ]))) return false

  // 3. Hold.
  await wait(600, signal)
  if (signal.aborted) return false

  // 4. Into the page.
  return run([
    mark.animate([{ transform: 'none', opacity: 1 }, { transform: 'translate3d(0, -12rem, 0) scale(0.64)', opacity: 0 }], { duration: 500, easing: LEAVE, fill: 'forwards' }),
    cover.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 500, easing: 'ease-in', fill: 'forwards' }),
  ])
}
