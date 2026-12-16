import type { AgentMetadata, AgentTarget, ModelProfiles } from '@solus/contracts/types'
import { MODEL_PROFILES } from '@solus/contracts/types'

export function agentTargetFromMetadata(metadata: AgentMetadata, catalog: ModelProfiles = MODEL_PROFILES): AgentTarget {
  const profiles = catalog[metadata.id] ?? {}
  return {
    provider: metadata.id,
    ...(metadata.modelsRefreshError && { modelsRefreshError: metadata.modelsRefreshError }),
    label: metadata.label,
    available: metadata.available !== false,
    unavailableReason: metadata.unavailableReason,
    defaultModel: metadata.defaultModel,
    models: metadata.models.map((model) => {
      const profile = metadata.modelProfiles?.[model.id] ?? profiles[model.id]
      return {
        id: model.id,
        label: model.label,
        reasoningLevels: profile?.reasoningLevels ?? [],
        defaultReasoningEffort: profile?.defaultReasoningEffort ?? 'medium',
        defaultContextWindow: profile?.defaultContextWindow ?? null,
      }
    }),
  }
}
