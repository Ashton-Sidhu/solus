import { NOTIFICATIONS_VERSION } from '@solus/contracts/notifications'
import { isHostOwner, type Principal } from '../../admission/principal'
import { notificationReaderFor } from '../../data/notifications/access'
import { runNotificationAction, type AppActionRunner } from '../../data/notifications/run-action'
import { recordSharedSessions } from '../../data/notifications/shared-sessions'
import {
  countNotifications, listNotificationEvents, listNotifications, setNotificationDone, setNotificationRead, type NotificationReader,
} from '../../data/notifications/store'
import type { ShareManager } from '../../sharing/share-manager'
import type { SolusServer } from '../server'

export function registerNotificationHubHandlers(server: SolusServer, deps: { shares?: ShareManager; runAppAction?: AppActionRunner } = {}): void {
  const readerFor = (principal: Principal): NotificationReader => {
    const reader = notificationReaderFor(principal, async (resource) => {
      if (!deps.shares) return isHostOwner(principal)
      return await deps.shares.roleFor(principal, resource) !== 'none'
    })
    if (!reader) throw new Error('Only a person has notifications.')
    return reader
  }

  server.register('notificationsCapability', () => ({ version: NOTIFICATIONS_VERSION }))
  server.register('notificationsList', async ([request], ctx) => {
    const reader = readerFor(ctx.principal)
    await recordSharedSessions(reader)
    return listNotifications(reader, request)
  })
  server.register('notificationsEvents', ([request], ctx) => listNotificationEvents(readerFor(ctx.principal), request))
  server.register('notificationsCount', async (_args, ctx) => {
    const reader = readerFor(ctx.principal)
    await recordSharedSessions(reader)
    return countNotifications(reader)
  })
  server.register('notificationsSetRead', ([request], ctx) => setNotificationRead(readerFor(ctx.principal), request))
  server.register('notificationsSetDone', ([request], ctx) => setNotificationDone(readerFor(ctx.principal), request))
  server.register('notificationsRunAction', ([request], ctx) => runNotificationAction(readerFor(ctx.principal), request, deps.runAppAction))
}
