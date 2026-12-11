import {
  asksForPerson,
  NOTIFICATION_KINDS,
  type NotificationAlert,
  type NotificationChannel,
  type NotificationKind,
  type NotificationSettings,
} from '@solus/contracts/notifications'
import type { NewNotification } from './hub-client'

export interface AlertSituation {
  isForeground: boolean
  isLookingAt: boolean
  isMuted: boolean
}

const ANNOUNCED_MAX = 1000

function alertLevel(kind: NotificationKind, settings: NotificationSettings, { isLookingAt, isMuted }: AlertSituation): NotificationAlert {
  return isLookingAt || isMuted ? 'none' : settings.levels[NOTIFICATION_KINDS[kind].group]
}

function channelsOf(level: NotificationAlert, isForeground: boolean): NotificationChannel[] {
  if (level === 'none') return []
  return level === 'quiet' || isForeground ? ['toast'] : ['sound', 'system']
}

export function deliveryFor(kind: NotificationKind, settings: NotificationSettings, situation: AlertSituation): NotificationChannel[] {
  return channelsOf(alertLevel(kind, settings, situation), situation.isForeground).filter((channel) => settings.channels[channel])
}

export interface AnnouncerOptions {
  settings(): NotificationSettings
  isForeground(): boolean
  isLookingAt(added: NewNotification): boolean
  read(sourceId: string, eventId: string): Promise<NewNotification | null>
  claim(eventId: string): Promise<boolean>
  channels: Record<NotificationChannel, (added: NewNotification) => void>
  speak(added: NewNotification): void
}

export class NotificationAnnouncer {
  private readonly announced = new Set<string>()

  constructor(private readonly options: AnnouncerOptions) {}

  async announce(sourceId: string, eventIds: readonly string[]): Promise<void> {
    await Promise.all(eventIds.filter((eventId) => this.isFirst(eventId)).map(async (eventId) => {
      const added = await this.options.read(sourceId, eventId).catch(() => null)
      if (added && !isAnswered(added)) await this.deliver(added)
    }))
  }

  private isFirst(eventId: string): boolean {
    if (this.announced.has(eventId)) return false
    this.announced.add(eventId)
    if (this.announced.size > ANNOUNCED_MAX) {
      const [oldest] = this.announced
      if (oldest !== undefined) this.announced.delete(oldest)
    }
    return true
  }

  private async deliver(added: NewNotification): Promise<void> {
    const { options } = this
    const settings = options.settings()
    const { kind } = added.event.facts
    const situation = {
      isForeground: options.isForeground(),
      isLookingAt: options.isLookingAt(added),
      isMuted: settings.muted.includes(added.notification.subjectKey),
    }
    if (alertLevel(kind, settings, situation) === 'none') return
    const delivery = deliveryFor(kind, settings, situation)
    if (!delivery.includes('toast')) options.speak(added)
    const leavesWindow = delivery.some((channel) => channel !== 'toast')
    if (leavesWindow && !await options.claim(added.event.id)) return
    for (const channel of delivery) options.channels[channel](added)
  }
}

function isAnswered({ event }: NewNotification): boolean {
  return asksForPerson(event.facts) && event.resolvedAt !== null
}
