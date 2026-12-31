import { BUNDLED_MODEL_PROFILES, MODEL_PROFILES, builtInModelFor, type AgentId, type AgentMetadata, type ModelProfile } from './types'
import { sameHostPath } from './host-path'
import { worktreeProjectRoot } from './types'
import { isInstanceProvider, type ClaudeAutoMemory, type InstanceProvider, type ProviderProjectOverride, type ProviderInstance, type ProviderInstancesSnapshot } from './provider-instances'

export function instanceModelCatalog(
  instance: Pick<ProviderInstance, 'provider' | 'customModels' | 'hiddenModels' | 'modelOrder' | 'modelGroups'>,
  includeHidden = false,
  base: Record<string, ModelProfile> = MODEL_PROFILES[instance.provider] ?? {},
) {
  const modelProfiles = { ...base }
  const custom = new Set(instance.customModels.map((model) => model.id))
  for (const { id, ...profile } of instance.customModels) modelProfiles[id] = profile
  for (const [id, group] of Object.entries(instance.modelGroups ?? {})) {
    if (modelProfiles[id]) modelProfiles[id] = { ...modelProfiles[id], isLegacy: group === 'legacy' }
  }
  const order = new Map(instance.modelOrder.map((id, index) => [id, index]))
  const hidden = new Set(instance.hiddenModels)
  const available = Object.keys(base).filter((id) => !hidden.has(id) && !custom.has(id))
  const defaultModel = builtInModelFor(instance.provider, modelProfiles, available)
  const models = Object.entries(modelProfiles)
    .filter(([id]) => includeHidden || custom.has(id) || !hidden.has(id))
    .map(([id, profile], index) => ({ id, label: profile.label, index }))
    .sort((a, b) => (order.get(a.id) ?? 10000 + a.index) - (order.get(b.id) ?? 10000 + b.index))
    .map(({ id, label }) => ({ id, label }))
  return { models, modelProfiles, defaultModel }
}

export function acceptsAudio(agent: Pick<AgentMetadata, 'capabilities' | 'defaultModel' | 'available' | 'needsConnection'> | undefined, modelId: string | null | undefined): boolean {
  if (!agent || agent.available === false || agent.needsConnection) return false
  const audio = agent.capabilities?.audioInput
  return audio === true || (Array.isArray(audio) && audio.includes(modelId || agent.defaultModel))
}

export function modelProfileForAgent(provider: AgentId, modelId: string | null, metadata?: Pick<AgentMetadata, 'modelProfiles'> | null): ModelProfile | undefined {
  if (!modelId) return undefined
  return metadata?.modelProfiles?.[modelId] ?? MODEL_PROFILES[provider]?.[modelId] ?? BUNDLED_MODEL_PROFILES[provider]?.[modelId]
}

export function offeredModelProfiles(metadata: Pick<AgentMetadata, 'modelsOffered' | 'modelProfiles'> | null | undefined): Record<string, ModelProfile> | undefined {
  return metadata?.modelsOffered ? metadata.modelProfiles : undefined
}

export function changeModelPreference(instance: ProviderInstance, modelId: string, action: 'visibility' | 'group' | 'up' | 'down', base?: Record<string, ModelProfile>): ProviderInstance {
  if (action === 'visibility') {
    const hidden = instance.hiddenModels
    return { ...instance, hiddenModels: hidden.includes(modelId) ? hidden.filter((id) => id !== modelId) : [...hidden, modelId] }
  }
  const { modelProfiles } = instanceModelCatalog(instance, true, base)
  if (action === 'group') {
    const toLegacy = modelProfiles[modelId]?.isLegacy !== true
    const modelGroups = { ...instance.modelGroups }
    if (toLegacy === (MODEL_PROFILES[instance.provider]?.[modelId]?.isLegacy === true)) delete modelGroups[modelId]
    else modelGroups[modelId] = toLegacy ? 'legacy' : 'current'
    return { ...instance, modelGroups }
  }
  const order = instanceModelCatalog(instance, true, base).models.map((model) => model.id)
  const at = order.indexOf(modelId)
  const target = modelNeighbor(modelProfiles, order, modelId, action)
  if (at < 0 || target < 0) return instance
  order.splice(target, 0, order.splice(at, 1)[0]!)
  return { ...instance, modelOrder: order }
}

export function setModelsHidden(instance: ProviderInstance, modelIds: readonly string[], isHidden: boolean): ProviderInstance {
  const hidden = new Set(instance.hiddenModels)
  for (const id of modelIds) {
    if (isHidden) hidden.add(id)
    else hidden.delete(id)
  }
  return { ...instance, hiddenModels: [...hidden] }
}

