import { z } from 'zod'
import {
  agentProfileSchema,
  agentProfileEntrySchema,
  agentProfileKeyOf,
  type AgentProfile,
  type AgentProfileEntry,
  type AgentProfileKey,
  withoutRetiredEntries,
} from '@solus/contracts/agent-profile'
import {
  syncAccountKey,
  type SyncAccount,
} from '@solus/client-core/document-sync'
import type { AgentProfileChange } from '@solus/client-core/agent-profile-sync'
import { Listeners } from '../../lib/listeners'
import type { KeyValueStore } from '../../platform/ports'


const profileKey = (accountKey: string) => `solus.agent-profile.v1:${accountKey}`

const storedSchema = z.object({ entries: agentProfileSchema })

const storedJsonSchema = z.string().transform((text, context) => {
  try {
    return JSON.parse(text)
  } catch {
    context.addIssue({ code: 'custom', message: 'not JSON' })
    return z.NEVER
  }
}).pipe(storedSchema)

export type AgentProfileSetOutcome = 'saved' | 'invalid'

export class AgentProfileLocalStore {
  readonly changes = new Listeners()
  private accountKey = syncAccountKey(null)
  private stored: AgentProfile
  private readonly localChangeListeners = new Set<(change: AgentProfileChange) => void>()

  constructor(private readonly storage: KeyValueStore) {
    this.stored = this.load(this.accountKey) ?? {}
  }


  entries = (): AgentProfile => this.stored

  document(): AgentProfile {
    return structuredClone(this.stored)
  }

  onLocalChange(listener: (change: AgentProfileChange) => void): () => void {
    this.localChangeListeners.add(listener)
    return () => { this.localChangeListeners.delete(listener) }
  }


  get isSignedIn(): boolean {
    return this.accountKey !== syncAccountKey(null)
  }

  setAccount(account: SyncAccount | null): void {
    const accountKey = syncAccountKey(account)
    if (accountKey === this.accountKey) return
    const anonymous = this.load(syncAccountKey(null)) ?? {}
    this.accountKey = accountKey
    const stored = this.load(accountKey)
    this.stored = stored ?? (account ? anonymous : {})
    if (!stored) this.save()
    this.changes.notify()
  }

  adoptHostCopy(entries: AgentProfile): void {
    if (this.isSignedIn) return
    this.stored = withoutRetiredEntries(structuredClone(entries))
    this.save()
    this.changes.notify()
  }


  setEntry(entry: AgentProfileEntry | readonly AgentProfileEntry[]): AgentProfileSetOutcome {
    const set: AgentProfile = {}
    for (const candidate of Array.isArray(entry) ? entry : [entry]) {
      const parsed = agentProfileEntrySchema.safeParse(candidate)
      if (!parsed.success) return 'invalid'
      set[agentProfileKeyOf(parsed.data)] = parsed.data
    }
    const next = { ...this.stored, ...set }
    if (!agentProfileSchema.safeParse(next).success) return 'invalid'
    this.stored = next
    this.save()
    this.changes.notify()
    for (const listener of this.localChangeListeners) listener({ set: structuredClone(set), reset: [] })
    return 'saved'
  }

  removeKeys(keys: readonly AgentProfileKey[]): void {
    const reset = keys.filter((key) => Object.hasOwn(this.stored, key))
    if (reset.length === 0) return
    const next = { ...this.stored }
    for (const key of reset) delete next[key]
    this.stored = next
    this.save()
    this.changes.notify()
    for (const listener of this.localChangeListeners) listener({ set: {}, reset })
  }

  applyRemote(change: AgentProfileChange): void {
    const next = { ...this.stored, ...withoutRetiredEntries(structuredClone(change.set)) }
    for (const key of change.reset) delete next[key]
    this.stored = next
    this.save()
    this.changes.notify()
  }


  private load(accountKey: string): AgentProfile | null {
    const raw = this.storage.getItem(profileKey(accountKey))
    if (!raw) return null
    const parsed = storedJsonSchema.safeParse(raw)
    return parsed.success ? withoutRetiredEntries(parsed.data.entries) : {}
  }

  private save(): void {
    this.storage.setItem(profileKey(this.accountKey), JSON.stringify({ entries: this.stored }))
  }
}
