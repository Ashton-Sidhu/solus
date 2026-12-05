import { serverConnections } from '@solus/client-core/server-connections'
import type { AppSummary } from '@solus/contracts/apps'
import { NEW_CHAT_DIRECTORY } from '@solus/contracts/chat'
import type { AgentId, HeadlessPromptRequest, HeadlessSessionRequest, ModelConfig } from '@solus/contracts/types'
import { appsStore } from '../../../../contexts/apps/apps.store.svelte'


export interface AppSessionRun {
  provider: AgentId
  modelConfig: ModelConfig
}

export function appSessionRun(activeAgent: string, defaultModelConfigFor: (provider: AgentId) => ModelConfig): AppSessionRun {
  const provider: AgentId = activeAgent === 'codex' || activeAgent === 'opencode' || activeAgent === 'replay' ? activeAgent : 'claude-code'
  return { provider, modelConfig: defaultModelConfigFor(provider) }
}

export function appSessionReply(sessionId: string, prompt: string, promptId: string): HeadlessPromptRequest {
  return { sessionId, prompt: prompt.trim(), delivery: 'queue', promptId }
}

export function appSessionStart(app: Pick<AppSummary, 'name' | 'project'>, prompt: string, run: AppSessionRun): HeadlessSessionRequest {
  return {
    prompt: prompt.trim(),
    provider: run.provider,
    modelId: run.modelConfig.modelId,
    reasoningEffort: run.modelConfig.reasoningEffort,
    contextWindow: run.modelConfig.contextWindow,
    cwd: app.project ?? NEW_CHAT_DIRECTORY,
  }
}

export async function replyToAppSession(serverId: string, sessionId: string, prompt: string): Promise<'started' | 'steered' | 'queued'> {
  const result = await serverConnections.apiFor(serverId).promptHeadlessSession(appSessionReply(sessionId, prompt, crypto.randomUUID()))
  return result.disposition
}

export async function startAppSession(serverId: string, app: AppSummary, prompt: string, run: AppSessionRun): Promise<string> {
  const { sessionId } = await serverConnections.apiFor(serverId).createHeadlessSession(appSessionStart(app, prompt, run))
  await appsStore.linkSession(serverId, app.id, sessionId)
  return sessionId
}
