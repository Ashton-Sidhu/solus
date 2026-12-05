import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import {
  AGENT_PROFILE_PATH,
  accountAgentProfileResponseSchema,
  agentProfileFrom,
  agentProfileKeyOf,
  agentProfileSkipSchema,
  agentProfileSourceSchema,
  EMPTY_AGENT_PROFILE_STATUS,
  type AccountAgentProfileResponse,
  type AgentProfile,
  type AgentProfileCopy,
  type AgentProfileEntriesWrite,
  type AgentProfileEntry,
  type AgentProfileFileEntry,
  type AgentProfileIntegrationEntry,
  type AgentProfileKey,
  type AgentProfileSkillEntry,
  type AgentProfileSkip,
  type AgentProfileStatus,
  retiredAgentProfileKeys,
  withoutRetiredEntries,
  PROFILE_PROVIDERS,
} from '@solus/contracts/agent-profile'
import type { Integration } from '@solus/contracts/integration-types'
import { VAULT_PATH, vaultConnectionListSchema, type VaultConnection } from '@solus/contracts/vault'
import type { SeatProvider } from '@solus/contracts/seats'
import type { SkillListResult } from '@solus/contracts/skill-types'
import { createLogger } from '../../logger'
import type { RegistrySkillFile } from '../../skills/registry-skill-cache'
import { planProfileFiles, readProfileFiles, resolvedHome, sha256Hex, writeProfileFiles } from './profile-files'
import { applyMemberFiles } from './member-files'
import type { ProcessUser } from '../../cli-env'
import { hostClaudeDir, hostCodexHome } from './seat-login'
import type { AccountReads } from '../../connection-credentials/account-reads'


const log = createLogger('seats', 'agent-profile.ts')


const MANIFEST_FILE = '.solus-profile.json'
export const AGENT_PROFILE_PULL_INTERVAL_MS = 5 * 60_000

const manifestSchema = z.object({
  version: z.literal(2),
  source: agentProfileSourceSchema,
  revision: z.number().int().nullable(),
  syncedAt: z.number(),
  files: z.array(z.string()),
  skills: z.array(z.string()),
  integrations: z.array(z.string()),
  skipped: z.array(agentProfileSkipSchema),
})
type Manifest = z.infer<typeof manifestSchema>

interface AccountRead {
  profile: AccountAgentProfileResponse | null
  connections: VaultConnection[]
}


export function hostProfileHomes(provider: SeatProvider): string[] {
  switch (provider) {
    case 'claude-code': return [hostClaudeDir()]
    case 'codex': return [hostCodexHome(), join(homedir(), '.agents')]
    case 'antigravity': return [join(homedir(), '.gemini', 'config'), join(homedir(), '.gemini', 'antigravity-cli')]
  }
}

export type AgentProfileTarget = { kind: 'member'; userId: string; organizationId: string; name?: string } | { kind: 'owner' }

export type AgentProfileOrigin = { kind: 'computer' } | { kind: 'account'; revision: number }

export class AgentProfileRefused extends Error {
  constructor(readonly code: 'NOT_LINKED' | 'NO_TOKEN' | 'UNREACHABLE' | 'REFUSED', message: string) {
    super(message)
    this.name = 'AgentProfileRefused'
  }
}

export interface ProfileSkills {
  list(): Promise<SkillListResult>
  files(entry: AgentProfileSkillEntry): Promise<RegistrySkillFile[]>
}

export interface ProfileIntegrationOwner {
  organizationId: string
  ownerKey: string
}

export interface ProfileIntegrations {
  list(owner: ProfileIntegrationOwner): Integration[]
  findBySlug(owner: ProfileIntegrationOwner, slug: string): Integration | null
  create(owner: ProfileIntegrationOwner, entry: AgentProfileIntegrationEntry): Integration
  update(id: string, entry: AgentProfileIntegrationEntry): void
  remove(id: string): void
}

export interface ProfileAccount {
  reads: Pick<AccountReads, 'fetch'>
  userFor: (target: AgentProfileTarget) => string | null
  reconcile?: (owner: ProfileIntegrationOwner, cloudConnections: VaultConnection[]) => Promise<void>
}

