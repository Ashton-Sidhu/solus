import {
  AGENT_PROFILE_ENTRIES,
  agentProfileEntrySchema,
  agentProfileKeyOf,
  type AgentProfile,
  type AgentProfileFileEntry,
  type AgentProfileIntegrationEntry,
  type AgentProfileKey,
  type AgentProfileSkillEntry,
  PROFILE_PROVIDERS,
} from '@solus/contracts/agent-profile'
import { integrationSlug, type Integration, type IntegrationAuth, type IntegrationConnection } from '@solus/contracts/integration-types'
import type { SeatProvider } from '@solus/contracts/seats'
import type { AgentId, AgentMetadata, RemoteSkill } from '@solus/contracts/types'
import type { AgentProfileConflict } from '@solus/client-core/agent-profile-sync'
import { IntegrationLabels } from '../../lib/integration-labels'


const PROVIDER_LABELS = { 'claude-code': 'Claude Code', codex: 'Codex', antigravity: 'Google Antigravity' } as const satisfies Record<SeatProvider, string>

export function providerLabel(provider: SeatProvider): string {
  return PROVIDER_LABELS[provider]
}

function writtenSkillName(entry: AgentProfileFileEntry): string | null {
  const [folder, name] = entry.path.split('/')
  return folder === 'skills' && name ? name : null
}

export interface FileGroup {
  provider: SeatProvider
  files: AgentProfileFileEntry[]
}

export interface WrittenSkill {
  name: string
  providers: SeatProvider[]
  keys: AgentProfileKey[]
  fileCount: number
}

export interface AgentProfileSections {
  files: FileGroup[]
  registrySkills: AgentProfileSkillEntry[]
  writtenSkills: WrittenSkill[]
  integrations: AgentProfileIntegrationEntry[]
}


const FILE_PROVIDERS = PROFILE_PROVIDERS.filter((provider) => AGENT_PROFILE_ENTRIES[provider].some((entry) => entry !== 'skills'))

export function sectionsOf(entries: AgentProfile): AgentProfileSections {
  const files: FileGroup[] = FILE_PROVIDERS.map((provider) => ({ provider, files: [] }))
  const registrySkills: AgentProfileSkillEntry[] = []
  const writtenSkills = new Map<string, WrittenSkill>()
  const integrations: AgentProfileIntegrationEntry[] = []
  for (const entry of Object.values(entries)) {
    if (entry.kind === 'skill') registrySkills.push(entry)
    else if (entry.kind === 'integration') integrations.push(entry)
    else {
      const skillName = writtenSkillName(entry)
      if (skillName !== null) {
        const skill = writtenSkills.get(skillName) ?? { name: skillName, providers: [], keys: [], fileCount: 0 }
        if (!skill.providers.includes(entry.provider)) skill.providers.push(entry.provider)
        skill.keys.push(agentProfileKeyOf(entry))
        skill.fileCount += 1
        writtenSkills.set(skillName, skill)
        continue
      }
      files.find((candidate) => candidate.provider === entry.provider)?.files.push(entry)
    }
  }
  const byName = (left: { name: string }, right: { name: string }) => left.name.localeCompare(right.name)
  for (const group of files) group.files.sort((left, right) => left.path.localeCompare(right.path))
  return {
    files,
    registrySkills: registrySkills.sort(byName),
    writtenSkills: [...writtenSkills.values()].sort(byName),
    integrations: integrations.sort(byName),
  }
}


export function skillEntryOf(skill: RemoteSkill): AgentProfileSkillEntry | null {
  const skillId = skill.id.split('@')[1] ?? ''
  const parsed = agentProfileEntrySchema.safeParse({ kind: 'skill', name: skill.name, source: skill.repo, skillId })
  return parsed.success && parsed.data.kind === 'skill' ? parsed.data : null
}

export function integrationEntryOf(name: string, url: string, auth: IntegrationAuth): AgentProfileIntegrationEntry | null {
  const parsed = agentProfileEntrySchema.safeParse({ kind: 'integration', slug: integrationSlug(name), name: name.trim(), url, auth })
  return parsed.success && parsed.data.kind === 'integration' ? parsed.data : null
}

export interface FileRowText {
  name: string
  detail: string
}

export function fileRowText(path: string, executable: boolean): FileRowText {
  const slash = path.lastIndexOf('/')
  const folder = slash > 0 ? path.slice(0, slash) : 'Home folder'
  return { name: path.slice(slash + 1), detail: executable ? `${folder} · Executable` : folder }
}

