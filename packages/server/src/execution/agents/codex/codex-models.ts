import { MODEL_PROFILES, REASONING_EFFORT_LABELS, type ModelProfile, type ReasoningEffort } from '@solus/contracts/types'
import type { Model } from './generated/v2/Model'

const UNKNOWN_CONTEXT_WINDOW = 200_000

function isReasoningEffort(effort: string): effort is ReasoningEffort {
  return Object.hasOwn(REASONING_EFFORT_LABELS, effort)
}

export function unlistedCodexModelProfiles(models: readonly Model[]): Record<string, ModelProfile> {
  const known = MODEL_PROFILES.codex ?? {}
  const profiles: Record<string, ModelProfile> = {}
  for (const model of models) {
    if (Object.hasOwn(known, model.id)) continue
    const reasoningLevels = model.supportedReasoningEfforts.map((option) => option.reasoningEffort).filter(isReasoningEffort)
    if (!reasoningLevels.length) continue
    profiles[model.id] = {
      label: model.displayName || model.id,
      reasoningLevels,
      defaultReasoningEffort: isReasoningEffort(model.defaultReasoningEffort) && reasoningLevels.includes(model.defaultReasoningEffort)
        ? model.defaultReasoningEffort
        : reasoningLevels[0]!,
      supportsFastMode: model.serviceTiers.some((tier) => tier.id === 'fast'),
      contextWindows: [UNKNOWN_CONTEXT_WINDOW],
      defaultContextWindow: UNKNOWN_CONTEXT_WINDOW,
    }
  }
  return profiles
}
