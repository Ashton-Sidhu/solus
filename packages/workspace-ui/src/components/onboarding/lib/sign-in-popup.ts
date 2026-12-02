/**
 * Cloud onboarding signs agents and connections in without leaving its page
 * (docs/plans/one-page-onboarding.md decision 5): the provider's page opens in a
 * small window over this one. A browser lets a click open a window, but not a call
 * that ends later, so the window opens first and learns its address afterwards.
 * The cloud flow runs only in the web client at the account origin, so this is the
 * browser's own window.
 */

const WIDTH = 520
const HEIGHT = 700

/**
 * Opens the sign-in window, centred over this one: at `url`, or empty with a line
 * that says it is starting. Null when the browser blocked it.
 */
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
