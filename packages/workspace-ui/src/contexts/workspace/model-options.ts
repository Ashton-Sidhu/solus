import type { AgentId, ModelConfig, ModelProfile } from '@solus/contracts/types'
import { MODEL_PROFILES } from '@solus/contracts/types'
import type { ModelOptions } from '@solus/contracts/settings'

export function restoredModelConfig(provider: AgentId, modelId: string | null, saved?: ModelOptions, profileOverride?: ModelProfile): ModelConfig {
  const profile = profileOverride ?? MODEL_PROFILES[provider]?.[modelId ?? '']
  const reasoningEffort = saved && profile?.reasoningLevels.includes(saved.reasoningEffort)
    ? saved.reasoningEffort : profile?.defaultReasoningEffort ?? 'high'
  const contextWindow = saved && (saved.contextWindow === null || profile?.contextWindows.includes(saved.contextWindow))
    ? saved.contextWindow : profile?.defaultContextWindow ?? null
  return { modelId, reasoningEffort, contextWindow, fastMode: !!profile?.supportsFastMode && !!saved?.fastMode }
}
