import type {
  AgentId,
  HeadlessSessionRequest,
  ModelConfig,
} from '@solus/contracts/types'

export function automationDraftSessionRequest(
  prompt: string,
  cwd: string,
  provider: AgentId,
  modelConfig: Pick<ModelConfig, 'modelId' | 'contextWindow'>,
): HeadlessSessionRequest {
  return {
    prompt,
    provider,
    modelId: modelConfig.modelId,
    reasoningEffort: 'low',
    contextWindow: modelConfig.contextWindow,
    cwd,
  }
}
