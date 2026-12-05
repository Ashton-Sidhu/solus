import { NOTIFICATION_HUB_VERSION } from '@solus/contracts/notification-hub'
import { isHostOwner, type Principal } from '../../admission/principal'
import { notificationReaderFor } from '../../data/notifications/access'
import { recordSharedSessions } from '../../data/notifications/shared-sessions'
import {
  countNotifications, listNotifications, setNotificationArchived, setNotificationRead, type NotificationReader,
} from '../../data/notifications/store'
import type { ShareManager } from '../../sharing/share-manager'
import type { SolusServer } from '../server'

export function registerNotificationHubHandlers(server: SolusServer, deps: { shares?: ShareManager } = {}): void {
  const readerFor = (principal: Principal): NotificationReader => {
    const reader = notificationReaderFor(principal, async (resource) => {
      if (!deps.shares) return isHostOwner(principal)
      return await deps.shares.roleFor(principal, resource) !== 'none'
    })
    if (!reader) throw new Error('Only a person has notifications.')
    return reader
  }

  server.register('notificationsCapability', () => ({ version: NOTIFICATION_HUB_VERSION }))
  server.register('notificationsList', async ([request], ctx) => {
    const reader = readerFor(ctx.principal)
    await recordSharedSessions(reader)
    return listNotifications(reader, request ?? {})
  })
  server.register('notificationsCount', async (_args, ctx) => {
    const reader = readerFor(ctx.principal)
    await recordSharedSessions(reader)
    return countNotifications(reader)
  })
  server.register('notificationsSetRead', ([request], ctx) => setNotificationRead(readerFor(ctx.principal), request))
  server.register('notificationsSetArchived', ([request], ctx) => setNotificationArchived(readerFor(ctx.principal), request))
}
