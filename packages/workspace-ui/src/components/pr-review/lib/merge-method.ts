import type { PrReviewCapabilities } from '@solus/contracts/providers'
import type { MergeMethod } from '@solus/contracts/types'


export interface MergeMethodOption {
  value: MergeMethod
  action: string
  label: string
  hint: string
}

export const MERGE_METHOD_OPTIONS: MergeMethodOption[] = [
  {
    value: 'merge',
    action: 'Merge pull request',
    label: 'Merge commit',
    hint: 'Keep every commit, plus a merge commit.',
  },
  {
    value: 'squash',
    action: 'Squash and merge',
    label: 'Squash',
    hint: 'Combine everything into one commit.',
  },
  {
    value: 'rebase',
    action: 'Rebase and merge',
    label: 'Rebase',
    hint: 'Replay each commit onto the base branch.',
  },
]

export function defaultMergeMethod(
  capabilities: Pick<PrReviewCapabilities, 'mergeMethods' | 'defaultMergeMethod'>,
): MergeMethod {
  return capabilities.defaultMergeMethod ?? capabilities.mergeMethods[0] ?? 'merge'
}
