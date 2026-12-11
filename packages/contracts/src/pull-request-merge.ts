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

export function viewerMayMerge(detail: Pick<PullRequest, 'number' | 'stack' | 'capabilities' | 'viewerPermissions'>): boolean {
  return (
    !belongsToStack(detail) && detail.capabilities.actions.includes('merge') &&
    detail.viewerPermissions.actions.includes('merge') &&
    detail.capabilities.mergeMethods.length > 0
  )
}
