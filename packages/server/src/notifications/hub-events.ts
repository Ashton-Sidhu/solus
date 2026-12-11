import { actorFor } from '../admission/actor'
import { roleOf } from '../admission/access'
import type { Principal } from '../admission/principal'
import { onNotificationsChanged, type NotificationsChangedEvent } from '../data/notifications/store'
import type { HostEventPublisher } from '../transport/events/host-event-publisher'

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
  return onNotificationsChanged((change) => {
    const recipients = notificationRecipientClients(clientIds(), principalOf, change)
    if (recipients.length) void events.publish(recipients, 'notifications.changed', { added: change.added })
  })
}
