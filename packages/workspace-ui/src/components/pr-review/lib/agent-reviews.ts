import type { SavedReview } from '@solus/contracts/settings'
import type { WorkPolicy } from '@solus/contracts/host-policies'
import type { AgentMetadata } from '@solus/contracts/types'

export function reviewRefusal(
  { provider, model }: SavedReview['runsOn'],
  agents: readonly AgentMetadata[] | null,
  policy: Pick<WorkPolicy, 'providerDenial' | 'modelDenial'> | null,
): string | null {
  const denial = policy?.providerDenial(provider) ?? policy?.modelDenial(provider, model)
  if (denial) return denial.message
  if (!agents) return null
  const agent = agents.find((candidate) => candidate.id === provider)
  if (agent?.available !== true) return agent?.unavailableReason ?? 'This provider is not available on this host.'
  return agent.models.some((candidate) => candidate.id === model) ? null : 'This model is not available on this host.'
}
