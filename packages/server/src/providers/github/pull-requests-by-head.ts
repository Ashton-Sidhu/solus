import type { RepoRef } from '@solus/contracts/providers'
import type { PullRequestHead } from '@solus/contracts/repository-key'
import { HostBatches } from './host-batches'
import type { GitHubClient } from './octokit'
import { NEEDS_REVIEW_FIELDS, type GqlNeedsReviewPullRequest } from './pull-request-rows'

const PER_NAME = 50

type Rows = { nodes: Array<GqlNeedsReviewPullRequest | null> }

interface BranchLookup {
  alias: string
  branch: string
}

const pullRequestsByName = new HostBatches<Rows, BranchLookup>({
  operation: 'PrSyncByHead',
  perDocument: 20,
  field: ({ alias, branch }) => `${alias}: pullRequests(headRefName: ${JSON.stringify(branch)}, first: ${PER_NAME}, orderBy: { field: CREATED_AT, direction: DESC }) {
        nodes { ...NeedsReviewFields }
      }`,
  fragments: NEEDS_REVIEW_FIELDS,
})

export async function readPullRequestsByHead(
  client: GitHubClient,
  repo: RepoRef,
  heads: readonly PullRequestHead[],
): Promise<Map<string, GqlNeedsReviewPullRequest[]>> {
  const names = [...new Set(heads.map((head) => head.branch))]
  const lookups = names.map((branch, index) => ({ alias: `h${index}`, branch }))
  const rows = await pullRequestsByName.read(client, repo, lookups)
  const byName = new Map(lookups.map(({ alias, branch }) => [branch, (rows[alias]?.nodes ?? []).flatMap((node) => node ? [node] : [])]))
  return new Map(heads.map((head) => [head.key, byName.get(head.branch) ?? []]))
}