export interface AgentProfileDeps {
  sourceHomes: (provider: SeatProvider) => string[]
  homeFor: (target: AgentProfileTarget, provider: SeatProvider) => string
  processUserFor?: (target: AgentProfileTarget) => ProcessUser | null
  now: () => number
  skills: ProfileSkills
  integrations: ProfileIntegrations
  integrationOwnerFor: (target: AgentProfileTarget) => ProfileIntegrationOwner
  account?: ProfileAccount
}

interface IntegrationApplyOutcome {
  ids: string[]
  skipped: AgentProfileSkip[]
}

function integrationEntryOf(integration: Integration): AgentProfileIntegrationEntry | null {
  if (integration.kind === 'stdio' || integration.auth.kind === 'env' || integration.auth.kind === 'headers' || integration.auth.kind === 'cli') return null
  return { kind: 'integration', slug: integration.slug, name: integration.name, url: integration.url, auth: integration.auth, disabledTools: integration.disabledTools }
}

function byKind(profile: AgentProfile) {
  const files: AgentProfileFileEntry[] = []
  const skills: AgentProfileSkillEntry[] = []
  const integrations: AgentProfileIntegrationEntry[] = []
  for (const entry of Object.values(withoutRetiredEntries(profile))) {
    if (entry.kind === 'file') files.push(entry)
    else if (entry.kind === 'skill') skills.push(entry)
    else integrations.push(entry)
  }
  for (const skill of skills) {
    if (files.some((file) => file.path.startsWith(`skills/${skill.name}/`))) throw new Error(`"${skill.name}" is both a registry skill and a hand-written skill.`)
  }
  return { files, skills, integrations }
}

export class AgentProfileManager {
  constructor(private readonly deps: AgentProfileDeps) {}

  async read(): Promise<AgentProfileCopy> {
    const entries: AgentProfileEntry[] = []
    const installed = await this.deps.skills.list()
    const registrySkills = new Set<string>(this.manifestFor({ kind: 'owner' })?.skills ?? [])
    if (installed.ok) {
      for (const skill of installed.skills) {
        if (!skill.source) continue
        registrySkills.add(skill.name)
        entries.push({ kind: 'skill', name: skill.name, source: skill.source, skillId: skill.name })
      }
    }
    const { files, skipped } = readProfileFiles(this.deps.sourceHomes, registrySkills)
    entries.push(...files)
    for (const integration of this.deps.integrations.list(this.deps.integrationOwnerFor({ kind: 'owner' }))) {
      const entry = integrationEntryOf(integration)
      if (entry) entries.push(entry)
    }
    return { profile: agentProfileFrom(entries), skipped }
  }

  async apply(target: AgentProfileTarget, copy: AgentProfileCopy, origin: AgentProfileOrigin): Promise<AgentProfileStatus> {
    const { files, skills, integrations } = byKind(copy.profile)
    const user = this.deps.processUserFor?.(target) ?? null
    const missingHomes = PROFILE_PROVIDERS.map((provider) => this.deps.homeFor(target, provider)).filter((home) => !existsSync(home))
    applyMemberFiles(user, missingHomes.map((path) => ({ kind: 'folder', path, mode: 0o750 })))
    const previousFor = (provider: SeatProvider) => this.readManifest(this.deps.homeFor(target, provider))?.files ?? []
    const registry = await this.registryFiles(skills, previousFor)
    const writes = planProfileFiles({
      entries: [...files, ...registry.files],
      skipped: [...copy.skipped, ...registry.retained],
      homeFor: (provider) => this.deps.homeFor(target, provider),
      previousFor,
      ownerHost: target.kind === 'owner',
    })
    const syncedAt = this.deps.now()
    const writtenFiles = new Map<SeatProvider, string[]>()
    const kept: AgentProfileSkip[] = []
    for (const write of writes) {
      writtenFiles.set(write.provider, writeProfileFiles(write, user))
      kept.push(...write.kept)
    }
    const integrationOutcome = this.applyIntegrations(target, integrations, this.manifestFor(target)?.integrations ?? [], origin)
    const held = [...copy.skipped, ...kept, ...registry.failed, ...integrationOutcome.skipped]
    const empty = Object.keys(copy.profile).length === 0 && copy.skipped.length === 0
    for (const provider of PROFILE_PROVIDERS) {
      const home = resolvedHome(this.deps.homeFor(target, provider))
      const manifestPath = join(home, MANIFEST_FILE)
      const ownFiles = writtenFiles.get(provider) ?? []
      if (empty && ownFiles.length === 0) {
        applyMemberFiles(user, [{ kind: 'remove', path: manifestPath }])
        continue
      }
      const manifest: Manifest = {
        version: 2,
        source: origin.kind,
        revision: origin.kind === 'account' ? origin.revision : null,
        syncedAt,
        files: ownFiles,
        skills: registry.placed,
        integrations: integrationOutcome.ids,
        skipped: held.filter((skip) => !skip.provider || skip.provider === provider),
      }
      applyMemberFiles(user, [{ kind: 'write', path: manifestPath, content: JSON.stringify(manifest), mode: 0o600 }])
    }
    log.info('agent_profile_applied', { target: target.kind, source: origin.kind, files: files.length, skills: skills.length, integrations: integrations.length })
    return this.status(target)
  }

