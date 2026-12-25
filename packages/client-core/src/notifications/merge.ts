import type { NotificationPeriod, NotificationView, SolusNotification } from '@solus/contracts/notifications'

export interface HubRow {
  sourceId: string
  notification: SolusNotification
}

export interface HubPageState {
  periods?: NotificationPeriod[]
  hasMore: boolean
  oldestLoadedAt: number | null
}

export type HubPages = { [V in NotificationView]?: HubPageState }

export function hubRowKey({ sourceId, notification }: HubRow): string {
  return [sourceId, notification.organizationId, notification.subjectKey].join('\u0000')
}

export function viewOf(notification: SolusNotification): NotificationView {
  if (notification.doneAt !== null) return 'done'
  return notification.ask ? 'needs_you' : 'updates'
}

export function compareHubRows(a: HubRow, b: HubRow): number {
  return b.notification.head.createdAt - a.notification.head.createdAt
    || (a.sourceId < b.sourceId ? -1 : a.sourceId > b.sourceId ? 1 : 0)
    || (a.notification.id < b.notification.id ? 1 : a.notification.id > b.notification.id ? -1 : 0)
}

export function mergedHorizon(sources: Iterable<{ pages: HubPages }>, view: NotificationView): number {
  let horizon = -Infinity
  for (const { pages } of sources) {
    const page = pages[view]
    if (!page?.hasMore || page.oldestLoadedAt === null) continue
    horizon = Math.max(horizon, page.oldestLoadedAt)
  }
  return horizon
}
