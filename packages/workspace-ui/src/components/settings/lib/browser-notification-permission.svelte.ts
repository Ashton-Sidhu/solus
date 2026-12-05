import { track } from '../../../lib/analytics'

export class BrowserNotificationPermission {
  state = $state<NotificationPermission | null>(
    globalThis.Notification ? globalThis.Notification.permission : null,
  )

  async request(): Promise<void> {
    if (this.state !== 'default') return
    this.state = await globalThis.Notification.requestPermission()
    track('push_permission_result', { granted: this.state === 'granted' })
  }

  systemAlertDescription(isOn: boolean, description: string): string {
    if (!isOn) return description
    if (this.state === 'default') return 'Allow notifications in this browser to receive alerts.'
    if (this.state === 'denied') return "Notifications are blocked in this browser's site settings."
    return description
  }
}
