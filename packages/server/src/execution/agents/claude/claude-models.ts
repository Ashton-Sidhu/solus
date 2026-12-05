import type { ModelInfo } from '@anthropic-ai/claude-agent-sdk'
import { MODEL_PROFILES, REASONING_EFFORT_LABELS, type ModelProfile, type ReasoningEffort } from '@solus/contracts/types'

const REPORTED_CONTEXT_WINDOW = 200_000
const GATEWAY_DISCOVERY_TIMEOUT_MS = 3_000
const GATEWAY_DISCOVERY_MAX_MS = 30_000

function isReasoningEffort(effort: string): effort is ReasoningEffort {
  return Object.hasOwn(REASONING_EFFORT_LABELS, effort)
}

function comparableModelId(id: string): string {
  return id.replace(/\[[^\]]*\]$/, '').trim().toLowerCase()
}

function defaultEffortOf(levels: readonly ReasoningEffort[]): ReasoningEffort {
  return levels.includes('medium') ? 'medium' : levels[0] ?? 'medium'
}

export function unlistedClaudeModelProfiles(models: readonly ModelInfo[]) {
  const known = new Set(Object.keys(MODEL_PROFILES['claude-code'] ?? {}).map(comparableModelId))
  const profiles = new Map<string, ModelProfile>()
  for (const model of models) {
    const id = model.value.trim()
    if (!id || id === 'default') continue
    const names = [id, model.resolvedModel ?? ''].map(comparableModelId).filter(Boolean)
    if (names.some((name) => known.has(name))) continue
    for (const name of names) known.add(name)
    const reasoningLevels = model.supportsEffort ? (model.supportedEffortLevels ?? []).filter(isReasoningEffort) : []
    profiles.set(id, {
      label: model.displayName.trim() || id,
      reasoningLevels,
      defaultReasoningEffort: defaultEffortOf(reasoningLevels),
      supportsFastMode: model.supportsFastMode === true,
      contextWindows: [REPORTED_CONTEXT_WINDOW],
      defaultContextWindow: REPORTED_CONTEXT_WINDOW,
    })
  }
  return Object.fromEntries(profiles)
}

export function catalogClaudeModelId(model: string): string {
  return Object.hasOwn(MODEL_PROFILES['claude-code'] ?? {}, model) ? model : model.replace(/-\d{8}$/, '')
}

export function reportedModelEffort(profile: ModelProfile, requested: ReasoningEffort | undefined): ReasoningEffort | undefined {
  if (!profile.reasoningLevels.length) return undefined
  return requested && profile.reasoningLevels.includes(requested) ? requested : profile.defaultReasoningEffort
}

export function gatewayDiscoveryWaitMs(processEnv: NodeJS.ProcessEnv, settingsEnv: Record<string, string | number | boolean>): number {
  const value = (name: string) => String(settingsEnv[name] ?? processEnv[name] ?? '').trim()
  const enabled = value('CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY').toLowerCase()
  if (!enabled || enabled === '0' || enabled === 'false' || !value('ANTHROPIC_BASE_URL')) return 0
  const configured = Number(value('CLAUDE_CODE_GATEWAY_MODEL_DISCOVERY_TIMEOUT_MS'))
  return configured > 0 ? Math.min(configured, GATEWAY_DISCOVERY_MAX_MS) : GATEWAY_DISCOVERY_TIMEOUT_MS
}
