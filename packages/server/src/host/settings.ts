import { existsSync, mkdirSync, readFileSync } from 'fs'
import { randomUUID } from 'crypto'
import { join } from 'path'
import { createLogger } from '../logger'
import { solusDir } from '../platform/paths'
import { replaceFile, setAsideDamaged } from '../platform/replace-file'
import { AGENT_BIN, DEFAULT_VOICE_MODEL_ID, MODEL_PROFILES, voiceModelIdSchema } from '@solus/contracts/types'
import type { SourceControlWritingPreferences, TextGenerationModelSelection, VoiceModelId } from '@solus/contracts/types'
import { findOnPath, getCliPath } from '../cli-env'
import {
  DEFAULT_HOST_CONFIG,
  HOST_CONFIG_FIELDS,
  isHostConfigKey,
  mergeHostConfig,
  normalizeOtelSettings,
} from '@solus/contracts/host-config'
import type { HostConfig, HostConfigKey, HostConfigPatch, HostConfigSnapshot } from '@solus/contracts/host-config'
import type { ManagedHostKey } from '@solus/contracts/policy'
import { withRenamedSolusTools } from '@solus/contracts/agent-tools'
import { enforce, hostPolicies, hostPolicyStore } from './policy/host-policy-store'
import { z } from 'zod'
import { DEFAULT_EXECUTION_PREFERENCES, DEFAULT_TEXT_GENERATION_MODELS, type ExecutionPreferences } from '@solus/contracts/settings'
import type { RemoteAccessMode } from '@solus/contracts/host-api'
import { HOST_ACCOUNT_CONNECTIONS, HOST_ADDRESS_SHARING_ANSWERS, type HostAccountConnection, type HostAddressSharingAnswer } from '@solus/contracts/host-account'
import { machineKind } from './machine-kind'
import { isApiMode } from './api-mode'

const log = createLogger('main', 'server-settings')

const SOLUS_DIR = solusDir()
const SETTINGS_FILE = join(SOLUS_DIR, 'server-settings.json')

const persistedServerSettingsSchema = z.object({
  tailscaleServe: z.object({ enabled: z.boolean(), port: z.number().int().min(1).max(65535), funnel: z.boolean().optional() }).optional(),
  remoteAccess: z.union([z.enum(['off', 'private', 'any']), z.boolean()])
    .transform((value): RemoteAccessMode => value === true ? 'any' : value === false ? 'off' : value).optional(),
  metricsRetentionDays: z.number().optional(),
  trustLocalNetwork: z.boolean().optional(),
  accountConnection: z.enum(HOST_ACCOUNT_CONNECTIONS).optional(),
  addressSharing: z.enum(HOST_ADDRESS_SHARING_ANSWERS).optional(),
  insightsOptInOrganizationIds: z.array(z.string().min(1)).optional(),
  projectsBaseDirectory: z.string().optional(),
  voiceModel: voiceModelIdSchema.optional(),
  hostConfig: z.looseObject({}).optional(),
  hostUser: z.object({
    localId: z.string().min(1),
  }).optional(),
}).strip()

export interface ServerSettings {
  tailscaleServe: { enabled: boolean; port: number; funnel: boolean }
  remoteAccess: RemoteAccessMode
  metricsRetentionDays: number
  insightsOptInOrganizationIds?: string[]
  trustLocalNetwork: boolean
  accountConnection: HostAccountConnection
  addressSharing: HostAddressSharingAnswer
  projectsBaseDirectory?: string
  voiceModel?: VoiceModelId
  hostConfig: HostConfig
  hostUser?: HostUserSettings
}

export interface HostUserSettings {
  localId: string
}

const DEFAULT_SETTINGS: ServerSettings = {
  tailscaleServe: { enabled: false, port: 443, funnel: false },
  remoteAccess: 'private',
  metricsRetentionDays: 30,
  trustLocalNetwork: false,
  accountConnection: 'unasked',
  addressSharing: 'unasked',
  hostConfig: DEFAULT_HOST_CONFIG,
}

let _settings: ServerSettings | null = null

