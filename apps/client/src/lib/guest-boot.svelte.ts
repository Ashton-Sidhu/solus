import type { GuestLink, GuestLinkResource, ShareRole } from '@solus/contracts/sharing'

export type GuestPhase =
  | 'naming'
  | 'connecting'
  | 'ready'
  | 'failed'
  | 'revoked'

export interface GuestShare {
  resource: GuestLinkResource
  role: ShareRole
}

class GuestBootState {
  phase = $state<GuestPhase>('naming')
  error = $state<string | null>(null)
  displayName = $state('')
  accountUserId = $state<string | null>(null)
  signedInAs = $state<string | null>(null)
  serverId = $state<string | null>(null)
  share = $state<GuestShare | null>(null)
  live = $state(true)
  link: GuestLink | null = null

  get revoked(): boolean {
    return this.phase === 'revoked'
  }

  fail(message: string): void {
    this.phase = 'failed'
    this.error = message
  }

  revoke(): void {
    this.phase = 'revoked'
  }
}

export const guestBoot = new GuestBootState()
