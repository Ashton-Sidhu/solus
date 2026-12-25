import type { PullRequest } from '@solus/contracts/providers'

export const MERGE_QUEUE_FIELDS = 'isMergeQueueEnabled isInMergeQueue mergeQueueEntry { position state }'

export interface GithubQueueFields {
  isMergeQueueEnabled: boolean
  isInMergeQueue: boolean
  mergeQueueEntry?: { position: number; state: string } | null
}

export function mergeQueueOf(pr: GithubQueueFields): PullRequest['mergeQueue'] {
  if (pr.isMergeQueueEnabled === undefined) return undefined
  return {
    required: pr.isMergeQueueEnabled,
    entry: pr.isInMergeQueue ? pr.mergeQueueEntry ?? { position: null, state: null } : null,
  }
}
