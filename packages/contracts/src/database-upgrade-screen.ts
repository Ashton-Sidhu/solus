import type { DatabaseUpgrade } from './database-upgrade'

export const BOOT_SPLASH_MARK = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" aria-hidden="true">'
  + '<circle cx="512" cy="512" r="180" fill="#B45A3C" />'
  + '<g fill="none" stroke="#D97757" stroke-width="60" stroke-linecap="round">'
  + '<path pathLength="1" d="M512,212 A300,300 0 0 1 812,512" />'
  + '<path pathLength="1" d="M764,716 A300,300 0 0 1 416,800" />'
  + '<path pathLength="1" d="M260,716 A300,300 0 0 1 212,416" />'
  + '</g></svg>'

export const DATABASE_UPGRADE_STYLE = `
  .solus-upgrade {
    width: min(19rem, calc(100vw - 3rem));
    margin: auto;
    text-align: center;
    font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
    font-variant-numeric: tabular-nums;
    color: #2a2618;
    --upgrade-accent: #b45a3c;
  }
  .dark .solus-upgrade { color: #f0ece3; --upgrade-accent: #e08a6e; }
  .solus-upgrade > svg { display: block; margin: 0 auto 14px; width: 64px; height: 64px; }
  .solus-upgrade strong { font-size: 17px; font-weight: 550; }
  .solus-upgrade-track {
    display: flex;
    height: 6px;
    border-radius: 6px;
    background: color-mix(in srgb, currentColor 10%, transparent);
    overflow: hidden;
    margin: 20px 0 10px;
  }
  .solus-upgrade-track > span { background: var(--upgrade-accent); }
  .solus-upgrade-track > span + span { opacity: .4; }
  .solus-upgrade-row { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px; font-size: 13px; opacity: .8; }
  .solus-upgrade-hint { margin-top: 20px; font-size: 14px; opacity: .78; text-wrap: balance; }
`

export const DATABASE_UPGRADE_MARKUP = `
  <strong>Upgrading database</strong>
  <div class="solus-upgrade-track" role="progressbar" aria-label="Database steps completed" aria-valuemin="0">
    <span></span><span></span>
  </div>
  <div class="solus-upgrade-row"><span role="status"></span><span role="timer"></span></div>
  <div class="solus-upgrade-hint" hidden>Large databases can take longer to upgrade. Solus will open automatically.</div>
`

export function showDatabaseUpgrade(view: HTMLElement, progress: DatabaseUpgrade): void {
  const { completed, total, elapsedMs, long } = progress
  const track = view.querySelector<HTMLElement>('[role="progressbar"]')!
  track.setAttribute('aria-valuemax', String(total))
  track.setAttribute('aria-valuenow', String(completed))
  const bars = track.querySelectorAll('span')
  bars[0]!.style.width = `${100 * completed / total}%`
  bars[1]!.style.width = completed < total ? `${100 / total}%` : '0'
  const step = view.querySelector<HTMLElement>('[role="status"]')!
  const label = completed < total ? `Step ${completed + 1} of ${total} · ${completed} complete` : 'Upgrade complete'
  if (step.textContent !== label) step.textContent = label
  const seconds = Math.floor(elapsedMs / 1000)
  view.querySelector<HTMLElement>('[role="timer"]')!.textContent =
    `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} elapsed`
  view.querySelector<HTMLElement>('.solus-upgrade-hint')!.hidden = !long
}
