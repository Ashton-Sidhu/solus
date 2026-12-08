import type { HostAccountConnection, HostAccountOrganization, HostAccountState } from '@solus/contracts/host-account'
import type { HostDelegation } from '@solus/contracts/uplink'
import { cloudOrganizationId } from './machine-kind'

const SIGNED_OUT: HostAccountState = { kind: 'signed-out', connection: 'unasked' }

export interface AccountRemoval {
  userId: string
  organizationIds: string[]
  left: boolean
}

class Account {
  private people = new Map<string, HostDelegation>()
  private state: HostAccountState = SIGNED_OUT
  private isKnown = false
  private connection: HostAccountConnection = 'unasked'
  private readonly listeners = new Set<(state: HostAccountState, previous: HostAccountState | null) => void>()
  private readonly removalListeners = new Set<(removal: AccountRemoval) => void>()

  current(): HostAccountState {
    return this.state
  }

  connectionAnswer(): HostAccountConnection {
    return this.connection
  }

  setConnection(connection: HostAccountConnection): void {
    if (connection === this.connection) return
    this.connection = connection
    this.settle([])
  }

  accountId(): string | null {
    return this.state.kind === 'signed-in' ? this.state.accountId : null
  }

  person(userId: string): HostDelegation | null {
    return this.people.get(userId) ?? null
  }

  everyone(): HostDelegation[] {
    return [...this.people.values()]
  }

  organizationsOf(userId: string): string[] {
    return this.people.get(userId)?.organizations.map((entry) => entry.organizationId) ?? []
  }

  onChanged(listener: (state: HostAccountState, previous: HostAccountState | null) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  onRemoved(listener: (removal: AccountRemoval) => void): () => void {
    this.removalListeners.add(listener)
    return () => { this.removalListeners.delete(listener) }
  }

  replaceAll(people: HostDelegation[]): void {
    const next = new Map(people.filter(actsHere).map((person) => [person.userId, onThisMachine(person)]))
    const removals = [...this.people.values()].flatMap((before) => removalOf(before, next.get(before.userId) ?? null))
    this.people = next
    this.settle(removals)
  }

  set(person: HostDelegation): void {
    if (!actsHere(person)) return
    const before = this.people.get(person.userId) ?? null
    const next = onThisMachine(person)
    this.people.set(person.userId, next)
    this.settle(before ? removalOf(before, next) : [])
  }

  remove(userId: string): void {
    const before = this.people.get(userId)
    if (!before) return
    this.people.delete(userId)
    this.settle(removalOf(before, null))
  }

  removeOrganization(userId: string, organizationId: string): void {
    const before = this.people.get(userId)
    if (!before || !before.organizations.some((entry) => entry.organizationId === organizationId)) return
    const next = { ...before, organizations: before.organizations.filter((entry) => entry.organizationId !== organizationId) }
    if (actsHere(next)) this.people.set(userId, next)
    else this.people.delete(userId)
    this.settle(removalOf(before, actsHere(next) ? next : null))
  }

  private settle(removals: AccountRemoval[]): void {
    for (const removal of removals) for (const listener of this.removalListeners) listener(removal)
    const next = this.ownerState()
    if (this.isKnown && JSON.stringify(next) === JSON.stringify(this.state)) return
    const previous = this.isKnown ? this.state : null
    this.isKnown = true
    this.state = next
    for (const listener of this.listeners) listener(next, previous)
  }

  private ownerState(): HostAccountState {
    if (cloudOrganizationId()) return SIGNED_OUT
    const owner = this.people.values().next().value
    if (!owner) return { kind: 'signed-out', connection: this.connection }
    const organizations = [...owner.organizations]
      .sort((left, right) => left.organizationId.localeCompare(right.organizationId))
      .map(({ organizationId, name }): HostAccountOrganization => name ? { organizationId, name } : { organizationId })
    const state: HostAccountState = { kind: 'signed-in', accountId: owner.userId, organizations, connection: this.connection }
    if (owner.displayName) state.displayName = owner.displayName
    if (owner.email) state.email = owner.email
    return state
  }
}

function actsHere(person: HostDelegation): boolean {
  const organizationId = cloudOrganizationId()
  return !organizationId || person.organizations.some((entry) => entry.organizationId === organizationId)
}

function onThisMachine(person: HostDelegation): HostDelegation {
  const organizationId = cloudOrganizationId()
  return organizationId ? { ...person, organizations: person.organizations.filter((entry) => entry.organizationId === organizationId) } : person
}

function removalOf(before: HostDelegation, after: HostDelegation | null): AccountRemoval[] {
  const kept = new Set(after?.organizations.map((entry) => entry.organizationId) ?? [])
  const organizationIds = before.organizations.map((entry) => entry.organizationId).filter((organizationId) => !kept.has(organizationId))
  return after && organizationIds.length === 0 ? [] : [{ userId: before.userId, organizationIds, left: after === null }]
}

export const account = new Account()
