import { SESSION_AGENT_IDS, type AgentId, type AgentMetadata } from '@solus/contracts/types'

export function isModelPickerAgentVisible(provider: AgentId, isDevelopment: boolean): boolean {
  return provider !== 'replay' || isDevelopment
}

export function automationAgents(agents: AgentMetadata[]): AgentMetadata[] {
  return agents.filter((agent) => SESSION_AGENT_IDS.some((id) => id === agent.id))
}
