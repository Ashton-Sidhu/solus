import { automationAgents } from '@solus/client-core/model-picker-agents'
import type { AgentId, AgentMetadata } from '@solus/contracts/types'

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
