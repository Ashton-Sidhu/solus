import type { ProviderConversation } from './agent-runner'
import type { AgentId, IpcContext, SessionRunInput } from '@solus/contracts/types'
import { MODEL_PROFILES } from '@solus/contracts/types'
import { DEFAULT_EXECUTION_PREFERENCES, type ExecutionPreferences } from '@solus/contracts/settings'
import { providerModelOptions } from '@solus/contracts/provider-model-settings'

export function instructionsFor(
  preferences: ExecutionPreferences | undefined,
  model: string | null | undefined,
): Pick<SessionRunInput, 'extraInstructions' | 'modelInstructions'> {
  return {
    extraInstructions: preferences?.extraInstructions ?? '',
    modelInstructions: model ? preferences?.modelInstructions?.[model] : undefined,
  }
}

export function unattendedModelInputFor(
  provider: AgentId | null | undefined,
  modelId: string | null | undefined,
  preferences: ExecutionPreferences | undefined,
): Pick<SessionRunInput, 'contextWindow' | 'model' | 'preferredModel' | 'extraInstructions' | 'modelInstructions'> {
  const profiles = provider ? MODEL_PROFILES[provider] ?? {} : {}
  const preferredModel = modelId && modelId !== 'auto' ? modelId : null
  const model = preferredModel || Object.entries(profiles).find(([, p]) => p.isDefault)?.[0] || null
  return {
    contextWindow: model ? profiles[model]?.defaultContextWindow ?? null : null,
    model: model ?? '',
    preferredModel,
    ...instructionsFor(preferences, model),
  }
}

export function runInputOnProvider(input: SessionRunInput, provider: AgentId, modelId: string | null | undefined): SessionRunInput {
  const modelInput = unattendedModelInputFor(provider, modelId, input.executionPreferences)
  const options = providerModelOptions(provider, modelInput.model || null)
  return { ...input, provider, ...modelInput, reasoningEffort: options.reasoningEffort, fastMode: options.fastMode }
}

export function runInputFromContext(ctx: IpcContext, preferences: ExecutionPreferences): SessionRunInput {
  const { session, statusBar } = ctx
  const model = statusBar.model === 'auto' ? '' : statusBar.model
  return {
    provider: session.provider ?? statusBar.activeAgent,
    agentSessionId: session.agentSessionId,
    forked: session.forked ?? false,
    forkExcludeLatestTurn: session.forkExcludeLatestTurn ?? false,
    workingDirectory: session.workingDirectory,
    projectPath: session.projectPath,
    codebaseId: session.codebaseId,
    noCodebase: session.noCodebase,
    gitContext: session.gitContext,
    worktreeBaseBranch: session.worktreeBaseBranch,
    worktreeRepositories: session.worktreeRepositories,
    contextWindow: session.contextWindow,
    model,
    preferredModel: session.preferredModel === 'auto' ? null : session.preferredModel,
    reasoningEffort: statusBar.reasoningEffort,
    fastMode: statusBar.fastMode,
    permissionMode: session.permissionMode,
    rateLimitBehavior: preferences.rateLimitBehavior ?? DEFAULT_EXECUTION_PREFERENCES.rateLimitBehavior,
    ...instructionsFor(preferences, model),
    executionPreferences: preferences,
  }
}

export function providerConversationFor(input: Pick<SessionRunInput, 'agentSessionId' | 'forked' | 'forkExcludeLatestTurn' | 'forkPointId'>): ProviderConversation {
  if (!input.agentSessionId) return { kind: 'start' }
  if (input.forked) {
    return { kind: 'fork', sourceThreadId: input.agentSessionId, excludeLatestTurn: input.forkExcludeLatestTurn, ...(input.forkPointId && { pointId: input.forkPointId }) }
  }
  return { kind: 'resume', threadId: input.agentSessionId }
}
