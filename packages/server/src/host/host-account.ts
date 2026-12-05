import type { HostAccountState } from '@solus/contracts/host-account'
import type { HostOwnerIdentity } from '@solus/contracts/uplink'

const SIGNED_OUT: HostAccountState = { kind: 'signed-out' }

class HostAccountStore {
  private state: HostAccountState = SIGNED_OUT
  private heldAccountId: string | null = null
  private identity: HostOwnerIdentity | null = null
  private readonly listeners = new Set<(state: HostAccountState, previous: HostAccountState) => void>()

  current(): HostAccountState {
    return this.state
  }

  accountId(): string | null {
    return this.state.kind === 'signed-in' ? this.state.accountId : null
  }

  onChanged(listener: (state: HostAccountState, previous: HostAccountState) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  delegationHeld(accountId: string | null): void {
    this.heldAccountId = accountId
    this.settle()
  }

  identityKnown(identity: HostOwnerIdentity): void {
    this.identity = identity
    this.settle()
  }

  private settle(): void {
    const next = this.stateFor(this.heldAccountId)
    if (JSON.stringify(next) === JSON.stringify(this.state)) return
    const previous = this.state
    this.state = next
    for (const listener of this.listeners) listener(next, previous)
  }

  private stateFor(accountId: string | null): HostAccountState {
    if (!accountId) return SIGNED_OUT
    const state: HostAccountState = { kind: 'signed-in', accountId }
    if (this.identity?.userId !== accountId) return state
    if (this.identity.name) state.displayName = this.identity.name
    if (this.identity.email) state.email = this.identity.email
    return state
  }
}

export const hostAccount = new HostAccountStore()
