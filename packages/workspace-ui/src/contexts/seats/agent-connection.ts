import { connectionNeededIn } from '@solus/client-core/agent-connection'
import type { AgentId } from '@solus/contracts/types'
import { hosts } from '../hosts/hosts.svelte'

/** `connectionNeededIn` for a host by id; reactive where its machine facts are. */
export function agentNeedsConnection(serverId: string | null | undefined, provider: AgentId | null | undefined, cwd?: string): boolean {
  return !!serverId && connectionNeededIn(hosts.get(serverId).machine, provider, cwd)
}

/** Ask the composer's picker for `sourceId` (a tab or a draft) to open on its connect panel. */
export const OPEN_AGENT_CONNECT_EVENT = 'solus:open-agent-connect'

export function openAgentConnect(sourceId: string): void {
  window.dispatchEvent(new CustomEvent(OPEN_AGENT_CONNECT_EVENT, { detail: { sourceId } }))
}
