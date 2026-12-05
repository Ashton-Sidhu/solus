const BASE = import.meta.env.BASE_URL

export function registerServiceWorker(): void {
  if (!window.isSecureContext || !('serviceWorker' in navigator)) return
  void navigator.serviceWorker.register(`${BASE}sw.js`, { scope: BASE }).catch((error) => {
    console.warn('[solus:service-worker] registration failed', error)
  })
}
