import { combinedChecksState, type CheckConclusion, type CheckItem, type PrChecksState, type PrChecksSummary } from '@solus/contracts/checks-types'

export type ChecksDisplayState = PrChecksState | 'unavailable'

export interface ChecksPresentation {
  state: ChecksDisplayState
  label: string
  tooltip: string
  stale: boolean
}

export function checksPresentation(
  summary: PrChecksSummary | undefined,
  currentHeadSha: string | null | undefined,
  loadFailed: boolean,
): ChecksPresentation {
  if (loadFailed) {
    return {
      state: 'unavailable',
      label: 'Checks unavailable',
      tooltip: 'Checks could not be refreshed. The last known result is not being asserted.',
      stale: false,
    }
  }
  if (!summary) {
    return {
      state: 'pending',
      label: 'Checking',
      tooltip: 'Looking up checks for this pull request.',
      stale: false,
    }
  }

  const stale = !!currentHeadSha && summary.headSha !== currentHeadSha
  const state = stale ? 'pending' : combinedChecksState(summary)
  return {
    state,
    label: stale ? 'Checking' : stateLabel(state),
    tooltip: `${stale ? 'Head changed; looking up current checks. ' : ''}${checksCounts(summary)}`,
    stale,
  }
}

export function checksCounts(summary: PrChecksSummary): string {
  const optionalFailing = summary.optional.filter(isFailing).length
  const base = `${summary.required.length} required · ${summary.optional.length} optional`
  return optionalFailing > 0
    ? `${base}; ${optionalFailing} optional failing`
    : base
}

export function checkResultLabel(item: CheckItem): string {
  if (item.inFlight) return 'Running'
  return conclusionLabel(item.conclusion)
}

export function checkDuration(item: CheckItem): string | null {
  if (!item.startedAt || !item.completedAt) return null
  const ms = new Date(item.completedAt).getTime() - new Date(item.startedAt).getTime()
  if (!Number.isFinite(ms) || ms <= 0) return null
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  return rest === 0 ? `${minutes}m` : `${minutes}m ${rest}s`
}

export function orderedChecks(summary: PrChecksSummary | undefined): CheckItem[] {
  if (!summary) return []
  return [...summary.required, ...summary.optional].sort(
    (a, b) => severityRank(a) - severityRank(b),
  )
}

function severityRank(item: CheckItem): number {
  if (isFailing(item)) return 0
  return item.inFlight ? 1 : 2
}

export function isFailing(item: CheckItem): boolean {
  return !item.inFlight && !!item.conclusion && !['success', 'neutral', 'skipped'].includes(item.conclusion)
}

function stateLabel(state: PrChecksState): string {
  switch (state) {
    case 'pending': return 'Running'
    case 'passing': return 'Passing'
    case 'failing': return 'Failing'
    case 'none': return 'No checks'
  }
}

function conclusionLabel(conclusion: CheckConclusion | null): string {
  if (!conclusion) return 'No result'
  switch (conclusion) {
    case 'success': return 'Passed'
    case 'failure': return 'Failed'
    case 'neutral': return 'Neutral'
    case 'cancelled': return 'Cancelled'
    case 'timed_out': return 'Timed out'
    case 'action_required': return 'Action required'
    case 'skipped': return 'Skipped'
    case 'stale': return 'Stale'
  }
}