export function getServerSettings(): ServerSettings {
  if (_settings) return _settings
  if (!existsSync(SOLUS_DIR)) mkdirSync(SOLUS_DIR, { recursive: true })

  if (existsSync(SETTINGS_FILE)) {
    // A failed read throws: defaults in its place would go over a good file on the next save.
    const text = readFileSync(SETTINGS_FILE, 'utf-8')
    try {
      const parsed = parsePersistedSettings(text)
      _settings = {
        tailscaleServe: parsed.tailscaleServe ? { ...parsed.tailscaleServe, funnel: parsed.tailscaleServe.funnel === true } : { enabled: false, port: 443, funnel: false },
        remoteAccess: parsed.remoteAccess ?? 'private',
        metricsRetentionDays: normalizeMetricsRetentionDays(parsed?.metricsRetentionDays),
        trustLocalNetwork: parsed?.trustLocalNetwork === true,
        accountConnection: parsed.accountConnection ?? 'unasked',
        addressSharing: parsed.addressSharing ?? 'unasked',
        insightsOptInOrganizationIds: parsed?.insightsOptInOrganizationIds ?? [],
        projectsBaseDirectory: normalizeProjectsBaseDirectory(parsed?.projectsBaseDirectory),
        voiceModel: parsed?.voiceModel,
        hostUser: parsed?.hostUser,
        hostConfig: storedHostConfig(parsed.hostConfig),
      }
      return _settings
    } catch (err) {
      const kept = setAsideDamaged(SETTINGS_FILE)
      log.error('server_settings_load_failed', { kept, error: err instanceof Error ? err.message : String(err) })
    }
  }

  _settings = { ...DEFAULT_SETTINGS }
  return _settings
}

function parsePersistedSettings(text: string): z.infer<typeof persistedServerSettingsSchema> {
  const stored = z.record(z.string(), z.unknown()).parse(JSON.parse(text))
  const parsed = persistedServerSettingsSchema.safeParse(stored)
  if (parsed.success) return parsed.data
  const invalid = new Set(parsed.error.issues.map((issue) => issue.path[0]))
  log.warn('server_settings_fields_dropped', { fields: [...invalid].sort() })
  return persistedServerSettingsSchema.parse(Object.fromEntries(Object.entries(stored).filter(([name]) => !invalid.has(name))))
}

const RETIRED_TOOL_NAMES = new Set([
  'read_automation_run', 'ask_jev', 'read_task_sessions', 'search_external_doc', 'read_external_doc',
  'read_external_doc_comments', 'write_external_doc_comment', 'create_external_doc',
  'update_external_doc', 'import_external_doc',
])

function storedHostConfig(stored: z.infer<typeof persistedServerSettingsSchema>['hostConfig']): HostConfig {
  if (!stored) return DEFAULT_HOST_CONFIG
  const patch: HostConfigPatch = {}
  const dropped: string[] = []
  for (const [key, value] of Object.entries(stored)) {
    const storedTools = key === 'solusTools' ? z.record(z.string(), z.boolean()).safeParse(value) : null
    const currentValue = storedTools?.success
      ? withRenamedSolusTools(Object.fromEntries(Object.entries(storedTools.data).filter(([name]) => !RETIRED_TOOL_NAMES.has(name))))
      : value
    const parsed = isHostConfigKey(key) ? HOST_CONFIG_FIELDS[key].patch.safeParse(currentValue) : null
    if (parsed?.success) Object.assign(patch, { [key]: parsed.data })
    else dropped.push(key)
  }
  if (dropped.length) log.warn('host_config_keys_dropped', { keys: dropped.sort() })
  return mergeHostConfig(DEFAULT_HOST_CONFIG, patch)
}

export function getHostConfig(): HostConfigSnapshot {
  const stored = getServerSettings().hostConfig
  const config = withHostLocks(machineKind() === 'cloud' && stored.continueSessionsAfterHostRestart
    ? { ...stored, continueSessionsAfterHostRestart: false }
    : stored)
  if (!canEnableWorktreeCleanup()) return { config: { ...config, worktreeCleanupEnabled: false }, worktreeCleanupUnavailable: true }
  return { config }
}

function canEnableWorktreeCleanup(): boolean {
  return machineKind() === 'personal' && !isApiMode() && !hostPolicyStore().isSharedHost()
}

const LOCKABLE_HOST_CONFIG: ReadonlyArray<readonly [ManagedHostKey & HostConfigKey, string]> = [
  ['solusTools', 'Solus tools'],
  ['previewTunnelEnabled', 'Preview tunnel'],
  ['continueSessionsAfterHostRestart', 'Continue sessions after a restart'],
  ['archivedAutomationRetentionDays', 'Archived automation retention'],
  ['unfiledRecordingRetentionDays', 'Unfiled recording retention'],
  ['sessionRepositoryRetentionDays', 'Session copy retention'],
  ['otel', 'Telemetry export'],
  ['analyticsEnabled', 'Analytics'],
]