  remove(target: AgentProfileTarget): Promise<AgentProfileStatus> {
    return this.apply(target, { profile: {}, skipped: [] }, { kind: 'computer' })
  }

  status(target: AgentProfileTarget): AgentProfileStatus {
    const manifests = PROFILE_PROVIDERS.map((provider) => this.readManifest(this.deps.homeFor(target, provider))).filter((manifest) => manifest !== null)
    if (manifests.length === 0) return EMPTY_AGENT_PROFILE_STATUS
    const [first] = manifests
    const skipped = manifests.flatMap((manifest) => manifest.skipped)
    return {
      syncedAt: Math.max(...manifests.map((manifest) => manifest.syncedAt)),
      source: first.source,
      revision: first.revision,
      counts: {
        files: manifests.reduce((count, manifest) => count + manifest.files.filter((path) => !manifest.skills.includes(path.split('/')[1] ?? '') || !path.startsWith('skills/')).length, 0),
        skills: first.skills.length,
        integrations: first.integrations.length,
      },
      skipped: skipped.filter((skip, index) => skip.provider || skipped.findIndex((each) => each.path === skip.path && each.reason === skip.reason) === index),
    }
  }


  async pull(target: AgentProfileTarget): Promise<AgentProfileStatus> {
    const account = this.deps.account
    if (!account) throw new AgentProfileRefused('NOT_LINKED', 'This host is not linked to Solus Cloud.')
    const read = await this.readAccount(account, target)
    const { connections } = read
    const held = this.manifestFor(target)
    const adopted = this.unnamedRecords(target, read.profile?.entries ?? {}, held?.integrations ?? [])
    const retired = retiredAgentProfileKeys(read.profile?.entries ?? {})
    const changed = adopted.length > 0 || retired.length > 0
    const profile = changed ? await this.writeEntries(target, agentProfileFrom(adopted), retired) ?? read.profile : read.profile
    if (adopted.length > 0) log.info('agent_profile_adopted_integrations', { target: target.kind, count: adopted.length })
    if (retired.length > 0) log.info('agent_profile_removed_retired_entries', { target: target.kind, count: retired.length })
    let status: AgentProfileStatus
    if (!profile || profile.revision === null) status = this.status(target)
    else if (held?.source === 'account' && held.revision === profile.revision) status = this.status(target)
    else {
      log.info('agent_profile_pulled', { target: target.kind, revision: profile.revision })
      status = await this.apply(target, { profile: profile.entries, skipped: [] }, { kind: 'account', revision: profile.revision })
    }
    await account.reconcile?.(this.deps.integrationOwnerFor(target), connections).catch((error) => {
      log.warn('agent_profile_reconcile_failed', { target: target.kind, error: error instanceof Error ? error.message : String(error) })
    })
    return status
  }

