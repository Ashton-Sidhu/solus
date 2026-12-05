
const WIDTH = 520
const HEIGHT = 700

export function openSignInWindow(url?: string): Window | null {
  const left = Math.round(window.screenX + Math.max(0, (window.outerWidth - WIDTH) / 2))
  const top = Math.round(window.screenY + Math.max(0, (window.outerHeight - HEIGHT) / 2))
  const opened = window.open(url ?? 'about:blank', '_blank', `popup,width=${WIDTH},height=${HEIGHT},left=${left},top=${top}`)
  if (opened && !url) {
    opened.document.title = 'Signing in · Solus'
    opened.document.body.style.cssText = 'margin:0;display:grid;place-items:center;min-height:100vh;font:15px system-ui,sans-serif;color:#666'
    opened.document.body.textContent = 'Starting the sign-in…'
  }
  return opened
}
