
const STYLE_ID = '__solus-browser-scrollbar'
const INSTALLED_FLAG = '__solusBrowserScrollbar'

const GUEST_SCROLLBAR_CSS = `
::-webkit-scrollbar { width: 10px; height: 10px; }
::-webkit-scrollbar-track, ::-webkit-scrollbar-corner { background: transparent; }
::-webkit-scrollbar-thumb {
  background: rgba(0, 0, 0, 0.18);
  background-clip: padding-box;
  border: 3px solid transparent;
  border-radius: 9999px;
  min-height: 32px;
}
::-webkit-scrollbar-thumb:hover { background: rgba(0, 0, 0, 0.32); background-clip: padding-box; }
@media (prefers-color-scheme: dark) {
  ::-webkit-scrollbar-thumb { background: rgba(255, 255, 255, 0.18); background-clip: padding-box; }
  ::-webkit-scrollbar-thumb:hover { background: rgba(255, 255, 255, 0.32); background-clip: padding-box; }
}`

export function browserGuestStyleScript(): string {
  return `(() => {
  if (window[${JSON.stringify(INSTALLED_FLAG)}]) return;
  window[${JSON.stringify(INSTALLED_FLAG)}] = true;
  const STYLE_ID = ${JSON.stringify(STYLE_ID)};
  const CSS = ${JSON.stringify(GUEST_SCROLLBAR_CSS)};
  const ensureStyle = () => {
    if (document.getElementById(STYLE_ID)) return;
    const root = document.head || document.documentElement;
    if (!root) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CSS;
    root.appendChild(style);
  };
  ensureStyle();
  if (!document.getElementById(STYLE_ID)) {
    document.addEventListener('DOMContentLoaded', ensureStyle, { once: true });
  }
})()`
}
