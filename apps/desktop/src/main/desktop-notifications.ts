import { nativeImage, Notification } from 'electron'
import type { SystemAlert } from '@solus/contracts/notifications'
import { createLogger } from '@solus/server/logger'

const log = createLogger('main', 'desktop-notifications.ts')

const shownEventIds = new Set<string>()

export function showDesktopNotification({ sourceId, eventId, title, body, icon }: SystemAlert, onClick: () => void): boolean {
  if (!Notification.isSupported() || shownEventIds.has(eventId)) return false
  shownEventIds.add(eventId)
  const notification = new Notification({ title, body, silent: true, icon: icon ? nativeImage.createFromDataURL(icon) : undefined })
  notification.on('click', onClick)
  log.info('desktop_notification_shown', { sourceId, eventId })
  notification.show()
  return true
}
