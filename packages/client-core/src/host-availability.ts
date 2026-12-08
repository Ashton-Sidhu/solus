import { hostAccountConnectionOf, type HostAccountState } from '@solus/contracts/host-account'
import type { RemoteAccessMode } from '@solus/contracts/host-api'

export type HostAvailability = 'local-only' | 'reachable' | 'connected'

export function hostAvailabilityOf(account: HostAccountState, remoteAccess: RemoteAccessMode): HostAvailability {
  if (hostAccountConnectionOf(account) === 'connected') return 'connected'
  return remoteAccess === 'off' ? 'local-only' : 'reachable'
}

export function isWaitingForSignIn(account: HostAccountState): boolean {
  return account.kind === 'signed-out' && hostAccountConnectionOf(account) === 'connected'
}
