
import { z } from 'zod'
import { apiDatetimeSchema, apiVersionSchema } from './api-fields'
import { remoteIntegrationAuthSchema } from './integration-types'
import { SEAT_PROVIDERS, seatProviderSchema, type SeatProvider } from './seats'

export const AGENT_PROFILE_ENTRIES = {
  'claude-code': ['skills', 'agents', 'commands'],
  codex: ['skills', 'prompts'],
  antigravity: ['skills'],
} as const satisfies Record<SeatProvider, readonly string[]>

export const PROFILE_PROVIDERS: readonly SeatProvider[] = SEAT_PROVIDERS.filter((provider) => AGENT_PROFILE_ENTRIES[provider].length > 0)

export function isAgentProfilePath(provider: SeatProvider, path: string): boolean {
  if (path.includes('\\') || path.includes('\0') || path.startsWith('/')) return false
  const segments = path.split('/')
  if (segments.some((segment) => !segment || segment === '..' || segment.startsWith('.'))) return false
  const entries: readonly string[] = AGENT_PROFILE_ENTRIES[provider]
  return entries.includes(segments[0]) && segments.length > 1
}

export const AGENT_PROFILE_MAX_FILE_BYTES = 1024 * 1024
export const AGENT_PROFILE_MAX_TOTAL_BYTES = 16 * 1024 * 1024
export const AGENT_PROFILE_MAX_ENTRIES = 5000

const PATH_MAX_LENGTH = 512
const SKILL_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const SLUG = /^[a-z0-9][a-z0-9-]{0,39}$/

export const agentProfileEntrySchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('file'),
    provider: seatProviderSchema,
    path: z.string().min(1).max(PATH_MAX_LENGTH),
    contentBase64: z.string(),
    executable: z.boolean().optional(),
    hash: z.string().regex(/^[0-9a-f]{64}$/),
  }).strict(),
  z.object({
    kind: z.literal('skill'),
    name: z.string().regex(SKILL_NAME),
    source: z.string().min(1).max(200),
    skillId: z.string().regex(SKILL_NAME),
  }).strict(),
  z.object({
    kind: z.literal('integration'),
    slug: z.string().regex(SLUG),
    name: z.string().trim().min(1).max(200),
    url: z.string().min(1).max(4096),
    auth: remoteIntegrationAuthSchema,
    disabledTools: z.array(z.string().min(1).max(200)).max(500).default([]),
  }).strict(),
])
export type AgentProfileEntry = z.infer<typeof agentProfileEntrySchema>
export type AgentProfileFileEntry = Extract<AgentProfileEntry, { kind: 'file' }>
export type AgentProfileSkillEntry = Extract<AgentProfileEntry, { kind: 'skill' }>
export type AgentProfileIntegrationEntry = Extract<AgentProfileEntry, { kind: 'integration' }>

export type AgentProfileKey = `file:${SeatProvider}/${string}` | `skill:${string}` | `integration:${string}`

export function agentProfileKeyOf(entry: AgentProfileEntry): AgentProfileKey {
  switch (entry.kind) {
    case 'file':
      return `file:${entry.provider}/${entry.path}`
    case 'skill':
      return `skill:${entry.name}`
    case 'integration':
      return `integration:${entry.slug}`
  }
}

const AGENT_PROFILE_KEY = /^(file:(claude-code|codex)\/.+|skill:.+|integration:.+)$/
const agentProfileKeyTextSchema = z.string().regex(AGENT_PROFILE_KEY).max(PATH_MAX_LENGTH + 24)

export function isAgentProfileKey(key: string): key is AgentProfileKey {
  return AGENT_PROFILE_KEY.test(key)
}

export const agentProfileKeySchema = agentProfileKeyTextSchema.refine(isAgentProfileKey)

export const agentProfileSchema = z.record(agentProfileKeyTextSchema, agentProfileEntrySchema)
  .refine((entries) => Object.keys(entries).length <= AGENT_PROFILE_MAX_ENTRIES, 'The agent profile has more entries than a host accepts.')
export type AgentProfile = z.infer<typeof agentProfileSchema>

export function agentProfileFrom(entries: Iterable<AgentProfileEntry>): AgentProfile {
  const profile: AgentProfile = {}
  for (const entry of entries) profile[agentProfileKeyOf(entry)] = entry
  return profile
}

export function isRetiredAgentProfileEntry(entry: AgentProfileEntry): boolean {
  return entry.kind === 'file' && (entry.path === 'CLAUDE.md' || entry.path === 'AGENTS.md')
}

export function retiredAgentProfileKeys(profile: AgentProfile): AgentProfileKey[] {
  return Object.values(profile).flatMap((entry) => (isRetiredAgentProfileEntry(entry) ? [agentProfileKeyOf(entry)] : []))
}

export function withoutRetiredEntries(profile: AgentProfile): AgentProfile {
  const retired = retiredAgentProfileKeys(profile)
  if (retired.length === 0) return profile
  const kept = { ...profile }
  for (const key of retired) delete kept[key]
  return kept
}

export function agentProfileByteLength(profile: AgentProfile): number {
  return new TextEncoder().encode(JSON.stringify(profile)).byteLength
}

export const agentProfileSourceSchema = z.enum(['computer', 'account'])
export type AgentProfileSource = z.infer<typeof agentProfileSourceSchema>

export const agentProfileSkipSchema = z.object({
  provider: seatProviderSchema.optional(),
  path: z.string().max(PATH_MAX_LENGTH),
  reason: z.enum(['file-too-large', 'profile-too-large', 'unreadable', 'kept-on-host', 'install-failed']),
}).strict()
export type AgentProfileSkip = z.infer<typeof agentProfileSkipSchema>

export const agentProfileCopySchema = z.object({
  profile: agentProfileSchema,
  skipped: z.array(agentProfileSkipSchema).max(AGENT_PROFILE_MAX_ENTRIES).default([]),
}).strict()
export type AgentProfileCopy = z.infer<typeof agentProfileCopySchema>

export const agentProfileStatusSchema = z.object({
  syncedAt: z.number().nullable(),
  source: agentProfileSourceSchema.nullable(),
  version: z.string().nullable(),
  counts: z.object({ files: z.number().int(), skills: z.number().int(), integrations: z.number().int() }),
  skipped: z.array(agentProfileSkipSchema),
})
export type AgentProfileStatus = z.infer<typeof agentProfileStatusSchema>

export const EMPTY_AGENT_PROFILE_STATUS: AgentProfileStatus = Object.freeze({ syncedAt: null, source: null, version: null, counts: { files: 0, skills: 0, integrations: 0 }, skipped: [] })


export const accountAgentProfileResponseSchema = z.object({
  version: apiVersionSchema,
  generation: z.number().int().nonnegative().meta({ description: 'It goes up when the document is deleted. A copy with an older generation is not valid.' }),
  entries: agentProfileSchema,
  updatedAt: apiDatetimeSchema.nullable(),
})
export type AccountAgentProfileResponse = z.infer<typeof accountAgentProfileResponseSchema>

export const agentProfileEntriesWriteSchema = z.object({
  set: agentProfileSchema,
  reset: z.array(agentProfileKeySchema).max(AGENT_PROFILE_MAX_ENTRIES).default([]),
}).strict()
export type AgentProfileEntriesWrite = z.input<typeof agentProfileEntriesWriteSchema>

export interface HostAgentProfileDocument {
  entries: AgentProfile
  updatedAt: number | null
}

export interface AgentProfileDocumentPatch {
  set: AgentProfile
  reset: AgentProfileKey[]
}