export interface ProfileServerStatus {
  text: string
  tone: 'ready' | 'attention' | 'error' | 'unknown' | 'muted'
  integrationId: string | null
  canConnect: boolean
}

export function profileServerStatus(
  entry: AgentProfileIntegrationEntry,
  installed: readonly Integration[] | null,
  connections: ReadonlyMap<string, IntegrationConnection>,
): ProfileServerStatus {
  if (!installed) return { text: 'Checking…', tone: 'unknown', integrationId: null, canConnect: false }
  const integration = installed.find((item) => item.url === entry.url)
  if (!integration) return { text: 'Not added yet', tone: 'attention', integrationId: null, canConnect: entry.auth.kind !== 'none' }
  const status = new IntegrationLabels(integration).statusText(connections.get(integration.id) ?? null)
  return { text: status.text, tone: status.tone, integrationId: integration.id, canConnect: status.canConnect }
}

export function authKindLabel(auth: IntegrationAuth): string {
  switch (auth.kind) {
    case 'none': return 'No sign-in'
    case 'oauth': return 'OAuth sign-in'
    case 'bearer': return 'API key'
    case 'headers': return 'Headers'
    case 'env': return 'Environment values'
    case 'cli': return 'CLI sign-in'
  }
}


export function agentProfileKeyLabel(key: AgentProfileKey): string {
  if (key.startsWith('skill:')) return `Skill ${key.slice('skill:'.length)}`
  if (key.startsWith('integration:')) return `MCP server ${key.slice('integration:'.length)}`
  const [provider, ...path] = key.slice('file:'.length).split('/')
  const label = provider === 'claude-code' || provider === 'codex' ? providerLabel(provider) : provider
  return `${path.join('/')} (${label})`
}

export function conflictSideText(side: AgentProfile, key: AgentProfileKey): string {
  const entry = side[key]
  if (!entry) return 'Removed'
  switch (entry.kind) {
    case 'file': return `${entry.contentBase64.length === 0 ? 'Empty' : 'Changed'} · ${entry.hash.slice(0, 8)}`
    case 'skill': return `${entry.source}@${entry.skillId}`
    case 'integration': return entry.url
  }
}

export interface ConflictRow {
  key: AgentProfileKey
  label: string
  mine: string
  theirs: string
}

export function conflictRows(conflicts: readonly AgentProfileConflict[]): ConflictRow[] {
  return conflicts.map((conflict) => ({
    key: conflict.key,
    label: agentProfileKeyLabel(conflict.key),
    mine: conflictSideText(conflict.mine, conflict.key),
    theirs: conflictSideText(conflict.theirs, conflict.key),
  }))
}

export function agentProfileSearchWords(entries: AgentProfile): string[] {
  return Object.values(entries).map((entry) => {
    switch (entry.kind) {
      case 'file': return entry.path
      case 'skill': return entry.name
      case 'integration': return entry.name
    }
  })
}


export interface ModelInstructionGroup {
  provider: AgentId
  agentLabel: string
  models: Array<{ id: string; label: string }>
}

export function modelInstructionGroups(agents: readonly AgentMetadata[], metadata: Record<string, AgentMetadata | null>): ModelInstructionGroup[] {
  const seen = new Set<string>()
  const groups: ModelInstructionGroup[] = []
  for (const agent of agents) {
    const current = metadata[agent.id] ?? agent
    if (current.available !== true) continue
    const models = current.models.filter((model) => !seen.has(model.id))
    for (const model of models) seen.add(model.id)
    if (models.length > 0) groups.push({ provider: agent.id, agentLabel: current.label, models })
  }
  return groups
}

export interface ModelInstructionRow {
  id: string
  label: string
  provider: AgentId | null
  hasInstructions: boolean
}

export function modelsWithInstructions(
  groups: readonly ModelInstructionGroup[],
  instructions: Record<string, string>,
  isInEdit: (modelId: string) => boolean,
): ModelInstructionRow[] {
  const hasText = (modelId: string) => !!instructions[modelId]?.trim()
  const offered = groups.flatMap((group) => group.models.map((model) => ({ ...model, provider: group.provider })))
  const offeredIds = new Set(offered.map((model) => model.id))
  const notOffered = Object.keys(instructions)
    .filter((modelId) => !offeredIds.has(modelId))
    .map((modelId) => ({ id: modelId, label: modelId, provider: null }))
  return [...offered, ...notOffered]
    .filter((model) => hasText(model.id) || isInEdit(model.id))
    .map((model) => ({ ...model, hasInstructions: hasText(model.id) }))
}
