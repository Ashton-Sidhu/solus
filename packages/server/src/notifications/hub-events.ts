import { subjectKey } from '@solus/contracts/notifications'
import { actorFor } from '../admission/actor'
import { roleOf } from '../admission/access'
import type { Principal } from '../admission/principal'
import { announceNotifications, announceSubject, onNotificationsChanged, type NotificationsChangedEvent } from '../data/notifications/store'
import { organizationOfSession } from '../data/sessions/session-records'
import { onSessionStateChanged } from '../data/sessions/session-lifecycle'
import { onSessionViewChanged } from '../data/sessions/session-states'
import { LOCAL_ORGANIZATION_ID } from '../host/machine-kind'
import { createLogger } from '../logger'
import type { HostEventPublisher } from '../transport/events/host-event-publisher'

const log = createLogger('notifications', 'hub-events.ts')

export function notificationRecipientClients(
  clientIds: readonly string[],
  principalOf: (clientId: string) => Principal | null | undefined,
  change: NotificationsChangedEvent,
): string[] {
  return clientIds.filter((clientId) => {
    const principal = principalOf(clientId)
    if (!principal || principal.kind === 'system') return false
    return roleOf(actorFor(principal), { kind: 'notification', id: '', organizationId: change.organizationId, ownerKey: change.recipientKey, acl: [] }) !== 'none'
  })
}

export function publishNotificationChanges(
  events: HostEventPublisher,
  clientIds: () => readonly string[],
  principalOf: (clientId: string) => Principal | null | undefined,
): () => void {
  const unsubscribes = [
    onNotificationsChanged((change) => {
      const recipients = notificationRecipientClients(clientIds(), principalOf, change)
      if (recipients.length) void events.publish(recipients, 'notifications.changed', { added: change.added })
    }),
    onSessionViewChanged(({ organizationId, personKey }) => announceNotifications(organizationId, [personKey])),
    onSessionStateChanged((sessionId) => {
      organizationOfSession(sessionId)
        .then((organizationId) => announceSubject([LOCAL_ORGANIZATION_ID, organizationId], subjectKey({ kind: 'session', sessionId })))
        .catch((error) => log.warn('session_notifications_announce_failed', { sessionId, error: error instanceof Error ? error.message : String(error) }))
    }),
  ]
  return () => { for (const unsubscribe of unsubscribes) unsubscribe() }
}
