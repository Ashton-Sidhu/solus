import { hostReadinessCopy, isWaitingForHost, type HostReadinessAction, type HostReadinessState } from '@solus/client-core/host-readiness'

export type HostNoticeResource = 'preview' | 'review' | 'terminal'

export interface HostConnectionNotice {
  title: string
  detail: string
  isWaiting: boolean
  action: HostReadinessAction | null
}

export function hostConnectionNotice(
  state: HostReadinessState,
  hostLabel: string,
  resource: HostNoticeResource,
  now = Date.now(),
): HostConnectionNotice | null {
  if (state.readiness === 'ready') return null
  const copy = hostReadinessCopy(state, hostLabel, now)
  const isWaiting = isWaitingForHost(state.readiness)
  return {
    title: copy.headline,
    detail: copy.detail ?? (state.readiness === 'gone'
      ? `The ${resource} is not available.`
      : `The ${resource} loads when ${hostLabel} is ready.`),
    isWaiting,
    action: isWaiting ? null : copy.action,
  }
}
