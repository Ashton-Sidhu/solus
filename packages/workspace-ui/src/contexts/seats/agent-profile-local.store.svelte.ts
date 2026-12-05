import { agentProfileFrom, type AgentProfile, type AgentProfileEntry, type AgentProfileKey } from '@solus/contracts/agent-profile'
import { agentProfileChangeBetween, type AgentProfileChange } from '@solus/client-core/agent-profile-sync'
import {
  ANONYMOUS_AGENT_PROFILE,
  applyChange,
  isEmptyChange,
  readStoredEntries,
  removeStoredEntries,
  writeStoredEntries,
} from './lib/agent-profile-local'

export class AgentProfileLocalStore {
  entries = $state<AgentProfile>({})
  accountKey = $state(ANONYMOUS_AGENT_PROFILE)
  private readonly listeners = new Set<(change: AgentProfileChange) => void>()

  constructor(private readonly storage: Storage = localStorage) {
    this.entries = readStoredEntries(storage, ANONYMOUS_AGENT_PROFILE) ?? {}
  }

  get storedEntries(): AgentProfile {
    return $state.snapshot(this.entries)
  }

  get isSignedIn(): boolean {
    return this.accountKey !== ANONYMOUS_AGENT_PROFILE
  }

  adoptHostCopy(entries: AgentProfile): void {
    if (this.isSignedIn) return
    applyChange(this.entries, agentProfileChangeBetween(this.storedEntries, entries))
    this.persist()
  }

  get entryCount(): number {
    return Object.keys(this.entries).length
  }

  onLocalChange(listener: (change: AgentProfileChange) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  applyRemote(change: AgentProfileChange): void {
    applyChange(this.entries, change)
    this.persist()
  }

  replaceAll(entries: AgentProfile): void {
    this.emit(applyChange(this.entries, agentProfileChangeBetween(this.storedEntries, entries)))
  }

  setEntry(...entries: AgentProfileEntry[]): void {
    this.emit(applyChange(this.entries, { set: agentProfileFrom(entries), reset: [] }))
  }

  removeKey(...keys: AgentProfileKey[]): void {
    this.emit(applyChange(this.entries, { set: {}, reset: keys }))
  }

  setAccount(accountKey: string | null): void {
    const next = accountKey ?? ANONYMOUS_AGENT_PROFILE
    if (next === this.accountKey) return
    let entries = readStoredEntries(this.storage, next)
    if (!entries) {
      entries = readStoredEntries(this.storage, ANONYMOUS_AGENT_PROFILE) ?? {}
      writeStoredEntries(this.storage, next, entries)
    }
    this.accountKey = next
    applyChange(this.entries, agentProfileChangeBetween(this.storedEntries, entries))
  }

  removeProfile(accountKey: string): void {
    if (accountKey === ANONYMOUS_AGENT_PROFILE) return
    if (accountKey === this.accountKey) this.setAccount(null)
    removeStoredEntries(this.storage, accountKey)
  }

  private emit(change: AgentProfileChange): void {
    this.persist()
    if (isEmptyChange(change)) return
    for (const listener of this.listeners) listener(change)
  }

  private persist(): void {
    writeStoredEntries(this.storage, this.accountKey, this.storedEntries)
  }
}

export const agentProfileLocalStore = new AgentProfileLocalStore()