function withHostLocks(config: HostConfig): HostConfig {
  const policies = hostPolicies()
  if (!LOCKABLE_HOST_CONFIG.some(([key]) => policies.hostSetting(key))) return config
  const next: HostConfig = { ...config }
  const otel = policies.hostSetting('otel')
  if (otel) next.otel = normalizeOtelSettings({ ...config.otel, ...otel.value })
  const solusTools = policies.hostSetting('solusTools')
  if (solusTools) next.solusTools = { ...config.solusTools, ...solusTools.value }
  next.continueSessionsAfterHostRestart = policies.hostSetting('continueSessionsAfterHostRestart')?.value ?? config.continueSessionsAfterHostRestart
  next.archivedAutomationRetentionDays = policies.hostSetting('archivedAutomationRetentionDays')?.value ?? config.archivedAutomationRetentionDays
  next.unfiledRecordingRetentionDays = policies.hostSetting('unfiledRecordingRetentionDays')?.value ?? config.unfiledRecordingRetentionDays
  next.sessionRepositoryRetentionDays = policies.hostSetting('sessionRepositoryRetentionDays')?.value ?? config.sessionRepositoryRetentionDays
  next.previewTunnelEnabled = effectivePreviewTunnelEnabled()
  next.analyticsEnabled = policies.hostSetting('analyticsEnabled')?.value ?? config.analyticsEnabled
  return next
}

export function effectivePreviewTunnelEnabled(): boolean {
  return hostPolicies().hostSetting('previewTunnelEnabled')?.value ?? getServerSettings().hostConfig.previewTunnelEnabled
}

export function effectiveRemoteAccess(): RemoteAccessMode {
  const policyValue = hostPolicies().hostSetting('remoteAccess')?.value
  return policyValue === true ? 'any' : policyValue === false ? 'off' : (policyValue ?? getServerSettings().remoteAccess)
}

export function effectiveTrustLocalNetwork(): boolean {
  if (effectiveRemoteAccess() === 'off') return false
  return hostPolicies().hostSetting('trustLocalNetwork')?.value ?? getServerSettings().trustLocalNetwork === true
}

export function getInsightsOptIn(): string[] {
  return [...(getServerSettings().insightsOptInOrganizationIds ?? [])]
}

export function setInsightsOptIn(organizationId: string, enabled: boolean): string[] {
  const current = new Set(getInsightsOptIn())
  if (enabled) current.add(organizationId)
  else current.delete(organizationId)
  const next = [...current].sort()
  _settings = { ...getServerSettings(), insightsOptInOrganizationIds: next }
  persistSettings(_settings)
  log.info('insights_opt_in_changed', { organizationId, enabled })
  return next
}

export function hostUserSettings(): HostUserSettings {
  const stored = getServerSettings().hostUser
  if (stored) return stored
  const hostUser: HostUserSettings = { localId: randomUUID() }
  _settings = { ...getServerSettings(), hostUser }
  persistSettings(_settings)
  log.info('host_local_user_minted', { localId: hostUser.localId })
  return hostUser
}

export function setHostConfig(patch: HostConfigPatch, projectsBaseDirectory?: string): HostConfigSnapshot {
  if (patch.worktreeCleanupEnabled === true && !canEnableWorktreeCleanup()) {
    throw new Error('Automatic worktree cleanup is available only on personal hosts that are not shared.')
  }
  for (const [key, label] of LOCKABLE_HOST_CONFIG) {
    if (key in patch) enforce(hostPolicies().settingChangeDenial(key, label))
  }
  const hostConfig = mergeHostConfig(getServerSettings().hostConfig, patch)
  if (machineKind() === 'cloud') hostConfig.continueSessionsAfterHostRestart = false
  const next = { ...getServerSettings(), hostConfig }
  const keys = Object.keys(patch)
  if (projectsBaseDirectory !== undefined) {
    next.projectsBaseDirectory = normalizeProjectsBaseDirectory(projectsBaseDirectory)
    keys.push('projectsBaseDirectory')
  }
  persistSettings(next)
  _settings = next
  log.info('host_config_changed', { keys: keys.sort() })
  return getHostConfig()
}

export function setRemoteAccess(remoteAccess: RemoteAccessMode): ServerSettings {
  enforce(hostPolicies().settingChangeDenial('remoteAccess', 'Remote access'))
  _settings = { ...getServerSettings(), remoteAccess }
  persistSettings(_settings)
  return _settings
}

export function setAccountConnection(accountConnection: HostAccountConnection): ServerSettings {
  _settings = { ...getServerSettings(), accountConnection }
  persistSettings(_settings)
  log.info('account_connection_changed', { accountConnection })
  return _settings
}

export function setAddressSharing(addressSharing: HostAddressSharingAnswer): ServerSettings {
  _settings = { ...getServerSettings(), addressSharing }
  persistSettings(_settings)
  log.info('address_sharing_changed', { addressSharing })
  return _settings
}

export function isTailscaleServeDenied(): boolean {
  return hostPolicies().capabilityDenial('remoteAccess', 'Tailscale HTTPS') !== null
}

export function assertTailscaleServeAllowed(enabled: boolean, port: number): void {
  if (enabled) enforce(hostPolicies().capabilityDenial('remoteAccess', 'Tailscale HTTPS'))
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Enter a port from 1 to 65535.')
}

