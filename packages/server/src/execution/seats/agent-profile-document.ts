import {
  AGENT_PROFILE_MAX_TOTAL_BYTES,
  agentProfileByteLength,
  agentProfileEntrySchema,
  agentProfileKeyOf,
  agentProfileKeySchema,
  isRetiredAgentProfileEntry,
  type AgentProfile,
  type AgentProfileDocumentPatch,
  type HostAgentProfileDocument,
} from '@solus/contracts/agent-profile'
import { LOCAL_ORGANIZATION_ID } from '../../host/machine-kind'
import { createLogger } from '../../logger'
import { requireActingScope } from '../../connection-credentials/acting-scope'
import { readPersonalDocument, writePersonalDocument } from '../../data/personal-documents/personal-documents'

const log = createLogger('seats', 'agent-profile-document.ts')


const SCOPE = LOCAL_ORGANIZATION_ID

function actingPersonKey(): string {
  const { personKey } = requireActingScope("a person's agent profile")
  if (personKey === null) throw new Error('Only a person has an agent profile.')
  return personKey
}

interface KnownEntries {
  entries: AgentProfile
  ignored: string[]
}

function knownEntries(sent: AgentProfile): KnownEntries {
  const entries: AgentProfile = {}
  const ignored: string[] = []
  for (const [key, value] of Object.entries(sent)) {
    const entry = agentProfileEntrySchema.safeParse(value)
    if (agentProfileKeySchema.safeParse(key).success && entry.success && agentProfileKeyOf(entry.data) === key && !isRetiredAgentProfileEntry(entry.data)) entries[key] = entry.data
    else ignored.push(key)
  }
  return { entries, ignored }
}

async function documentOf(personKey: string): Promise<HostAgentProfileDocument> {
  const row = await readPersonalDocument(SCOPE, personKey, 'agent-profile')
  if (!row) return { entries: {}, updatedAt: null }
  try {
    return { entries: knownEntries(JSON.parse(row.content)).entries, updatedAt: row.updatedAt }
  } catch {
    return { entries: {}, updatedAt: row.updatedAt }
  }
}

export function actingAgentProfileDocument(): Promise<HostAgentProfileDocument> {
  return documentOf(actingPersonKey())
}

export async function patchActingAgentProfileDocument(change: AgentProfileDocumentPatch | undefined): Promise<HostAgentProfileDocument> {
  const personKey = actingPersonKey()
  const current = await documentOf(personKey)
  const { entries: set, ignored } = knownEntries(change?.set ?? {})
  const entries = { ...current.entries }
  for (const key of change?.reset ?? []) delete entries[key]
  Object.assign(entries, set)
  if (agentProfileByteLength(entries) > AGENT_PROFILE_MAX_TOTAL_BYTES) throw new Error('Your agent profile is larger than a host keeps. Remove an entry first.')
  if (ignored.length) log.info('agent_profile_document_entries_ignored', { keys: ignored.sort() })
  const updatedAt = Date.now()
  await writePersonalDocument(SCOPE, { personKey, kind: 'agent-profile', content: JSON.stringify(entries), accountRevision: null, updatedAt })
  return { entries, updatedAt }
}
