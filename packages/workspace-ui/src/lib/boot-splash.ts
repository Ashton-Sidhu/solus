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
export const LOADING_DRAW_ANIMATION = 'solus-boot-draw'
export const LOADING_MARK = BOOT_SPLASH_MARK.replace('<svg ', `<svg class="${LOADING_MARK_CLASS}" `)

// Each arc runs the same 2.4 s cycle, a quarter second after the one before, so
// the stagger holds on every repeat. The gap of the dash is longer than the arc,
// and an arc is hidden while it is empty: a round cap paints a dot otherwise.
// The page keeps this style after the splash goes, for the marks that follow it.
export const BOOT_SPLASH_STYLE = `#${BOOT_SPLASH_ID}{position:fixed;inset:0;display:grid;place-items:center;background:#21201d;z-index:2147483647}`
  + `html.light #${BOOT_SPLASH_ID}{background:#fbfaf6}`
  + `#${BOOT_SPLASH_ID} .${LOADING_MARK_CLASS}{width:${BOOT_SPLASH_MARK_SIZE};height:${BOOT_SPLASH_MARK_SIZE}}`
  + `.${LOADING_MARK_CLASS}{display:block;opacity:.95}`
  + '@media (prefers-reduced-motion:no-preference){'
  + `.${LOADING_MARK_CLASS} path{stroke-dasharray:1 2;animation:${LOADING_DRAW_ANIMATION} 2.4s ease-in-out infinite both}`
  + `.${LOADING_MARK_CLASS} path:nth-child(2){animation-delay:.25s}`
  + `.${LOADING_MARK_CLASS} path:nth-child(3){animation-delay:.5s}}`
  + `@keyframes ${LOADING_DRAW_ANIMATION}{0%{stroke-dashoffset:1;opacity:0}1%{opacity:1}22%{stroke-dashoffset:0}`
  + '62%{stroke-dashoffset:0;opacity:1}84%{stroke-dashoffset:-.99;opacity:1}85%,100%{stroke-dashoffset:-.99;opacity:0}}'

export const BOOT_SPLASH_MARKUP = `<div id="${BOOT_SPLASH_ID}">${LOADING_MARK}</div>`
