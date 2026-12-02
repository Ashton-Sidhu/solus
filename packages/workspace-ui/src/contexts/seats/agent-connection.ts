import type { HostFact } from '@solus/client-core/host-facts'
import { agentForProject, needsOnlyConnection } from '@solus/contracts/provider-instance-models'
import type { AgentId, StartInfo } from '@solus/contracts/types'
import { hosts } from '../hosts/hosts.svelte'

/**
 * Whether the person must connect `provider` before a turn runs, by the host's
 * own answer (`AgentMetadata.needsConnection`) for this project. False until the
 * host has answered: the connect panel and the composer's connect button never
 * show and then go.
 */
export function connectionNeededIn(machine: HostFact<StartInfo>, provider: AgentId | null | undefined, cwd?: string): boolean {
  if (!provider || machine.state !== 'ready') return false
  const agent = machine.value.agents.find((candidate) => candidate.id === provider)
  return !!agent && needsOnlyConnection(agentForProject(agent, cwd))
}

/** `connectionNeededIn` for a host by id; reactive where its machine facts are. */
export function agentNeedsConnection(serverId: string | null | undefined, provider: AgentId | null | undefined, cwd?: string): boolean {
  return !!serverId && connectionNeededIn(hosts.get(serverId).machine, provider, cwd)
}

/**
 * What the composer's send button does. A steer runs on the running turn's
 * author's seat, so a busy session sends; an idle one connects first.
 */
export function sendsOrConnects(state: { needsConnection: boolean; isBusy: boolean }): 'send' | 'connect' {
  return state.needsConnection && !state.isBusy ? 'connect' : 'send'
}

/** Ask the composer's picker for `sourceId` (a tab or a draft) to open on its connect panel. */
export const OPEN_AGENT_CONNECT_EVENT = 'solus:open-agent-connect'

export function openAgentConnect(sourceId: string): void {
  window.dispatchEvent(new CustomEvent(OPEN_AGENT_CONNECT_EVENT, { detail: { sourceId } }))
}
