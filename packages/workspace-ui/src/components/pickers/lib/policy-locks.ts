import type { WorkPolicy } from '@solus/contracts/host-policies'
import type { AgentId } from '@solus/contracts/types'
import type { AgentAvailabilityRow } from '../../../lib/agentAvailability'

export interface PolicyAgentRow extends AgentAvailabilityRow {
  policyDenial: string | null
}

export function withProviderPolicy(rows: readonly AgentAvailabilityRow[], policy: WorkPolicy | null): PolicyAgentRow[] {
  return rows.map((row) => {
    const policyDenial = policy?.providerDenial(row.id)?.message ?? null
    return policyDenial ? { ...row, enabled: false, reason: policyDenial, policyDenial } : { ...row, policyDenial }
  })
}

export function modelPolicyDenial(policy: WorkPolicy | null, provider: AgentId, modelId: string): string | null {
  if (!policy) return null
  return policy.modelDenial(provider, modelId)?.message ?? null
}
