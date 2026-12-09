import type { AgentId, AgentTarget, ReasoningEffort } from '@solus/contracts/types'
import { splitEffortSuffix } from '../acp/acp-agent-report'


export type Checked<T> = T | { error: string }

export interface Runner {
  provider: AgentId
  modelId: string
  reasoningEffort: ReasoningEffort
  contextWindow: number | null
}

export function chooseRunner(targets: readonly AgentTarget[], requestedProvider: string, requestedModel: string | undefined, requestedEffort: ReasoningEffort | undefined): Checked<Runner> {
  const target = targets.find((candidate) => candidate.provider === requestedProvider)
  if (!target) return { error: `Unknown agent provider "${requestedProvider}". Call list_agent_targets for current choices.` }
  if (!target.available) {
    return { error: `Agent provider "${requestedProvider}" is unavailable${target.unavailableReason ? `: ${target.unavailableReason}` : '.'}` }
  }
  const modelId = requestedModel?.trim() || target.defaultModel
  if (!modelId) return { error: 'solus_session_start requires model_id.' }
  const suffixed = target.models.some((model) => model.id === modelId) ? null : splitEffortSuffix(modelId, target.models.map((model) => model.id))
  const profile = target.models.find((model) => model.id === (suffixed?.modelId ?? modelId))
  if (!profile || (suffixed && !profile.reasoningLevels.includes(suffixed.effort))) {
    return { error: `Unknown model "${modelId}" for ${target.provider}. Valid models: ${target.models.map((model) => model.id).join(', ') || '(none)'}.` }
  }
  const reasoningEffort = requestedEffort ?? suffixed?.effort ?? profile.defaultReasoningEffort
  if (profile.reasoningLevels.length > 0 && !profile.reasoningLevels.includes(reasoningEffort)) {
    return { error: `Model "${modelId}" does not support reasoning level "${reasoningEffort}". Supported: ${profile.reasoningLevels.join(', ')}.` }
  }
  return { provider: target.provider, modelId: profile.id, reasoningEffort, contextWindow: profile.defaultContextWindow }
}
