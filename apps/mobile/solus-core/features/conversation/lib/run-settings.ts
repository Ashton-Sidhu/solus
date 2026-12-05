import { modelProfileForAgent } from '@solus/contracts/provider-instance-models'
import {
  defaultContextWindowFor,
  isLegacyModel,
  MODEL_PROFILES,
  PERMISSION_MODES,
  REASONING_EFFORT_LABELS,
  runtimeModelVariant,
  type AgentId,
  type AgentMetadata,
  type PermissionMode,
  type ReasoningEffort,
} from '@solus/contracts/types'
import type { PersonalSettings } from '@solus/contracts/settings'


export const PERMISSION_MODE_TEXT = {
  supervised: { label: 'Supervised', description: 'Ask before commands and edits' },
  'accept-edits': { label: 'Accept edits', description: 'Edit files, ask before commands' },
  auto: { label: 'Auto', description: 'Approve routine actions' },
  'full-access': { label: 'Full access', description: 'Never ask for approval' },
  plan: { label: 'Plan', description: 'Read only, propose a plan' },
} satisfies Record<PermissionMode, { label: string; description: string }>

export const PERMISSION_MODE_ICON = {
  supervised: 'lock',
  'accept-edits': 'square.and.pencil',
  auto: 'sparkles',
  'full-access': 'lock.open',
  plan: 'checklist',
} as const satisfies Record<PermissionMode, string>

export { PERMISSION_MODES }

export const PROVIDERS: Array<{ id: AgentId; label: string }> = [
  { id: 'claude-code', label: 'Claude Code' },
  { id: 'codex', label: 'Codex' },
  { id: 'antigravity', label: 'Google Antigravity' },
]

export type RunDefaults = Pick<PersonalSettings, 'defaultModels' | 'modelOptionsByProvider'>

export interface ModelSelection {
  preferredModel: string | null
  reasoningEffort: ReasoningEffort
  contextWindow: number | null
  fastMode: boolean
}

export type AgentCapabilities = AgentMetadata['capabilities']

export function permissionModesFor(capabilities: AgentCapabilities): PermissionMode[] {
  return PERMISSION_MODES.filter((mode) => mode !== 'plan' || capabilities?.planMode !== false)
}

export function canChoosePermissionMode(capabilities: AgentCapabilities): boolean {
  return capabilities?.permissions !== false
}

export function supportedPermissionMode(mode: PermissionMode, capabilities: AgentCapabilities, defaultMode: PermissionMode): PermissionMode {
  return permissionModesFor(capabilities).includes(mode) ? mode : defaultMode === 'plan' ? 'full-access' : defaultMode
}

export function rememberedFastMode(provider: AgentId, modelId: string | null, defaults: RunDefaults | null, metadata?: Pick<AgentMetadata, 'modelProfiles'>): boolean {
  if (!modelId || !supportsFastMode(provider, modelId, metadata)) return false
  return defaults?.modelOptionsByProvider[provider]?.[modelId]?.fastMode === true
}

export function supportsFastMode(provider: AgentId, modelId: string | null, metadata?: Pick<AgentMetadata, 'modelProfiles'>): boolean {
  if (provider !== 'codex' || !modelId) return false
  return modelProfileForAgent(provider, modelId, metadata)?.supportsFastMode === true
}

export function modelChoices(provider: AgentId, currentModel: string | null): Array<{ id: string; label: string }> {
  return Object.entries(MODEL_PROFILES[provider] ?? {})
    .filter(([id]) => !isLegacyModel(provider, id) || id === currentModel)
    .map(([id, profile]) => ({ id, label: profile.label }))
}

export function effortChoices(provider: AgentId, modelId: string | null, metadata?: Pick<AgentMetadata, 'modelProfiles'>): ReasoningEffort[] {
  return modelProfileForAgent(provider, modelId, metadata)?.reasoningLevels ?? ['low', 'medium', 'high']
}

export function effortLabel(effort: ReasoningEffort): string {
  return REASONING_EFFORT_LABELS[effort]
}

export function modelLabel(provider: AgentId, modelId: string | null, agent?: Pick<AgentMetadata, 'models' | 'modelProfiles'>): string {
  if (!modelId) return 'Host default'
  return agent?.models.find((model) => model.id === modelId)?.label || modelProfileForAgent(provider, modelId, agent)?.label || modelId
}

export function modelOptionsSummary(run: {
  readonly provider: AgentId
  readonly model: string | null
  readonly reasoningEffort: ReasoningEffort
  readonly fastMode: boolean
}): string {
  const fast = run.fastMode && supportsFastMode(run.provider, run.model)
  return fast ? `${effortLabel(run.reasoningEffort)} · Fast` : effortLabel(run.reasoningEffort)
}

export function selectModel(provider: AgentId, modelId: string, defaults: RunDefaults | null, metadata?: Pick<AgentMetadata, 'modelProfiles'>): ModelSelection {
  const profile = modelProfileForAgent(provider, modelId, metadata)
  const saved = defaults?.modelOptionsByProvider[provider]?.[modelId]
  const levels = profile?.reasoningLevels ?? []
  const effort = saved && levels.includes(saved.reasoningEffort) ? saved.reasoningEffort : profile?.defaultReasoningEffort ?? 'high'
  const window = saved?.contextWindow && profile?.contextWindows.includes(saved.contextWindow)
    ? saved.contextWindow
    : profile?.defaultContextWindow ?? defaultContextWindowFor(provider, modelId)
  return { preferredModel: modelId, reasoningEffort: effort, contextWindow: window, fastMode: rememberedFastMode(provider, modelId, defaults, metadata) }
}

export function newSessionModel(provider: AgentId, defaults: RunDefaults | null, metadata?: Pick<AgentMetadata, 'modelProfiles'>): ModelSelection {
  const chosen = defaults?.defaultModels[provider]
  const profiles = metadata?.modelProfiles ?? MODEL_PROFILES[provider] ?? {}
  if (chosen && profiles[chosen]) return selectModel(provider, chosen, defaults, metadata)
  const fallback = Object.keys(profiles).find((id) => profiles[id]?.isDefault)
  return fallback ? selectModel(provider, fallback, defaults, metadata) : { preferredModel: null, reasoningEffort: 'high', contextWindow: null, fastMode: false }
}

export function savedSessionModel(provider: AgentId, model: string | null, effort: ReasoningEffort | null): ModelSelection {
  if (!model || model === 'auto') return { preferredModel: null, reasoningEffort: effort ?? 'high', contextWindow: null, fastMode: false }
  const variant = runtimeModelVariant(provider, model)
  return {
    preferredModel: variant.modelId,
    reasoningEffort: effort ?? MODEL_PROFILES[provider]?.[variant.modelId]?.defaultReasoningEffort ?? 'high',
    contextWindow: variant.contextWindow ?? defaultContextWindowFor(provider, variant.modelId),
    fastMode: false,
  }
}
