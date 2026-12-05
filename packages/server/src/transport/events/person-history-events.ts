import { onPersonHistoryChanged } from '../../data/personal-state/person-history'
import type { HostEventPublisher } from './host-event-publisher'
import type { PersonConnections } from './person-connections'

export function publishPersonHistoryChanges(events: HostEventPublisher, connections: PersonConnections): () => void {
  return onPersonHistoryChanged((change) => {
    const recipients = connections.of(change.personKey)
    if (recipients.length) void events.publish(recipients, 'personHistory.changed', { entries: change.entries })
  })
}
