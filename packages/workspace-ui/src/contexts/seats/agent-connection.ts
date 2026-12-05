import { connectionNeededIn } from '@solus/client-core/agent-connection'
import type { AgentId } from '@solus/contracts/types'
import { hosts } from '../hosts/hosts.svelte'

export function agentNeedsConnection(serverId: string | null | undefined, provider: AgentId | null | undefined, cwd?: string): boolean {
  return !!serverId && connectionNeededIn(hosts.get(serverId).machine, provider, cwd)
}

export const OPEN_AGENT_CONNECT_EVENT = 'solus:open-agent-connect'

export function openAgentConnect(sourceId: string): void {
  window.dispatchEvent(new CustomEvent(OPEN_AGENT_CONNECT_EVENT, { detail: { sourceId } }))
}
