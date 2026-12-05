import type { ConnectionsStatus, IntegrationConnectFlow } from '../../../contexts/mcp'

export interface IntegrationConnectFacts {
  connectionsStatus: ConnectionsStatus | undefined
  hasConnection: boolean
  flow: IntegrationConnectFlow | null
  needsClient: boolean
}

export function connectsInOneLine(facts: IntegrationConnectFacts): boolean {
  return facts.connectionsStatus === 'loaded' && !facts.hasConnection && !facts.flow && !facts.needsClient
}
