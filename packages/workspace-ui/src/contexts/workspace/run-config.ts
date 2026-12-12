import type { AgentId, GitCheckout, ModelConfig, ModelProfile, ReasoningEffort, RunConfig } from '@solus/contracts/types'
import { AGENT_IDS, MODEL_PROFILES, PERMISSION_MODES, isLegacyModel } from '@solus/contracts/types'
import { isChat } from '@solus/contracts/chat'
import type { ProjectLocation } from '../app/settings.context.svelte'
import { checkoutPlace, projectIdOf, fileTasksOn, folderLocation, inheritedLocation, newChatLocation, projectHome, projectRoot, runHost } from './run-location'


export interface NewRunTarget {
  freshTask?: boolean
  workingDirectory?: string
  gitContext?: GitCheckout | null
  serverId?: string
  taskServerId?: string
}

export function resolveNewRunConfig(
  defaults: RunConfig,
  source: RunConfig | null | undefined,
  target: NewRunTarget = {},
): RunConfig {
  let location = inheritedLocation(source?.location ?? defaults.location, { freshTask: target.freshTask })
  const current = checkoutPlace({ location })
  const currentServerId = current?.serverId ?? runHost({ location })
  const serverId = target.serverId ?? currentServerId

  if (target.workingDirectory !== undefined) {
    location = folderLocation({ serverId, path: target.workingDirectory }, { git: target.gitContext ?? null })
  } else if (serverId !== currentServerId) {
    location = current ? folderLocation({ serverId, path: current.path }, { git: target.gitContext ?? null }) : newChatLocation(serverId)
  } else if (current && target.gitContext !== undefined) {
    location = folderLocation(current, { git: target.gitContext ? { ...target.gitContext } : null, project: projectHome({ location }) ?? undefined })
  }
  if (target.taskServerId) location = fileTasksOn(location, target.taskServerId)

  const skills = source && !target.freshTask && source.provider === defaults.provider
    ? source.sessionSkills : defaults.sessionSkills
  return { ...defaults, location, modelConfig: { ...defaults.modelConfig }, sessionSkills: [...skills] }
}

export function alignRunProvider(
  run: RunConfig,
  fallbackProvider: AgentId | null,
): RunConfig {
  const provider =
    knownProviderForModel(run.modelConfig.modelId, [run.provider, fallbackProvider]) ?? run.provider ?? fallbackProvider
  return provider && run.provider !== provider ? { ...run, provider } : run
}

function knownProviderForModel(modelId: string | null, preferred: (AgentId | null | undefined)[]): AgentId | null {
  if (!modelId) return null
  const matches = AGENT_IDS.filter((provider) => MODEL_PROFILES[provider]?.[modelId])
  return preferred.find((provider): provider is AgentId => !!provider && matches.includes(provider)) ?? matches[0] ?? null
}

export function cycledModelId(
  run: RunConfig,
  models: readonly { id: string }[],
  defaultModelId: string | null,
  provider: AgentId | null = run.provider,
  profiles?: Record<string, ModelProfile>,
): string | null {
  if (models.length === 0) return null
  const orderedModels = [...models].sort((a, b) =>
    Number(isLegacyModel(provider, a.id, profiles)) - Number(isLegacyModel(provider, b.id, profiles)),
  )
  const current = run.modelConfig.modelId || defaultModelId || orderedModels[0].id
  const idx = orderedModels.findIndex((model) => model.id === current)
  return orderedModels[((idx === -1 ? 0 : idx) + 1) % orderedModels.length].id
}

export function modelConfigForModel(run: RunConfig, modelId: string): ModelConfig {
  const profile = run.provider ? MODEL_PROFILES[run.provider]?.[modelId] : undefined
  return {
    modelId,
    reasoningEffort: profile?.defaultReasoningEffort ?? 'high',
    contextWindow: profile?.defaultContextWindow ?? null,
    fastMode: profile?.supportsFastMode ? run.modelConfig.fastMode : false,
  }
}

export function runOnModel(
  run: RunConfig,
  selection: { provider: AgentId; model: string; reasoningEffort?: ReasoningEffort },
): RunConfig {
  const next = { ...run, provider: selection.provider }
  const modelConfig = modelConfigForModel(next, selection.model)
  if (selection.reasoningEffort) modelConfig.reasoningEffort = selection.reasoningEffort
  return { ...next, modelConfig }
}

export function nextPermissionMode(mode: RunConfig['permissionMode']): RunConfig['permissionMode'] {
  const idx = PERMISSION_MODES.indexOf(mode)
  return PERMISSION_MODES[(idx + 1) % PERMISSION_MODES.length]
}

export function startProjectOf(run: RunConfig): ProjectLocation | null {
  const directory = projectRoot(run)
  const home = projectHome(run)
  if (!directory || !home || isChat(directory)) return null
  const { serverId } = home
  const projectId = projectIdOf(run)
  return projectId ? { serverId, directory, projectId } : { serverId, directory, noProject: true }
}

export function defaultStartProject(
  lastProject: ProjectLocation | null,
  isDown: (serverId: string) => boolean,
  newChat: ProjectLocation,
): ProjectLocation {
  return lastProject && !isDown(lastProject.serverId) ? lastProject : newChat
}
