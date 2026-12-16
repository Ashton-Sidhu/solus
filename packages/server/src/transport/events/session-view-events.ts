import { onSessionViewChanged } from '../../data/sessions/session-states'
import type { HostEventPublisher } from './host-event-publisher'
import type { PersonConnections } from './person-connections'

export function publishSessionViewChanges(events: HostEventPublisher, connections: PersonConnections): () => void {
  return onSessionViewChanged((change) => {
    const recipients = connections.of(change.personKey, change.organizationId)
    if (recipients.length) void events.publishDecided(recipients, 'session.viewChanged', { sessionId: change.sessionId, view: change.view, isChild: change.isChild })
  })
}
