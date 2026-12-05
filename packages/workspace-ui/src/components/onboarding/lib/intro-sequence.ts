import { BOOT_SPLASH_MARK_SIZE, LOADING_ARC_CLASS, LOADING_ARCS } from '../../../lib/boot-splash'

export interface IntroParts {
  cover: HTMLElement
  mark: HTMLElement
  word: HTMLElement
  line: HTMLElement
}

const SETTLE = 'cubic-bezier(0.16, 1, 0.3, 1)'
const LEAVE = 'cubic-bezier(0.7, 0, 0.84, 0)'

export function loadingPlacement(mark: DOMRectReadOnly, cover: DOMRectReadOnly, loadingSize: number): string {
  const dx = cover.left + cover.width / 2 - (mark.left + mark.width / 2)
  const dy = cover.top + cover.height / 2 - (mark.top + mark.height / 2)
  return `translate3d(${dx}px, ${dy}px, 0) scale(${loadingSize / mark.width})`
}

export function arcFinishFrom(turnDeg: number, sweepDeg: number, opacity: number): { transform: string; opacity: string } | null {
  if (opacity < 0.5) return { transform: `rotate(${-sweepDeg}deg)`, opacity: '1' }
  if (Math.abs(turnDeg) < 0.01) return null
  return { transform: `rotate(${turnDeg}deg)`, opacity: '1' }
}

export function turnOf(transform: string): number {
  const matrix = /^matrix\(([^,]+),\s*([^,]+)/.exec(transform)
  if (!matrix) return 0
  return (Math.atan2(Number.parseFloat(matrix[2]!), Number.parseFloat(matrix[1]!)) * 180) / Math.PI
}



const FINISH = 450
const LOCKUP_AT = FINISH
const LEAVE_AT = LOCKUP_AT + 750 + 600

export async function playIntro(parts: IntroParts, signal: AbortSignal): Promise<boolean> {
  const { cover, mark, word, line } = parts

  const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
  const placement = loadingPlacement(mark.getBoundingClientRect(), cover.getBoundingClientRect(), Number.parseFloat(BOOT_SPLASH_MARK_SIZE) * rem)

  const arcs = [...mark.querySelectorAll<HTMLElement>(`.${LOADING_ARC_CLASS}`)]
  const finishFrom = arcs.map((arc, index) => {
    const style = getComputedStyle(arc)
    return arcFinishFrom(turnOf(style.transform), LOADING_ARCS[index]?.sweepDeg ?? 0, Number.parseFloat(style.opacity))
  })

  const words = { opacity: 0, transform: 'translate3d(-0.5rem, 0, 0)' }
  const animations: Animation[] = []
  arcs.forEach((arc, index) => {
    arc.style.animation = 'none'
    const from = finishFrom[index]
    if (from) animations.push(arc.animate([from, { transform: 'rotate(0deg)', opacity: '1' }], { duration: FINISH, easing: 'ease-out', fill: 'forwards' }))
  })
  animations.push(
    mark.animate([{ transform: placement }, { transform: 'none' }], { duration: 600, delay: LOCKUP_AT, easing: SETTLE, fill: 'both' }),
    word.animate([words, { opacity: 1, transform: 'none' }], { duration: 500, delay: LOCKUP_AT + 100, easing: SETTLE, fill: 'both' }),
    line.animate([words, { opacity: 1, transform: 'none' }], { duration: 500, delay: LOCKUP_AT + 250, easing: SETTLE, fill: 'both' }),
    mark.animate([{ transform: 'none', opacity: 1 }, { transform: 'translate3d(0, -12rem, 0) scale(0.64)', opacity: 0 }], { duration: 500, delay: LEAVE_AT, easing: LEAVE, fill: 'forwards' }),
    cover.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 500, delay: LEAVE_AT, easing: 'ease-in', fill: 'forwards' }),
  )

  signal.addEventListener('abort', () => animations.forEach((animation) => animation.cancel()), { once: true })
  await Promise.all(animations.map((animation) => animation.finished)).catch(() => {})
  return !signal.aborted
}