  private async readAccount(account: ProfileAccount, target: AgentProfileTarget): Promise<AccountRead> {
    const userId = account.userFor(target)
    if (!userId) throw new AgentProfileRefused('NO_TOKEN', 'This host cannot read your account right now. Sign in again.')
    const read = async <T>(path: string, schema: z.ZodType<T>): Promise<T> => {
      const response = await account.reads.fetch(userId, null, path)
      if (!(response instanceof Response)) {
        if (response.refused === 'NOT_LINKED') throw new AgentProfileRefused('NOT_LINKED', 'This host is not linked to Solus Cloud.')
        if (response.refused === 'NO_DELEGATION') throw new AgentProfileRefused('NO_TOKEN', 'This host cannot read your account right now. Sign in again.')
        log.warn('agent_profile_pull_unreachable', { error: response.message })
        throw new AgentProfileRefused('UNREACHABLE', 'Solus Cloud is unreachable.')
      }
      if (!response.ok) {
        log.warn('agent_profile_pull_refused', { status: response.status })
        throw new AgentProfileRefused('REFUSED', `Solus Cloud refused the read (${response.status}).`)
      }
      const parsed = schema.safeParse(await response.json().catch(() => null))
      if (!parsed.success) throw new AgentProfileRefused('REFUSED', 'Solus Cloud answered with something that is not a profile.')
      return parsed.data
    }
    const [profile, vault] = await Promise.all([
      read(AGENT_PROFILE_PATH, accountAgentProfileResponseSchema),
      read(VAULT_PATH, vaultConnectionListSchema),
    ])
    return { profile: profile.revision === null ? null : profile, connections: vault.connections }
  }

  async integrationSaved(target: AgentProfileTarget, integration: Integration): Promise<void> {
    const entry = integrationEntryOf(integration)
    if (!entry || !this.isOwnRecord(target, integration)) return
    await this.writeEntries(target, agentProfileFrom([entry]), [])
    await this.pullQuietly(target)
  }

  async integrationRemoving(target: AgentProfileTarget, integration: Integration): Promise<void> {
    const entry = integrationEntryOf(integration)
    if (!entry || !this.isOwnRecord(target, integration)) return
    try {
      await this.writeEntries(target, {}, [agentProfileKeyOf(entry)])
    } catch (error) {
      if (error instanceof AgentProfileRefused && (error.code === 'NOT_LINKED' || error.code === 'NO_TOKEN')) return
      throw error
    }
  }

  private unnamedRecords(target: AgentProfileTarget, profile: AgentProfile, owned: string[]): AgentProfileIntegrationEntry[] {
    const named = new Set(Object.values(profile).flatMap((entry) => entry.kind === 'integration' ? [entry.slug] : []))
    const pulled = new Set(owned)
    return this.deps.integrations.list(this.deps.integrationOwnerFor(target))
      .filter((integration) => !named.has(integration.slug) && !pulled.has(integration.id))
      .flatMap((integration) => integrationEntryOf(integration) ?? [])
  }

  private isOwnRecord(target: AgentProfileTarget, integration: Integration): boolean {
    const owner = this.deps.integrationOwnerFor(target)
    return integration.organizationId === owner.organizationId && integration.ownerKey === owner.ownerKey
  }

