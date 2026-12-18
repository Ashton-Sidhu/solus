import { sortLinkedPullRequests, type LinkedPrSort } from '@solus/client-core/linked-pr-sort'
import { prStatusBadge, REQUIRED_CHECKS_FAILING_BADGE, type PrStatusBadge } from '../../prs/lib/pr-utils'
import { prMenuTitle } from './pr-menu'
import type { PrChoice } from './sidebar-rows'

export interface PullRequestMenuRow {
  key: string
  choice: PrChoice
  title: string
  reference: string
  stateLabel: string
  badge: PrStatusBadge | null
  isSettled: boolean
}

export const linkedPrSortLabels = {
  ready: 'Merge readiness',
  blocked: 'Blocked on me',
  updated: 'Recently updated',
  number: 'PR number',
} satisfies Record<LinkedPrSort, string>

export function pullRequestMenuRows(choices: readonly PrChoice[], sort: LinkedPrSort) {
  const repositories = new Set(choices.map((choice) => choice.targetScope.toLowerCase()))
  const rows = choices.map((choice): PullRequestMenuRow => {
    const pullRequest = choice.pullRequest
    const badge = choice.requiredChecksFail && pullRequest?.state === 'open' && !pullRequest.draft
      ? REQUIRED_CHECKS_FAILING_BADGE
      : prStatusBadge(pullRequest)
    return {
      key: `${choice.targetScope}:${choice.number}`,
      choice,
      title: prMenuTitle(choice),
      reference: `${repositories.size > 1 ? (choice.targetScope.split('/').pop() ?? '') : ''}#${choice.number}`,
      stateLabel: badge?.label ?? 'Status unavailable',
      badge,
      isSettled: pullRequest?.state === 'merged' || pullRequest?.state === 'closed',
    }
  })
  return sortLinkedPullRequests(rows, sort, ({ choice }) => ({
    repository: choice.targetScope, number: choice.number,
    pullRequest: choice.pullRequest, requiredChecksFail: choice.requiredChecksFail,
  }))
}
