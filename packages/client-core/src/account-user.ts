import type { AccountState } from '@solus/contracts/account-types'
import type { SyncAccount } from './document-sync'


export interface AccountPerson {
  origin: string
  userId: string
  name: string | null
  email: string
}

export function isSignedOutState(state: AccountState): boolean {
  return state.kind === 'signed-out' || state.kind === 'invalid' || state.kind === 'unavailable'
}

export class AccountUser {
  private current: AccountState = { kind: 'signed-out' }
  private answered = false
  private known: AccountPerson | null = null
  private readonly listeners = new Set<() => void>()

  get state(): AccountState {
    return this.current
  }

  get hasAnswered(): boolean {
    return this.answered
  }

  get person(): AccountPerson | null {
    return this.known
  }

  get isSignedIn(): boolean {
    return this.current.kind === 'signed-in'
  }

  get isSignedOut(): boolean {
    return this.answered && isSignedOutState(this.current)
  }

  get isPaused(): boolean {
    return this.known !== null && this.current.kind !== 'signed-in'
  }

  get syncAccount(): SyncAccount | null | undefined {
    if (!this.answered) return undefined
    if (this.known) return { origin: this.known.origin, userId: this.known.userId }
    return this.current.kind === 'signed-out' ? null : undefined
  }

  follow(state: AccountState): void {
    this.current = state
    this.answered = true
    if (state.kind === 'signed-in') {
      this.known = { origin: state.consoleUrl, userId: state.identity.sub, name: state.identity.name, email: state.identity.email }
    } else if (state.kind === 'signed-out') {
      this.known = null
    }
    for (const listener of this.listeners) listener()
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
}

export const accountUser = new AccountUser()
