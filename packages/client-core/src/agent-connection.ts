import { agentForProject, needsOnlyConnection } from '@solus/contracts/provider-instance-models'
import type { AgentId, StartInfo } from '@solus/contracts/types'
import type { HostFact } from './host-facts'

/**
 * Whether the person must connect `provider` before a turn runs, by the host's
 * own answer (`AgentMetadata.needsConnection`) for this project. False until the
 * host has answered: the picker's connect panel and the composer's connect
 * button never show and then go. Desktop, web, and mobile read this one rule.
 */
export function connectionNeededIn(machine: HostFact<StartInfo> | undefined, provider: AgentId | null | undefined, cwd?: string): boolean {
  if (!provider || machine?.state !== 'ready') return false
  const agent = machine.value.agents.find((candidate) => candidate.id === provider)
  return !!agent && needsOnlyConnection(agentForProject(agent, cwd))
}

/**
 * What the composer's send button does. A steer runs on the running turn's
 * author's seat, so a busy session sends; an idle one connects first.
 */
export function sendsOrConnects(state: { needsConnection: boolean; isBusy: boolean }): 'send' | 'connect' {
  return state.needsConnection && !state.isBusy ? 'connect' : 'send'
}
