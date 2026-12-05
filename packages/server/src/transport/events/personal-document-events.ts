import { onPersonalDocumentChanged } from '../../data/personal-documents/personal-documents'
import type { HostEventPublisher } from './host-event-publisher'
import type { PersonConnections } from './person-connections'

export function publishPersonalDocumentChanges(events: HostEventPublisher, connections: PersonConnections): () => void {
  return onPersonalDocumentChanged((change) => {
    const recipients = connections.of(change.personKey)
    if (recipients.length) void events.publish(recipients, 'personalDocument.changed', { kind: change.kind })
  })
}