  private async writeEntries(target: AgentProfileTarget, set: AgentProfile, reset: AgentProfileKey[]): Promise<AccountAgentProfileResponse | null> {
    const account = this.deps.account
    const userId = account?.userFor(target)
    if (!account || !userId) return null
    const body: AgentProfileEntriesWrite = { set, reset }
    const response = await account.reads.fetch(userId, null, AGENT_PROFILE_PATH, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (!(response instanceof Response)) {
      if (response.refused === 'NOT_LINKED' || response.refused === 'NO_DELEGATION') return null
      throw new AgentProfileRefused('UNREACHABLE', 'Solus Cloud is unreachable, so your agent profile cannot change right now. Try again.')
    }
    if (!response.ok) throw new AgentProfileRefused('REFUSED', `Solus Cloud refused the change to your agent profile (${response.status}).`)
    const parsed = accountAgentProfileResponseSchema.safeParse(await response.json().catch(() => null))
    if (!parsed.success) throw new AgentProfileRefused('REFUSED', 'Solus Cloud answered with something that is not a profile.')
    return parsed.data
  }

  async pullQuietly(target: AgentProfileTarget): Promise<void> {
    try {
      await this.pull(target)
    } catch (error) {
      if (error instanceof AgentProfileRefused && error.code === 'NOT_LINKED') return
      log.info('agent_profile_pull_skipped', { target: target.kind, error: error instanceof Error ? error.message : String(error) })
    }
  }

  startPeriodic(targets: () => AgentProfileTarget[], intervalMs = AGENT_PROFILE_PULL_INTERVAL_MS): () => void {
    const sweep = () => {
      for (const target of targets()) void this.pullQuietly(target)
    }
    sweep()
    const timer = setInterval(sweep, intervalMs)
    timer.unref?.()
    return () => clearInterval(timer)
  }


  private async registryFiles(entries: AgentProfileSkillEntry[], previousFor: (provider: SeatProvider) => string[]): Promise<{
    files: AgentProfileFileEntry[]
    retained: AgentProfileSkip[]
    placed: string[]
    failed: AgentProfileSkip[]
  }> {
    const files: AgentProfileFileEntry[] = []
    const retained: AgentProfileSkip[] = []
    const placed: string[] = []
    const failed: AgentProfileSkip[] = []
    for (const entry of entries) {
      let skillFiles: RegistrySkillFile[]
      try {
        skillFiles = await this.deps.skills.files(entry)
      } catch (error) {
        log.warn('agent_profile_skill_unavailable', { skillName: entry.name, source: entry.source, error: error instanceof Error ? error.message : String(error) })
        failed.push({ path: entry.name, reason: 'install-failed' })
        for (const provider of PROFILE_PROVIDERS) {
          for (const path of previousFor(provider)) if (path.startsWith(`skills/${entry.name}/`)) retained.push({ provider, path, reason: 'install-failed' })
        }
        continue
      }
      placed.push(entry.name)
      for (const provider of PROFILE_PROVIDERS) {
        for (const file of skillFiles) {
          const written: AgentProfileFileEntry = { kind: 'file', provider, path: `skills/${entry.name}/${file.path}`, contentBase64: file.content.toString('base64'), hash: sha256Hex(file.content) }
          if (file.executable) written.executable = true
          files.push(written)
        }
      }
    }
    return { files, retained, placed, failed }
  }

  private applyIntegrations(target: AgentProfileTarget, entries: AgentProfileIntegrationEntry[], previous: string[], origin: AgentProfileOrigin): IntegrationApplyOutcome {
    const owner = this.deps.integrationOwnerFor(target)
    const owned = new Set(previous)
    const ids: string[] = []
    const skipped: AgentProfileSkip[] = []
    for (const entry of entries) {
      const found = this.deps.integrations.findBySlug(owner, entry.slug)
      if (!found) {
        ids.push(this.deps.integrations.create(owner, entry).id)
        continue
      }
      if (integrationEntryOf(found) !== null && (owned.has(found.id) || target.kind === 'member' || origin.kind === 'account')) {
        this.deps.integrations.update(found.id, entry)
        ids.push(found.id)
      } else skipped.push({ path: entry.slug, reason: 'kept-on-host' })
    }
    for (const id of previous) if (!ids.includes(id)) this.deps.integrations.remove(id)
    return { ids, skipped }
  }

  private manifestFor(target: AgentProfileTarget): Manifest | null {
    for (const provider of PROFILE_PROVIDERS) {
      const manifest = this.readManifest(this.deps.homeFor(target, provider))
      if (manifest) return manifest
    }
    return null
  }

  private readManifest(home: string): Manifest | null {
    const path = join(home, MANIFEST_FILE)
    if (!existsSync(path)) return null
    try {
      return manifestSchema.parse(JSON.parse(readFileSync(path, 'utf8')))
    } catch {
      return null
    }
  }
}
