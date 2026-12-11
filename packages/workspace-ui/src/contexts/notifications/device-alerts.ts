import { localApi } from '@solus/client-core/local-api'
import type { SystemAlert } from '@solus/contracts/notifications'
import notificationSrc from '../../../../../resources/notification.mp3'
import { focusedOwnerWindow } from '../../lib/owner-window'

const CLAIM_HELD_MS = 60_000

const alertSound = new Audio(notificationSrc)

export function isSolusInFront(): boolean {
  return focusedOwnerWindow()?.document.visibilityState === 'visible'
}

export function claimAlert(eventId: string): Promise<boolean> {
  const { locks } = navigator
  if (!locks) return Promise.resolve(true)
  return new Promise((resolve) => {
    void locks.request(`solus-alert:${eventId}`, { ifAvailable: true }, (lock) => {
      resolve(lock !== null)
      return lock && new Promise((release) => setTimeout(release, CLAIM_HELD_MS))
    }).catch(() => resolve(true))
  })
}

export function playAlertSound(): void {
  alertSound.currentTime = 0
  alertSound.play().catch((error) => console.warn('[Solus][AlertSound]', error))
}

export async function showSystemAlert(alert: SystemAlert, onClick: () => void): Promise<void> {
  if (localApi.showSystemAlert) {
    await localApi.showSystemAlert(alert)
    return
  }
  if (globalThis.Notification?.permission !== 'granted') return
  const { title, body, icon, ...target } = alert
  const options = { body, icon, tag: target.eventId, data: target, silent: true }
  try {
    const shown = new globalThis.Notification(title, options)
    shown.onclick = () => {
      window.focus()
      shown.close()
      onClick()
    }
  } catch {
    const registration = await navigator.serviceWorker?.ready
    await registration?.showNotification(title, options)
  }
}

let faviconBadge: HTMLLinkElement | null = null

export function showNeedsYouBadge(count: number): void {
  if (localApi.setNeedsYouBadge) {
    void localApi.setNeedsYouBadge(count).catch(() => {})
    return
  }
  const update = count > 0 ? navigator.setAppBadge?.(count) : navigator.clearAppBadge?.()
  void update?.catch(() => {})
  if (count === 0) {
    faviconBadge?.remove()
    faviconBadge = null
    return
  }
  if (!faviconBadge) {
    faviconBadge = document.createElement('link')
    faviconBadge.rel = 'icon'
    faviconBadge.type = 'image/svg+xml'
    document.head.appendChild(faviconBadge)
  }
  const label = count > 99 ? '99+' : String(count)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="9" fill="#b42318"/><text x="16" y="22" text-anchor="middle" font-family="sans-serif" font-size="18" font-weight="bold" fill="white">${label}</text></svg>`
  faviconBadge.href = `data:image/svg+xml,${encodeURIComponent(svg)}`
}
