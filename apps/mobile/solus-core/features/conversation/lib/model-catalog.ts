import { modelProfileForAgent } from '@solus/contracts/provider-instance-models'
import { providerDefaultModel } from '@solus/contracts/provider-model-settings'
import type { ProviderInstanceChoice } from '@solus/contracts/provider-instances'
import { isLegacyModel, type AgentId, type AgentMetadata, type ReasoningEffort } from '@solus/contracts/types'
import { selectModel, supportsFastMode, type RunDefaults } from './run-settings'

export type CatalogAgent = Pick<AgentMetadata, 'id' | 'label' | 'models' | 'defaultModel' | 'modelProfiles' | 'capabilities'>

export interface ModelChoice {
  readonly key: string
  readonly provider: AgentId
  readonly providerLabel: string
  readonly model: string
  readonly label: string
  readonly isDefault: boolean
  readonly isLegacy: boolean
  readonly isHidden: boolean
  readonly canHide: boolean
  readonly efforts: readonly ReasoningEffort[]
  readonly defaultEffort: ReasoningEffort | null
  readonly rememberedEffort: ReasoningEffort
  readonly supportsFastMode: boolean
  readonly rememberedFastMode: boolean
}

export interface ModelChoiceGroup {
  readonly provider: AgentId
  readonly label: string
  readonly models: readonly ModelChoice[]
}

export function modelChoiceKey(provider: AgentId, model: string): string {
  return `${provider}:${model}`
}

export function modelChoiceGroup(
  agent: CatalogAgent,
  defaults: RunDefaults | null = null,
  instance?: ProviderInstanceChoice,
): ModelChoiceGroup {
  const defaultModel = providerDefaultModel(agent.id, defaults?.defaultModels[agent.id], agent.modelProfiles) ?? agent.defaultModel
  const custom = new Set(instance?.customModels.map(({ id }) => id))
  const hidden = new Set(instance?.hiddenModels)
  const models = [
    ...agent.models,
    ...(instance?.hiddenModels.flatMap((id) => {
      const profile = modelProfileForAgent(agent.id, id, agent)
      return profile && !agent.models.some((model) => model.id === id) ? [{ id, label: profile.label }] : []
    }) ?? []),
  ]
  return {
    provider: agent.id,
    label: agent.label,
    models: models.map((model) => {
      const profile = modelProfileForAgent(agent.id, model.id, agent)
      const remembered = selectModel(agent.id, model.id, defaults, agent)
      const fast = supportsFastMode(agent.id, model.id, agent)
      return {
        key: modelChoiceKey(agent.id, model.id),
        provider: agent.id,
        providerLabel: agent.label,
        model: model.id,
        label: model.label,
        isDefault: agent.defaultModel === model.id,
        isLegacy: isLegacyModel(agent.id, model.id, agent.modelProfiles),
        isHidden: !custom.has(model.id) && hidden.has(model.id),
        canHide: !!instance && !!model.id && !custom.has(model.id) && (hidden.has(model.id) || model.id !== defaultModel),
        efforts: profile?.reasoningLevels ?? [],
        defaultEffort: profile?.defaultReasoningEffort ?? null,
        rememberedEffort: remembered.reasoningEffort,
        supportsFastMode: fast,
        rememberedFastMode: fast && remembered.fastMode,
      }
    }),
  }
}
