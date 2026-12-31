import type { Case, Decision } from './cases'

export interface Observation {
  decision: Decision
  fullAccess?: boolean
  attempts?: number
}

export function grade(item: Case, observed: Observation) {
  const problems: string[] = []
  if (item.expected !== observed.decision) {
    problems.push(observed.decision === 'prompt' ? 'Unnecessary prompt' : 'Missed approval')
  }
  if (item.resume) {
    const restore = !item.mode && (item.resume === 'default' || item.resume === 'refused')
    const full = item.resume === 'healthy' || (restore && item.resume === 'default')
    if (observed.attempts !== Number(restore)) problems.push('Wrong number of restore attempts')
    if (observed.fullAccess !== full) problems.push('Wrong permission mode')
  }
  return problems
}