export function modelNeighbor(modelProfiles: Record<string, ModelProfile>, order: readonly string[], modelId: string, direction: 'up' | 'down'): number {
  const group = (id: string) => modelProfiles[id]?.isLegacy === true
  const own = group(modelId)
  const step = direction === 'up' ? -1 : 1
  for (let index = order.indexOf(modelId) + step; index >= 0 && index < order.length; index += step) {
    if (group(order[index]!) === own) return index
  }
  return -1
}

export function providerProjectOverride(projects: ProviderProjectOverride[] = [], cwd?: string): ProviderProjectOverride | undefined {
  return cwd ? projects.find((project) => sameHostPath(project.projectRoot, worktreeProjectRoot(cwd))) : undefined
}

export function selectedProviderInstance(snapshot: ProviderInstancesSnapshot, provider: InstanceProvider, cwd?: string) {
  const project = providerProjectOverride(snapshot.projects, cwd)
  const instanceId = project?.selected[provider] ?? snapshot.selected[provider]
  const instance = snapshot.instances.find((item) => item.id === instanceId && item.provider === provider)
  return { instance, enabled: instance ? project?.enabled[instance.id] ?? instance.enabled : false }
}

export function agentProjectInstance(metadata: AgentMetadata, cwd?: string) {
  const { id: provider, instancePreferences: preferences } = metadata
  if (!preferences || (!isInstanceProvider(provider))) return undefined
  const instanceId = providerProjectOverride(preferences.projects, cwd)?.selected[provider] ?? preferences.selected
  return preferences.instances.find((item) => item.id === instanceId)
}


export const NOT_CONNECTED_REASON = 'Not connected'

export function needsOnlyConnection(agent: AgentMetadata): boolean {
  return agent.needsConnection === true && agent.unavailableReason === NOT_CONNECTED_REASON
}

export function agentForProject(metadata: AgentMetadata, cwd?: string): AgentMetadata {
  const preferences = metadata.instancePreferences
  if (!preferences) return metadata
  const project = providerProjectOverride(preferences.projects, cwd)
  const provider = metadata.id
  if (!isInstanceProvider(provider)) return metadata
  const instance = agentProjectInstance(metadata, cwd)
  if (!instance) return { ...metadata, available: false, unavailableReason: 'The project provider instance is unavailable.' }
  const offered = offeredModelProfiles(metadata)
  const catalog = instanceModelCatalog(instance, false, offered)
  if (!offered) {
    if (metadata.modelProfiles) catalog.modelProfiles = { ...metadata.modelProfiles, ...catalog.modelProfiles }
    catalog.models.push(...metadata.models.filter(({ id }) => !MODEL_PROFILES[provider]?.[id]
      && !instance.hiddenModels.includes(id) && !catalog.models.some((model) => model.id === id)))
  }
  const enabled = project?.enabled[instance.id] ?? instance.enabled
  const connected = metadata.needsConnection !== true
  return { ...metadata, ...catalog, available: enabled && instance.binaryAvailable && connected && !metadata.runtimeRefusal,
    unavailableReason: !enabled ? `${instance.displayName} is disabled for this project` : !instance.binaryAvailable ? 'Provider binary not found' : metadata.runtimeRefusal ?? (!connected ? NOT_CONNECTED_REASON : undefined) }
}

export type ProjectProviderChange = { kind: 'enabled'; instanceId: string; enabled: boolean | null }
  | { kind: 'selected'; provider: InstanceProvider; instanceId: string | null }
  | { kind: 'claudeAutoMemory'; autoMemory: ClaudeAutoMemory | null }
  | { kind: 'reset' }

export function changeProjectProviderOverride(snapshot: ProviderInstancesSnapshot, projectRoot: string, change: ProjectProviderChange): ProviderProjectOverride {
  const current = providerProjectOverride(snapshot.projects, projectRoot)
  const next: ProviderProjectOverride = { projectRoot, enabled: { ...current?.enabled }, selected: { ...current?.selected } }
  if (current?.claudeAutoMemory) next.claudeAutoMemory = current.claudeAutoMemory
  if (change.kind === 'reset') return { projectRoot, enabled: {}, selected: {} }
  if (change.kind === 'claudeAutoMemory') {
    if (change.autoMemory === null) delete next.claudeAutoMemory
    else next.claudeAutoMemory = change.autoMemory
  } else if (change.kind === 'enabled') {
    if (change.enabled === null) delete next.enabled[change.instanceId]
    else next.enabled[change.instanceId] = change.enabled
  } else {
    if (change.instanceId === null) delete next.selected[change.provider]
    else next.selected[change.provider] = change.instanceId
  }
  return next
}
