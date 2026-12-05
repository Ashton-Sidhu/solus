import { agentForProject, needsOnlyConnection } from '@solus/contracts/provider-instance-models'
import type { AgentId, StartInfo } from '@solus/contracts/types'
import type { HostFact } from './host-facts'

export function connectionNeededIn(machine: HostFact<StartInfo> | undefined, provider: AgentId | null | undefined, cwd?: string): boolean {
  if (!provider || machine?.state !== 'ready') return false
  const agent = machine.value.agents.find((candidate) => candidate.id === provider)
  return !!agent && needsOnlyConnection(agentForProject(agent, cwd))
}

export function sendsOrConnects(state: { needsConnection: boolean; isBusy: boolean }): 'send' | 'connect' {
  return state.needsConnection && !state.isBusy ? 'connect' : 'send'
}
