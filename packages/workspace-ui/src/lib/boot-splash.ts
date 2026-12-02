/**
 * The Solus loading screen (the boot splash): the Solus mark, centred on the edge
 * background. `scripts/vite-boot-splash.ts` writes it into the HTML of the
 * desktop renderer and of the web client, so it paints before any code or
 * stylesheet loads. Each client removes it when its first surface mounts.
 *
 * The styles are literals, because the app's stylesheet has not loaded: the
 * backgrounds are `--solus-edge-bg` in dark and light mode. The theme script in
 * each index.html sets `html.light` before the first paint.
 *
 * The mark draws on repeat while the page loads: its three arcs draw on clockwise,
 * one after the other, as in the Draw intro (docs/plans/one-page-onboarding.md
 * decision 8), hold, and erase in the same order. It stops when the page mounts.
 * With reduced motion it shows the whole mark and does not move.
 */

export const BOOT_SPLASH_ID = 'solus-boot-shell'

/**
 * The size of the mark. The desktop boot scene (`apps/desktop/src/renderer/boot-scene.ts`)
 * draws the same mark at this size and centre on a boot failure, so the splash
 * gets detail and does not paint again.
 */
export const BOOT_SPLASH_MARK_SIZE = '5.25rem'

export const BOOT_SPLASH_MARK = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" aria-hidden="true">'
  + '<circle cx="512" cy="512" r="180" fill="#B45A3C" />'
  + '<g fill="none" stroke="#D97757" stroke-width="60" stroke-linecap="round">'
  + '<path pathLength="1" d="M512,212 A300,300 0 0 1 812,512" />'
  + '<path pathLength="1" d="M764,716 A300,300 0 0 1 416,800" />'
  + '<path pathLength="1" d="M260,716 A300,300 0 0 1 212,416" />'
  + '</g></svg>'

/**
 * A loading mark: the mark drawing on repeat. The splash shows one, and so do the
 * covers and the intro that take its place (`lib/loading-mark.ts` keeps every copy
 * in one phase, so one hands over to the next with no jump). The plain
 * `BOOT_SPLASH_MARK`, which the desktop boot scene draws, does not move.
 */
export const LOADING_MARK_CLASS = 'solus-loading-mark'
/** The arc layer that turns. Its animation names start with `LOADING_DRAW_ANIMATION`. */
export const LOADING_ARC_CLASS = 'solus-loading-arc'
export const LOADING_DRAW_ANIMATION = 'solus-boot-draw'

const VIEW_BOX = 1024
const ARC_RADIUS = 300
/** Half the stroke (30), and 2 more, so that the clip never cuts a round cap. */
const CAP_CLIP = 32

interface Point { x: number; y: number }

/** One arc of the mark: its path, the centre of its circle, where it starts, and how far it goes (degrees, clockwise). */
export interface LoadingArc { d: string; center: Point; startDeg: number; sweepDeg: number }

/** The arc from `start` to `end`: radius 300, the small arc, clockwise (`A300,300 0 0 1`). */
function arcOf(start: Point, end: Point): LoadingArc {
  const half = Math.hypot(end.x - start.x, end.y - start.y) / 2
  const along = { x: (end.x - start.x) / (2 * half), y: (end.y - start.y) / (2 * half) }
  const toCenter = Math.sqrt(ARC_RADIUS ** 2 - half ** 2)
  const center = { x: (start.x + end.x) / 2 - along.y * toCenter, y: (start.y + end.y) / 2 + along.x * toCenter }
  const degreesOf = (p: Point) => (Math.atan2(p.y - center.y, p.x - center.x) * 180) / Math.PI
  const startDeg = degreesOf(start)
  const sweepDeg = (((degreesOf(end) - startDeg) % 360) + 360) % 360
  return { d: `M${start.x},${start.y} A300,300 0 0 1 ${end.x},${end.y}`, center, startDeg, sweepDeg }
}

/** The three arcs of `BOOT_SPLASH_MARK`, in its order. */
export const LOADING_ARCS: readonly LoadingArc[] = [
  arcOf({ x: 512, y: 212 }, { x: 812, y: 512 }),
  arcOf({ x: 764, y: 716 }, { x: 416, y: 800 }),
  arcOf({ x: 260, y: 716 }, { x: 212, y: 416 }),
]

const percent = (value: number) => `${((value / VIEW_BOX) * 100).toFixed(3)}%`

/**
 * The fixed clip of one arc: the wedge of its sweep, with a round end past each
 * end of the arc. Only the ring of the arc matters, because the layer holds
 * nothing else. The arc turns along its own circle under this clip: turned back
 * by its sweep it is out of view, at 0 it is whole, and turned on it erases.
 */
