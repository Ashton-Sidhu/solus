import { SESSION_AGENT_IDS, type AgentId, type AgentMetadata, type ReasoningEffort } from '@solus/contracts/types'
import type { WorkerModelSelection } from '@solus/contracts/settings'
import { defaultReasoningFor, type PickerSelection } from '../../pickers/lib/picker-selection'

function isWorkerModelAgent(provider: AgentId): provider is WorkerModelSelection['provider'] {
  return SESSION_AGENT_IDS.some((agent) => agent === provider)
}

export function workerModelAgents(metadata: Record<string, AgentMetadata | null>): AgentMetadata[] {
  return Object.values(metadata).filter((agent): agent is AgentMetadata => !!agent && isWorkerModelAgent(agent.id))
}

export function workerModelFor(
  provider: AgentId,
  model: string | null,
  reasoningEffort: ReasoningEffort | null = defaultReasoningFor(provider, model),
): WorkerModelSelection | null {
  if (!model || !isWorkerModelAgent(provider)) return null
  return { provider, model, reasoningEffort: reasoningEffort ?? undefined }
}

export function pickerFromWorkerModel(selection: WorkerModelSelection): PickerSelection {
  return {
    provider: selection.provider,
    modelId: selection.model,
    reasoningEffort: selection.reasoningEffort ?? defaultReasoningFor(selection.provider, selection.model) ?? 'high',
    fastMode: false,
  }
}

export function initialFallbackModel(agents: readonly AgentMetadata[], defaultProvider: AgentId): WorkerModelSelection | null {
  const agent = agents.find((candidate) => candidate.id !== defaultProvider) ?? agents[0]
  return agent ? workerModelFor(agent.id, agent.defaultModel) : null
}
