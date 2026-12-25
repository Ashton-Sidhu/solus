import type { GuestLinkResource } from '@solus/contracts/sharing'

export type GuestPhase =
  | 'naming'
  | 'connecting'
  | 'ready'
  | 'failed'
  | 'revoked'

export interface GuestShare {
  resource: GuestLinkResource
}

class GuestBootState {
  phase = $state<GuestPhase>('naming')
  error = $state<string | null>(null)
  displayName = $state('')
  signedInAs = $state<string | null>(null)
  live = $state(true)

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
