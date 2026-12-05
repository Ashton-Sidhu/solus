import type { AgentToolContext, AgentToolResult } from '../execution/agents/tools/agent-tool'
import type { Integration } from '@solus/contracts/integration-types'
import type { CommandStarter } from './command-admission'
import type { TaskAwareClient } from './mcp-task-requests'
import type { UpstreamAddress } from './upstream-session'


export class ResourceWatchRefusedError extends Error {}

export interface ResourceSubscription {
  readonly ended: Promise<void>
  close(options: { unsubscribe: boolean }): Promise<void>
}

export interface ResourceWatchCalls {
  watch(request: WatchRequest): Promise<AgentToolResult>
  unwatch(request: Pick<WatchRequest, 'integration' | 'uri' | 'context'>): Promise<AgentToolResult>
  holdsUpstream(address: UpstreamAddress): boolean
  updated(address: UpstreamAddress, uri: string): void
}

export type WatchedServer = Pick<Integration, 'id' | 'organizationId' | 'kind' | 'name' | 'slug' | 'auth'>

export interface WatchRequest {
  integration: WatchedServer
  uri: string
  name?: string
  personKey: string | null
  context: AgentToolContext
  starter: CommandStarter
}

export async function openResourceSubscription(client: TaskAwareClient, uri: string, timeout: number): Promise<ResourceSubscription> {
  if (client.getProtocolEra() === 'modern') {
    const subscription = await client.listen({ resourceSubscriptions: [uri] }, { timeout })
    if (!subscription.honoredFilter.resourceSubscriptions?.includes(uri)) {
      await subscription.close()
      throw new ResourceWatchRefusedError('The server does not send changes of this resource.')
    }
    return {
      ended: subscription.closed.then(() => undefined),
      close: () => subscription.close(),
    }
  }
  await client.subscribeResource({ uri }, { timeout })
  return {
    ended: client.connectionEnded,
    close: async ({ unsubscribe }) => {
      if (unsubscribe) await client.unsubscribeResource({ uri }, { timeout }).catch(() => undefined)
    },
  }
}