export function isTailscaleFunnelAllowed(): boolean {
  return effectiveRemoteAccess() !== 'off'
}

export function setTailscaleServe(enabled: boolean, port: number, funnel = false): ServerSettings {
  assertTailscaleServeAllowed(enabled, port)
  _settings = { ...getServerSettings(), tailscaleServe: { enabled, port, funnel: enabled && funnel } }
  persistSettings(_settings)
  return _settings
}

export function setTrustLocalNetwork(trustLocalNetwork: boolean): ServerSettings {
  enforce(hostPolicies().settingChangeDenial('trustLocalNetwork', 'Local network trust'))
  if (effectiveRemoteAccess() === 'off') enforce(hostPolicies().settingChangeDenial('remoteAccess', 'Local network trust'))
  _settings = { ...getServerSettings(), trustLocalNetwork }
  persistSettings(_settings)
  log.info('trust_local_network_changed', { trustLocalNetwork })
  return _settings
}

export function setProjectsBaseDirectory(path: string): ServerSettings {
  _settings = { ...getServerSettings(), projectsBaseDirectory: normalizeProjectsBaseDirectory(path) }
  persistSettings(_settings)
  return _settings
}

export function getVoiceModelId(): VoiceModelId {
  return getServerSettings().voiceModel ?? DEFAULT_VOICE_MODEL_ID
}

export function setVoiceModelId(voiceModel: VoiceModelId): VoiceModelId {
  const nextId = voiceModelIdSchema.parse(voiceModel)
  _settings = { ...getServerSettings(), voiceModel: nextId }
  persistSettings(_settings)
  log.info('voice_model_changed', { voiceModel: nextId })
  return nextId
}

export function resolveTextGenerationModel(preferences: Pick<ExecutionPreferences, 'textGenerationModel'> | undefined): TextGenerationModelSelection {
  return resolveAvailableModel(preferences?.textGenerationModel ?? DEFAULT_EXECUTION_PREFERENCES.textGenerationModel)
}

export function resolveModelId(modelId: string): TextGenerationModelSelection {
  if (!modelId) return resolveTextGenerationModel(undefined)
  for (const provider of ['claude-code', 'codex', 'opencode'] as const) {
    const selection = { provider, model: modelId }
    if (MODEL_PROFILES[provider]?.[modelId]) {
      if (isAvailable(selection)) return selection
      throw new Error(`The model ${modelId} needs ${provider}, which is not installed on this host.`)
    }
  }
  throw new Error(`This host has no model ${modelId}. Choose another in the app's config.`)
}

export function sourceControlWritingFor(preferences: Pick<ExecutionPreferences, 'sourceControlWriting'> | undefined): SourceControlWritingPreferences {
  return preferences?.sourceControlWriting ?? DEFAULT_EXECUTION_PREFERENCES.sourceControlWriting
}

export function resolveSourceControlWriterModel(preferences: Pick<ExecutionPreferences, 'textGenerationModel' | 'sourceControlWriterModel'> | undefined): TextGenerationModelSelection {
  return resolveAvailableModel(
    preferences?.sourceControlWriterModel ?? null,
    preferences?.textGenerationModel ?? DEFAULT_EXECUTION_PREFERENCES.textGenerationModel,
  )
}

function persistSettings(next: ServerSettings): void {
  if (!existsSync(SOLUS_DIR)) mkdirSync(SOLUS_DIR, { recursive: true })
  replaceFile(SETTINGS_FILE, JSON.stringify(next, null, 2))
}

function normalizeProjectsBaseDirectory(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const trimmed = value.trim()
  return trimmed ? trimmed.slice(0, 1024) : undefined
}

function normalizeMetricsRetentionDays(value: number | undefined): number {
  if (value === undefined || !Number.isInteger(value) || value < 1) return DEFAULT_SETTINGS.metricsRetentionDays
  return value
}

function isAvailable(selection: TextGenerationModelSelection): boolean {
  const bin = AGENT_BIN[selection.provider]
  return !!bin && !!findOnPath(bin, getCliPath())
    && !!MODEL_PROFILES[selection.provider]?.[selection.model]
}

function automaticTextGenerationModel(): TextGenerationModelSelection {
  for (const provider of ['codex', 'claude-code'] as const) {
    const selection = { provider, model: DEFAULT_TEXT_GENERATION_MODELS[provider] }
    if (isAvailable(selection)) return selection
  }
  return { ...DEFAULT_EXECUTION_PREFERENCES.textGenerationModel }
}

function resolveAvailableModel(
  ...candidates: (TextGenerationModelSelection | null)[]
): TextGenerationModelSelection {
  for (const candidate of candidates) {
    if (candidate && isAvailable(candidate)) return candidate
  }
  return automaticTextGenerationModel()
}