export function arcClipPolygon(arc: LoadingArc): string {
  const { center, startDeg, sweepDeg } = arc
  const at = (deg: number, radius: number): Point => {
    const rad = (deg * Math.PI) / 180
    return { x: center.x + radius * Math.cos(rad), y: center.y + radius * Math.sin(rad) }
  }
  const points: Point[] = [center]
  // A half circle round the start of the arc, on its far side, from the inside out.
  const capAround = (deg: number, side: 1 | -1) => {
    const end = at(deg, ARC_RADIUS)
    const rad = (deg * Math.PI) / 180
    const out = { x: Math.cos(rad), y: Math.sin(rad) }
    const forward = { x: -out.y, y: out.x }
    for (let step = 0; step <= 12; step++) {
      const turn = (step / 12) * Math.PI
      const inward = side === -1 ? -Math.cos(turn) : Math.cos(turn)
      points.push({
        x: end.x + CAP_CLIP * (inward * out.x + side * Math.sin(turn) * forward.x),
        y: end.y + CAP_CLIP * (inward * out.y + side * Math.sin(turn) * forward.y),
      })
    }
  }
  capAround(startDeg, -1)
  // Out past the ring and round it, in steps short enough that no chord cuts the ring.
  const outer = ARC_RADIUS + 2 * CAP_CLIP
  const steps = Math.ceil(sweepDeg / 8)
  for (let step = 0; step <= steps; step++) points.push(at(startDeg + (sweepDeg * step) / steps, outer))
  capAround(startDeg + sweepDeg, 1)
  return `polygon(${points.map((p) => `${percent(p.x)} ${percent(p.y)}`).join(',')})`
}

const ARC_STROKE = 'fill="none" stroke="#D97757" stroke-width="60" stroke-linecap="round"'

/**
 * A loading mark: the mark drawing on repeat. The splash shows one, and so do the
 * covers and the intro that take its place (`lib/loading-mark.ts` keeps every copy
 * in one phase, so one hands over to the next with no jump). The plain
 * `BOOT_SPLASH_MARK`, which the desktop boot scene draws, does not move.
 *
 * Each arc is its own layer that turns under a fixed clip, so the drawing is a
 * transform and an opacity: the compositor runs it, and it stays smooth while the
 * page loads and mounts on the main thread. (A stroke-dashoffset drawing stops at
 * each long task.)
 */
export const LOADING_MARK = `<span class="${LOADING_MARK_CLASS}" aria-hidden="true">`
  + '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><circle cx="512" cy="512" r="180" fill="#B45A3C" /></svg>'
  + LOADING_ARCS.map((arc) => `<span><span class="${LOADING_ARC_CLASS}">`
    + `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><path ${ARC_STROKE} d="${arc.d}" /></svg>`
    + '</span></span>').join('')
  + '</span>'

/** The 2.4 s cycle of one arc. `rotate(-sweep)` is empty, 0 is whole, and `0.99 × sweep` is erased. */
function drawKeyframes(name: string, sweepDeg: number): string {
  const empty = `rotate(${(-sweepDeg).toFixed(3)}deg)`
  const erased = `rotate(${(sweepDeg * 0.99).toFixed(3)}deg)`
  return `@keyframes ${name}{0%{transform:${empty};opacity:0}1%{opacity:1}22%{transform:rotate(0deg)}`
    + `62%{transform:rotate(0deg);opacity:1}84%{transform:${erased};opacity:1}85%,100%{transform:${erased};opacity:0}}`
}

const mark = `.${LOADING_MARK_CLASS}`
const arcSlot = (index: number) => `${mark}>span:nth-of-type(${index + 1})`

// Each arc runs the same 2.4 s cycle, a quarter second after the one before, so
// the stagger holds on every repeat. An arc is hidden while it is empty: its round
// cap paints a dot otherwise. The page keeps this style after the splash goes, for
// the marks that follow it.
export const BOOT_SPLASH_STYLE = `#${BOOT_SPLASH_ID}{position:fixed;inset:0;display:grid;place-items:center;background:#21201d;z-index:2147483647}`
  + `html.light #${BOOT_SPLASH_ID}{background:#fbfaf6}`
  + `#${BOOT_SPLASH_ID} ${mark}{width:${BOOT_SPLASH_MARK_SIZE};height:${BOOT_SPLASH_MARK_SIZE}}`
  + `${mark}{display:block;position:relative;opacity:.95}`
  + `${mark} span,${mark}>svg{position:absolute;inset:0;display:block}`
  + `${mark} svg{width:100%;height:100%}`
  + LOADING_ARCS.map((arc, index) => `${arcSlot(index)}{clip-path:${arcClipPolygon(arc)}}`
    + `${arcSlot(index)}>span{transform-origin:${percent(arc.center.x)} ${percent(arc.center.y)}}`).join('')
  + '@media (prefers-reduced-motion:no-preference){'
  + LOADING_ARCS.map((_arc, index) => `${arcSlot(index)}>span{animation:${LOADING_DRAW_ANIMATION}-${index + 1} 2.4s ease-in-out ${index * 0.25}s infinite both}`).join('')
  + '}'
  + LOADING_ARCS.map((arc, index) => drawKeyframes(`${LOADING_DRAW_ANIMATION}-${index + 1}`, arc.sweepDeg)).join('')

export const BOOT_SPLASH_MARKUP = `<div id="${BOOT_SPLASH_ID}">${LOADING_MARK}</div>`
