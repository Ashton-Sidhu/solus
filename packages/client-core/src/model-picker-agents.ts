import { SESSION_AGENT_IDS, type AgentId, type AgentMetadata } from '@solus/contracts/types'

export function isModelPickerAgentVisible(provider: AgentId, isDevelopment: boolean): boolean {
  return provider !== 'replay' || isDevelopment
}

export function automationAgents(agents: AgentMetadata[]): AgentMetadata[] {
  return agents.filter((agent) => SESSION_AGENT_IDS.some((id) => id === agent.id))
}

function runnableAutomationAgents(agents: AgentMetadata[]): AgentMetadata[] {
  return automationAgents(agents).filter((agent) => agent.available !== false)
}

export function runnableAutomationAgent(
  agents: AgentMetadata[],
  preferred: AgentId | undefined,
): AgentId {
  const runnable = runnableAutomationAgents(agents)
  if (preferred && runnable.some((agent) => agent.id === preferred)) return preferred
  return runnable[0]?.id ?? preferred ?? 'claude-code'
}
