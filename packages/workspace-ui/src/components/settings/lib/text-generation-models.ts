import type { AgentMetadata, TextGenerationModelSelection } from '@solus/contracts/types'

export function isModelOffered(agents: readonly AgentMetadata[], selection: TextGenerationModelSelection): boolean {
  return agents.some((agent) => agent.id === selection.provider && agent.available !== false && agent.models.some((model) => model.id === selection.model))
}
