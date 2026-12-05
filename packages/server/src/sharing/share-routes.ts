import type { HostRoute } from '@solus/contracts/host-routes'
import type { ReachableEndpoint } from '../transport/endpoints'

export function shareRoutesFor(tunnelUrl: string | null, endpoints: ReachableEndpoint[]): HostRoute[] {
  if (tunnelUrl) return [{ kind: 'tunnel', url: tunnelUrl }]
  return endpoints
    .filter((endpoint) => endpoint.kind === 'tailnet')
    .map((endpoint): HostRoute => ({ kind: 'tailnet', url: `http://${endpoint.host}:${endpoint.port}` }))
}
