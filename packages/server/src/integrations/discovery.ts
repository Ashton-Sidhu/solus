import type { DiscoveredHost, IntegrationDiscoveredEvent, DiscoveredHostResult, IntegrationDiscovery, FoundServerList } from '@solus/contracts/integration-types'
import type { ReachRequest, RemoteHosts } from '../execution/orchestration/remote-hosts'
import { createLogger } from '../logger'

const log = createLogger('integrations', 'discovery.ts')

export async function discoverMcpServers(input: {
  discoveryId: string
  selfLabel: string
  refresh: boolean
  local(): Promise<FoundServerList>
  hosts: Pick<RemoteHosts, 'list' | 'connect'>
  reach: ReachRequest | null
  publish(event: IntegrationDiscoveredEvent): void
}): Promise<IntegrationDiscovery> {
  const { discoveryId, publish } = input
  const self: DiscoveredHost = { hostId: null, label: input.selfLabel }
  const answer = (host: DiscoveredHost, work: Promise<FoundServerList>) => {
    void work.then(
      (list): DiscoveredHostResult => ({ kind: 'loaded', list }),
      (cause: unknown): DiscoveredHostResult => {
        const message = cause instanceof Error && cause.message.trim() ? cause.message.trim() : 'The host did not answer.'
        if (host.hostId) log.info('discovery_host_failed', { hostId: host.hostId, error: message })
        return /no handler for/i.test(message) ? { kind: 'unsupported' } : { kind: 'failed', message }
      },
    ).then((result) => publish({ discoveryId, host, result }))
  }
  answer(self, input.local())
  const listed = input.reach ? await input.hosts.list(input.reach) : []
  const targets = 'error' in listed ? [] : listed
  for (const target of targets) {
    const remote = input.hosts.connect(target)
    answer(
      { hostId: target.hostId, label: target.label },
      'error' in remote
        ? Promise.reject(new Error(remote.error))
        : remote.call('its MCP config files', () => remote.api.integrationFoundList({ refresh: input.refresh || undefined })),
    )
  }
  return { hosts: [self, ...targets.map((target) => ({ hostId: target.hostId, label: target.label }))] }
}
