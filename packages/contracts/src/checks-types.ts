


export type CheckConclusion =
  | 'success'
  | 'failure'
  | 'neutral'
  | 'cancelled'
  | 'timed_out'
  | 'action_required'
  | 'skipped'
  | 'stale'

export interface CheckItem {
  id: string
  name: string
  description?: string
  conclusion: CheckConclusion | null
  inFlight: boolean
  detailsUrl: string | null
  appName: string | null
  startedAt: string | null
  completedAt: string | null
}

export type PrChecksState = 'pending' | 'passing' | 'failing' | 'none'

export interface PrChecksSummary {
  state: PrChecksState
  required: CheckItem[]
  optional: CheckItem[]
  headSha: string
  inFlight: boolean
}

const PASSING_CONCLUSIONS = new Set<CheckConclusion>(['success', 'neutral', 'skipped'])

export function combinedChecksState(summary: PrChecksSummary): PrChecksState {
  const checks = [...summary.required, ...summary.optional]
  if (checks.length === 0) return 'none'
  if (checks.some((check) => !check.inFlight && (!check.conclusion || !PASSING_CONCLUSIONS.has(check.conclusion)))) return 'failing'
  if (checks.some((check) => check.inFlight)) return 'pending'
  return 'passing'
}
