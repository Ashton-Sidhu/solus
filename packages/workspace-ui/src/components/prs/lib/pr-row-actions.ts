


import type { PullRequest as PullRequestFacts } from '@solus/contracts/providers'
import type { PullRequest } from '../../../contexts/prs/pull-request.svelte'
import { toasts } from '../../../lib/toasts'
import { MERGE_METHOD_OPTIONS, defaultMergeMethod } from '../../pr-review/lib/merge-method'

export type PrRowActionKind = 'merge' | 'close' | 'reopen' | 'ready'

export interface PrRowAction {
  kind: PrRowActionKind
  label: string
  menuLabel: string
  key: string
  disabledReason?: string
}

const ROW_ACTIONS = {
  merge: { label: 'Merge', menuLabel: 'Merge pull request…', key: 'M' },
  close: { label: 'Close', menuLabel: 'Close pull request', key: 'C' },
  reopen: { label: 'Reopen', menuLabel: 'Reopen pull request', key: 'O' },
  ready: { label: 'Ready', menuLabel: 'Mark ready for review', key: 'R' },
} satisfies Record<PrRowActionKind, Omit<PrRowAction, 'kind'>>

type RowFacts = Pick<PullRequestFacts, 'state' | 'draft' | 'viewerPermissions' | 'capabilities' | 'stack' | 'mergeQueue'>

const STACKED_MERGE_REASON = 'Open this pull request to merge its stack'

export function prRowActions(pr: RowFacts): PrRowAction[] {
  const kinds: PrRowActionKind[] =
    pr.state === 'closed' ? ['reopen']
      : pr.state === 'open' ? [pr.draft ? 'ready' : 'merge', 'close']
        : []
  return kinds
    .filter((kind) => pr.viewerPermissions.actions.includes(kind))
    .filter((kind) => kind !== 'merge' || (!pr.mergeQueue?.required && !pr.mergeQueue?.entry && pr.capabilities.mergeMethods.length > 0))
    .map((kind) => {
      const action: PrRowAction = { kind, ...ROW_ACTIONS[kind] }
      if (kind === 'merge' && pr.stack) action.disabledReason = STACKED_MERGE_REASON
      return action
    })
}

export function prRowActionForKey(
  event: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'altKey' | 'metaKey' | 'ctrlKey'>,
  actions: PrRowAction[],
): PrRowActionKind | null {
  if (!event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return null
  return actions.find((action) => action.key === event.key.toUpperCase())?.kind ?? null
}

export interface PrMergeConfirmation {
  title: string
  description: string
  confirmLabel: string
}

export function prMergeConfirmation(
  pr: Pick<PullRequestFacts, 'number' | 'title' | 'baseRef' | 'capabilities'>,
): PrMergeConfirmation {
  const method = defaultMergeMethod(pr.capabilities)
  const option = MERGE_METHOD_OPTIONS.find((candidate) => candidate.value === method)
  return {
    title: `Merge #${pr.number}?`,
    description: `“${pr.title}” lands on ${pr.baseRef}. ${option?.hint ?? ''}`.trim(),
    confirmLabel: option?.action ?? 'Merge pull request',
  }
}

export async function runPrRowAction(pullRequest: PullRequest, kind: PrRowActionKind): Promise<void> {
  try {
    if (kind === 'merge') await pullRequest.merge(defaultMergeMethod(pullRequest.capabilities))
    else await pullRequest.updateLifecycle(kind, pullRequest.headSha)
  } catch (error) {
    toasts.error(kind === 'merge' ? "Couldn't merge the pull request" : "Couldn't update the pull request", {
      description: error instanceof Error ? error.message : String(error),
    })
  }
}
