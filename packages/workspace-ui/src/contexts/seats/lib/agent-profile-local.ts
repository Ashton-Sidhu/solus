import { agentProfileSchema, isRetiredAgentProfileEntry, withoutRetiredEntries, type AgentProfile } from '@solus/contracts/agent-profile'
import type { AgentProfileChange } from '@solus/client-core/agent-profile-sync'


export const ANONYMOUS_AGENT_PROFILE = 'anonymous'

export function agentProfileStorageKey(accountKey: string): string {
  return `solus.agent-profile.v1:${accountKey}`
}

export function readStoredEntries(storage: Storage, accountKey: string): AgentProfile | null {
  const stored = storage.getItem(agentProfileStorageKey(accountKey))
  if (stored === null) return null
  try {
    const parsed = agentProfileSchema.safeParse(JSON.parse(stored))
    return parsed.success ? withoutRetiredEntries(parsed.data) : {}
  } catch {
    return {}
  }
}

export function writeStoredEntries(storage: Storage, accountKey: string, entries: AgentProfile): void {
  try {
    storage.setItem(agentProfileStorageKey(accountKey), JSON.stringify(entries))
  } catch {}
}

export function removeStoredEntries(storage: Storage, accountKey: string): void {
  try {
    storage.removeItem(agentProfileStorageKey(accountKey))
  } catch {}
}

export function applyChange(entries: AgentProfile, change: AgentProfileChange): AgentProfileChange {
  const applied: AgentProfileChange = { set: {}, reset: [] }
  for (const [key, entry] of Object.entries(change.set)) {
    if (isRetiredAgentProfileEntry(entry)) continue
    if (JSON.stringify(entries[key]) === JSON.stringify(entry)) continue
    entries[key] = structuredClone(entry)
    applied.set[key] = structuredClone(entry)
  }
  for (const key of change.reset) {
    if (!(key in entries)) continue
    delete entries[key]
    applied.reset.push(key)
  }
  return applied
}

export function isEmptyChange(change: AgentProfileChange): boolean {
  return Object.keys(change.set).length === 0 && change.reset.length === 0
}

export function mergeComputerProfile(current: AgentProfile, computer: AgentProfile): AgentProfile {
  return { ...current, ...computer }
}
