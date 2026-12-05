import { type AgentId, type ReasoningEffort } from '@solus/contracts/types'
import { type SettingsContext } from '../contexts'

export interface ResolvedReviewAgent {
  agent: AgentId
  model: string | null
  reasoningEffort: ReasoningEffort | null
}

export function resolveReviewAgent(
  settings: Pick<SettingsContext, 'reviewAgent' | 'reviewModel' | 'reviewReasoning'>,
): ResolvedReviewAgent {
  return {
    agent: settings.reviewAgent,
    model: settings.reviewModel,
    reasoningEffort: settings.reviewReasoning,
  }
}
