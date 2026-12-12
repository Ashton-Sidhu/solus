import type { PullRequest } from './providers'

const HOST_MERGEABLE_STATUSES = new Set(['clean', 'has_hooks', 'unstable'])

export function hostCanMerge(detail: Pick<PullRequest, 'mergeable' | 'mergeStateStatus'>): boolean {
  return (
    detail.mergeable === true &&
    detail.mergeStateStatus !== null &&
    HOST_MERGEABLE_STATUSES.has(detail.mergeStateStatus)
  )
}

export function belongsToStack(detail: Pick<PullRequest, 'number' | 'stack'> & { fullStack?: { layers: Array<{ number: number }> } | null }): boolean {
  return detail.stack !== null && (!!detail.stack || detail.fullStack?.layers.some((layer) => layer.number === detail.number) === true)
}

export function viewerMayMerge(detail: Pick<PullRequest, 'number' | 'stack' | 'mergeQueue' | 'capabilities' | 'viewerPermissions'>): boolean {
  return (
    !detail.mergeQueue?.required && !detail.mergeQueue?.entry &&
    !belongsToStack(detail) && detail.capabilities.actions.includes('merge') &&
    detail.viewerPermissions.actions.includes('merge') &&
    detail.capabilities.mergeMethods.length > 0
  )
}

export function queueAction(detail: PullRequest): 'enqueue' | 'dequeue' | null {
  if (detail.state !== 'open' || !detail.headSha || !detail.mergeQueue ||
    !detail.capabilities.actions.includes('merge') || !detail.viewerPermissions.actions.includes('merge')) return null
  if (detail.mergeQueue.entry) return 'dequeue'
  return detail.mergeQueue.required && !detail.draft && !detail.autoMergeEnabled && !belongsToStack(detail) && hostCanMerge(detail)
    ? 'enqueue' : null
}

export function viewerMayApprove(detail: PullRequest): boolean {
  return !!detail.viewerApproval && !!detail.viewer && !!detail.author && !!detail.headSha &&
    detail.state === 'open' && !detail.draft && detail.author.toLowerCase() !== detail.viewer.toLowerCase() &&
    detail.capabilities.reviewVerdicts.includes('approve') && detail.viewerPermissions.reviewVerdicts.includes('approve')
}
