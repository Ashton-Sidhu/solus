import type { ThreadGoal, ThreadGoalStatus } from '@solus/contracts/types'

export function isGoalTerminal(status: ThreadGoalStatus): boolean {
  return status === 'complete' || status === 'blocked'
}

export function goalStatusLabel({ status, waitsForPullRequest }: ThreadGoal): string {
  if (waitsForPullRequest) return 'Waiting'
  if (status === 'budgetLimited') return 'Budget'
  if (status === 'usageLimited') return 'Usage'
  return status.charAt(0).toUpperCase() + status.slice(1)
}

export function goalStatusColor(status: ThreadGoalStatus): string {
  if (status === 'active') return 'var(--solus-status-live)'
  if (status === 'complete') return 'var(--solus-status-complete)'
  if (status === 'paused') return 'var(--solus-status-idle)'
  if (status === 'blocked') return 'var(--solus-status-error)'
  return 'var(--solus-art-2)'
}

export function objectiveOverflows(objective: string): boolean {
  return objective.length > 260 || objective.split('\n').length > 6
}

export function goalMetaLine(goal: ThreadGoal): string {
  const used = formatTokens(goal.tokensUsed ?? 0)
  const tokens = goal.tokenBudget === undefined ? used : `${used} / ${formatTokens(goal.tokenBudget)}`
  const spent = `${tokens} tokens · ${formatElapsed(goal.timeUsedSeconds ?? 0)}`
  return goal.waitsForPullRequest ? `Waiting for PR · ${spent}` : spent
}

function formatTokens(value: number): string {
  return new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(value)
}

function formatElapsed(seconds: number): string {
  if (seconds < 60) return `${Math.floor(seconds)}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  return `${hours}h ${minutes % 60}m`
}
