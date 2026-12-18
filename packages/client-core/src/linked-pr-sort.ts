import type { PullRequest } from '@solus/contracts/providers'
import { pullRequestChains } from '@solus/contracts/pull-request-chains'
import type { IssuePrSnapshot } from '@solus/contracts/task-types'
import { hasMergeConflicts } from './pr-list-status'

export const LINKED_PR_SORTS = ['ready', 'blocked', 'updated', 'number'] as const
export type LinkedPrSort = typeof LINKED_PR_SORTS[number]

type RankStatus = Pick<PullRequest, 'state' | 'draft' | 'checksState' | 'reviewStatus'>
  & Partial<Pick<PullRequest, 'mergeStateStatus' | 'mergeable'>>

interface LinkedPr {
  repository: string
  number: number
  pullRequest?: PullRequest | IssuePrSnapshot | null
  requiredChecksFail?: boolean
}

function rank(link: LinkedPr, sort: LinkedPrSort): number {
  if (sort === 'number') return link.number
  if (sort === 'updated') return 0
  const pr: RankStatus = link.pullRequest ?? { state: 'open', draft: false }
  const checks = link.requiredChecksFail ? 'failing' : pr.checksState
  const approved = checks === 'passing' && pr.reviewStatus === 'approved'
  if (sort === 'blocked') {
    if (pr.state !== 'open') return 6
    if (hasMergeConflicts(pr)) return 0
    if (pr.reviewStatus === 'changes-requested') return 1
    if (checks === 'failing') return 2
    if (pr.draft) return 3
    return approved ? 5 : 4
  }
  if (hasMergeConflicts(pr)) return 4
  if (pr.state !== 'open') return 3
  if (pr.draft || checks !== 'passing') return 2
  return approved ? 0 : 1
}

export function sortLinkedPullRequests<T>(items: readonly T[], sort: LinkedPrSort, linkOf: (item: T) => LinkedPr) {
  const entries = items.map((item, index) => {
    const link = linkOf(item)
    const pr = link.pullRequest
    const known = pr && 'headRef' in pr
      ? { headRef: pr.headRef, baseRef: pr.baseRef, stack: pr.stack, isFork: pr.headRepo.isFork }
      : undefined
    return {
      item, link, known, index, key: `${link.repository}#${link.number}`,
      rank: rank(link, sort), updated: pr ? Date.parse(pr.updatedAt) || 0 : 0,
    }
  })
  const groups = pullRequestChains(entries).map(({ layers }) => ({
    layers,
    repository: layers[0]!.entry.link.repository,
    rank: Math.min(...layers.map(({ entry }) => entry.rank)),
    updated: Math.max(...layers.map(({ entry }) => entry.updated)),
    index: Math.min(...layers.map(({ entry }) => entry.index)),
  }))
  groups.sort((a, b) =>
    (sort === 'number' ? a.repository.localeCompare(b.repository) : 0)
    || a.rank - b.rank || b.updated - a.updated || a.index - b.index)
  return { canSort: groups.length > 1, items: groups.flatMap(({ layers }) => layers.map(({ entry }) => entry.item)) }
}
