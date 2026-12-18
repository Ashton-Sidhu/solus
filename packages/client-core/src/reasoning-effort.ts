import { modelProfileForAgent } from '@solus/contracts/provider-instance-models'
import type { AgentMetadata, ReasoningEffort } from '@solus/contracts/types'

export function stepReasoningEffort(
  agent: AgentMetadata,
  model: string,
  current: ReasoningEffort,
  step: -1 | 1,
): ReasoningEffort | undefined {
  if (agent.available === false || agent.needsConnection) return
  const profile = modelProfileForAgent(agent.id, model, agent)
  if (!profile || profile.reasoningLevels.length < 2) return
  const { reasoningLevels, defaultReasoningEffort } = profile
  const index = reasoningLevels.indexOf(reasoningLevels.includes(current) ? current : defaultReasoningEffort)
  if (index >= 0) return reasoningLevels[index + step]
}
