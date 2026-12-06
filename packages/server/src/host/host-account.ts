import type { HostAccountOrganization, HostAccountState } from '@solus/contracts/host-account'
import type { HostOwnerIdentity } from '@solus/contracts/uplink'

const SIGNED_OUT: HostAccountState = { kind: 'signed-out' }

export interface HeldAccount {
  accountId: string
  organizationIds: string[]
}

class HostAccountStore {
  private state: HostAccountState = SIGNED_OUT
  private held: HeldAccount | null = null
  private identity: HostOwnerIdentity | null = null
  private organizationNames = new Map<string, string>()
  private readonly listeners = new Set<(state: HostAccountState, previous: HostAccountState) => void>()

  current(): HostAccountState {
    return this.state
  }

  accountId(): string | null {
    return this.state.kind === 'signed-in' ? this.state.accountId : null
  }

  organizationIds(): string[] {
    return this.state.kind === 'signed-in' ? this.state.organizations.map((entry) => entry.organizationId) : []
  }

  onChanged(listener: (state: HostAccountState, previous: HostAccountState) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  delegationHeld(held: HeldAccount | null): void {
    this.held = held
    this.settle()
  }

  identityKnown(identity: HostOwnerIdentity): void {
    this.identity = identity
    this.settle()
  }

  organizationNamesKnown(names: ReadonlyMap<string, string>): void {
    this.organizationNames = new Map(names)
    this.settle()
  }

  private settle(): void {
    const next = this.stateFor(this.held)
    if (JSON.stringify(next) === JSON.stringify(this.state)) return
    const previous = this.state
    this.state = next
    for (const listener of this.listeners) listener(next, previous)
  }

  private stateFor(held: HeldAccount | null): HostAccountState {
    if (!held) return SIGNED_OUT
    const organizations = [...new Set(held.organizationIds)].sort().map((organizationId): HostAccountOrganization => {
      const name = this.organizationNames.get(organizationId)
      return name ? { organizationId, name } : { organizationId }
    })
    const state: HostAccountState = { kind: 'signed-in', accountId: held.accountId, organizations }
    if (this.identity?.userId !== held.accountId) return state
    if (this.identity.name) state.displayName = this.identity.name
    if (this.identity.email) state.email = this.identity.email
    return state
  }
}

export const hostAccount = new HostAccountStore()
