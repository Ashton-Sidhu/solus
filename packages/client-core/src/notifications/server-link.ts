import { serverConnections, type ServerConnections } from '../server-connections'
import type { NotificationSourceLink } from './hub-client'
import type { NotificationSource } from './sources'

export function serverNotificationLink(source: NotificationSource, connections: ServerConnections = serverConnections): NotificationSourceLink {
  const { serverId } = source
  if (source.kind === 'organization') connections.retain(serverId)
  let hasConnected = connections.readinessFor(serverId).readiness === 'ready'
  return {
    api: connections.apiFor(serverId),
    onChanged: (listener) => connections.eventsFor(serverId).subscribe('notifications.changed', () => listener()),
    onReconnected: (listener) => connections.onReadinessChange((changedServerId, readiness) => {
      if (changedServerId !== serverId || readiness !== 'ready') return
      listener(!hasConnected)
      hasConnected = true
    }),
    release: () => {
      if (source.kind === 'organization') connections.unretain(serverId)
      connections.release(serverId)
    },
  }
}
