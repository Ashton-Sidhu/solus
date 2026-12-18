import { SESSION_AGENT_IDS, builtInModelFor, providerModelsFor, type AgentId, type AgentMetadata, type ModelProfile } from './types'
import { modelProfileForAgent } from './provider-instance-models'
import type { ModelOptions, PersonalSettings } from './settings'

export const PROVIDERS = [
  { id: 'claude-code', label: 'Claude Code' },
  { id: 'codex', label: 'Codex' },
  { id: 'antigravity', label: 'Google Antigravity' },
] as const satisfies ReadonlyArray<{ id: AgentId; label: string }>

export function defaultModelAgents(agents: readonly AgentMetadata[]): AgentMetadata[] {
  return PROVIDERS.map(({ id, label }) => agents.find((agent) => agent.id === id)
    ?? { id, label, ...providerModelsFor(id), available: true })
}

export function availableSessionProvider(preferred: AgentId, agents: readonly Pick<AgentMetadata, 'id' | 'available'>[]): AgentId | undefined {
  const available = (provider: AgentId) => agents.some((agent) => agent.id === provider && agent.available)
  return available(preferred) ? preferred : SESSION_AGENT_IDS.find(available)
}

export function providerDefaultModel(provider: AgentId, savedModel?: string, defaultModel?: string): string | null {
  if (savedModel && savedModel !== 'auto') return savedModel
  return (defaultModel ?? builtInModelFor(provider)) || null
}

export interface SessionModelSelection extends Pick<ModelOptions, 'reasoningEffort' | 'fastMode'> {
  provider: AgentId
  modelId: string | null
}

type SessionModelSettings = Pick<PersonalSettings, 'activeAgent' | 'defaultModels' | 'modelOptionsByProvider'>

export function sessionModelPatch(settings: SessionModelSettings, selection: SessionModelSelection, profile?: ModelProfile): SessionModelSettings {
  const { provider, modelId, reasoningEffort, fastMode } = selection
  const defaultModels = { ...settings.defaultModels }
  const modelOptionsByProvider = { ...settings.modelOptionsByProvider }
  if (modelId) {
    defaultModels[provider] = modelId
    const saved = modelOptionsByProvider[provider]
    modelOptionsByProvider[provider] = {
      ...saved,
      [modelId]: providerModelOptions(provider, modelId, { ...saved?.[modelId], reasoningEffort, fastMode }, profile),
    }
  } else {
    delete defaultModels[provider]
  }
  return { activeAgent: provider, defaultModels, modelOptionsByProvider }
}

export function providerModelOptions(provider: AgentId, modelId: string | null, saved?: Partial<ModelOptions>, profileOverride?: ModelProfile): ModelOptions {
  const profile = profileOverride ?? modelProfileForAgent(provider, modelId)
  return {
    reasoningEffort: saved?.reasoningEffort && profile?.reasoningLevels.includes(saved.reasoningEffort)
      ? saved.reasoningEffort : profile?.defaultReasoningEffort ?? 'high',
    contextWindow: saved?.contextWindow === null ? null
      : saved?.contextWindow && profile?.contextWindows.includes(saved.contextWindow)
        ? saved.contextWindow : profile?.defaultContextWindow ?? null,
    fastMode: profile?.supportsFastMode === true && saved?.fastMode === true,
  }
}
