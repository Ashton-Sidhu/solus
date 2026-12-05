import type { HubNotification, NotificationFilter } from '@solus/contracts/notification-hub'

export interface HubRow {
  sourceId: string
  notification: HubNotification
}

export function hubRowKey(sourceId: string, notificationId: string): string {
  return `${sourceId}\u0000${notificationId}`
}

export function compareHubRows(a: HubRow, b: HubRow): number {
  return b.notification.createdAt - a.notification.createdAt
    || (a.sourceId < b.sourceId ? -1 : a.sourceId > b.sourceId ? 1 : 0)
    || (a.notification.id < b.notification.id ? 1 : a.notification.id > b.notification.id ? -1 : 0)
}

export function mergedHorizon(sources: Iterable<{ hasMore: boolean; oldestLoadedAt: number | null }>): number {
  let horizon = -Infinity
  for (const source of sources) {
    if (!source.hasMore || source.oldestLoadedAt === null) continue
    horizon = Math.max(horizon, source.oldestLoadedAt)
  }
  return horizon
}

export function matchesHubFilter(notification: HubNotification, filter: NotificationFilter): boolean {
  if (filter.kinds?.length && !filter.kinds.includes(notification.facts.kind)) return false
  if (filter.view === 'archived') return notification.archivedAt !== null
  if (notification.archivedAt !== null) return false
  return filter.view === 'all' || notification.readAt === null
}
