import { MODEL_PROFILES, REASONING_EFFORT_LABELS, type ModelProfile, type ReasoningEffort } from '@solus/contracts/types'
import type { CodexAppServerClient } from './codex-agent'
import type { CodexModelListResponse } from './codex-protocol'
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

export async function listCodexModels(client: CodexAppServerClient, includeHidden: boolean, timeoutMs?: number): Promise<Model[]> {
  const models: Model[] = []
  const seen = new Set<string>()
  let cursor: string | null = null
  do {
    const page: CodexModelListResponse = await client.request('model/list', { cursor, includeHidden }, timeoutMs)
    models.push(...page.data)
    cursor = page.nextCursor
    if (cursor && seen.has(cursor)) throw new Error('Codex repeated a model list cursor')
    if (cursor) seen.add(cursor)
  } while (cursor)
  return models
}
