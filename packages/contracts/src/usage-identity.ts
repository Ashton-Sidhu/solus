import type { AgentUsageLimits } from './types'

export function personalClaudePlan(planType: string | null): boolean {
  return /^(pro|max|ultra|free)(?:\s+\d+x?)?$/i.test(planType?.trim() ?? '')
}

export function usageQuotaScope(snapshot: AgentUsageLimits): string | null {
  if (snapshot.provider === 'claude-code' && personalClaudePlan(snapshot.planType)) return 'personal'
  const workspace = snapshot.workspaceKey?.trim()
  if (workspace) return 'workspace:' + workspace
  if (snapshot.provider === 'codex' && /^(plus|pro|prolite|free|go)$/i.test(snapshot.planType?.trim() ?? '') &&
      snapshot.blockedBy !== 'workspace_credits' && snapshot.blockedBy !== 'workspace_limit') return 'personal'
  return null
}
