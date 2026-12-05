import type { ShareResource } from '@solus/contracts/sharing'
import { serializeRoute } from '../workspace/routing/codec'
import type { RouteRef } from '../workspace/routing/route-registry'

export function appLinkUrl(accountOrigin: string, resource: ShareResource, cloudServerId: string): string {
  return `${accountOrigin.replace(/\/$/, '')}${serializeRoute(routeFor(resource, cloudServerId))}`
}

function routeFor(resource: ShareResource, serverId: string): RouteRef {
  switch (resource.kind) {
    case 'work': return { name: 'work', params: { workId: resource.id, serverId } }
    case 'session': return { name: 'sessionRecord', params: { sessionId: resource.id, serverId } }
  }
}
