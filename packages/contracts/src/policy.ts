



import { z } from 'zod'
import { CONFIGURABLE_SOLUS_TOOL_NAMES, withRenamedSolusTools } from './agent-tools'
import { serviceIdSchema } from './services'
import { PERSONAL_SETTING_SCHEMAS, permissionModeSchema } from './settings'
import { AGENT_LABELS, agentIdSchema, type AgentId, type PermissionMode } from './types'
import { OUTSIDE_APP_IDS, OUTSIDE_APP_NAMES, type OutsideAppId } from './outside-apps'


const PERMISSION_MODE_RANK = {
  plan: 0,
  supervised: 1,
  'accept-edits': 2,
  auto: 3,
  'full-access': 4,
} satisfies Record<PermissionMode, number>

export function isPermissionModeAbove(mode: PermissionMode, ceiling: PermissionMode | null | undefined): boolean {
  return ceiling != null && PERMISSION_MODE_RANK[mode] > PERMISSION_MODE_RANK[ceiling]
}

export function clampPermissionMode(mode: PermissionMode, ceiling: PermissionMode | null | undefined): PermissionMode {
  return ceiling != null && isPermissionModeAbove(mode, ceiling) ? ceiling : mode
}


export const MANAGED_SESSION_SETTING_KEYS = [
  'workerModel',
  'fallbackModel',
  'textGenerationModel',
  'sourceControlWriterModel',
  'extraInstructions',
  'modelInstructions',
  'delegationInstructions',
  'sourceControlWriting',
  'worktreeBranchNaming',
  'codebaseNaming',
  'defaultPermissionMode',
  'rateLimitBehavior',
  'reviewAgent',
  'reviewModel',
  'reviewGuideInstructions',
] as const satisfies readonly (keyof typeof PERSONAL_SETTING_SCHEMAS)[]
export type ManagedSessionSettingKey = (typeof MANAGED_SESSION_SETTING_KEYS)[number]

export const managedSessionSettingsSchema = z.object({
  workerModel: PERSONAL_SETTING_SCHEMAS.workerModel,
  fallbackModel: PERSONAL_SETTING_SCHEMAS.fallbackModel,
  textGenerationModel: PERSONAL_SETTING_SCHEMAS.textGenerationModel,
  sourceControlWriterModel: PERSONAL_SETTING_SCHEMAS.sourceControlWriterModel,
  extraInstructions: PERSONAL_SETTING_SCHEMAS.extraInstructions,
  modelInstructions: PERSONAL_SETTING_SCHEMAS.modelInstructions,
  delegationInstructions: PERSONAL_SETTING_SCHEMAS.delegationInstructions,
  sourceControlWriting: PERSONAL_SETTING_SCHEMAS.sourceControlWriting,
  worktreeBranchNaming: PERSONAL_SETTING_SCHEMAS.worktreeBranchNaming,
  codebaseNaming: PERSONAL_SETTING_SCHEMAS.codebaseNaming,
  defaultPermissionMode: PERSONAL_SETTING_SCHEMAS.defaultPermissionMode,
  rateLimitBehavior: PERSONAL_SETTING_SCHEMAS.rateLimitBehavior,
  reviewAgent: PERSONAL_SETTING_SCHEMAS.reviewAgent,
  reviewModel: PERSONAL_SETTING_SCHEMAS.reviewModel,
  reviewGuideInstructions: PERSONAL_SETTING_SCHEMAS.reviewGuideInstructions,
} satisfies { [K in ManagedSessionSettingKey]: (typeof PERSONAL_SETTING_SCHEMAS)[K] }).partial().strict().extend({ modelRouting: z.unknown().optional() }).transform(({ modelRouting: _removed, ...settings }) => settings)
export type ManagedSessionSettings = z.output<typeof managedSessionSettingsSchema>

const httpsUrlSchema = z.string().trim().refine((value) => /^https:\/\/[^\s/]+/.test(value), 'must be an https URL')

const otelPolicySchema = z.object({
  enabled: z.boolean(),
  endpoint: z.string(),
  headers: z.string(),
  exportMetrics: z.boolean(),
  exportTraces: z.boolean(),
}).partial().strict()

export const managedHostSettingsSchema = z.object({
  solusTools: z.partialRecord(z.enum(CONFIGURABLE_SOLUS_TOOL_NAMES), z.boolean()),
  continueSessionsAfterHostRestart: z.boolean(),
  archivedAutomationRetentionDays: z.number().int().min(1).max(3650),
  unfiledRecordingRetentionDays: z.number().int().min(1).max(3650),
  sessionRepositoryRetentionDays: z.number().int().min(1).max(3650),
  otel: otelPolicySchema,
  analyticsEnabled: z.boolean(),
  remoteAccess: z.union([z.enum(['off', 'private', 'any']), z.boolean()]),
  trustLocalNetwork: z.boolean(),
  cloudTunnel: z.boolean(),
  previewTunnelEnabled: z.boolean(),
  updates: z.object({
    mode: z.enum(['auto', 'off']),
    feedUrl: httpsUrlSchema.optional(),
  }).strict(),
}).partial().strict()
export type ManagedHostSettings = z.output<typeof managedHostSettingsSchema>
export type ManagedHostKey = keyof ManagedHostSettings
export const MANAGED_HOST_KEYS: ManagedHostKey[] = managedHostSettingsSchema.keyof().options

const envNameSchema = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/)

export const providerLaunchPinSchema = z.object({
  environment: z.array(z.object({ name: envNameSchema, value: z.string() }).strict()).optional(),
  binaryPath: z.string().trim().min(1).optional(),
  launchArgs: z.array(z.string().min(1)).max(100).optional(),
}).strict()
export type ProviderLaunchPin = z.infer<typeof providerLaunchPinSchema>

const CLAUDE_CREDENTIAL_VALUES: ReadonlySet<string> = new Set(['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'])
const CLAUDE_CREDENTIAL_SWITCHES: ReadonlySet<string> = new Set(['CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY'])

function setsClaudeCredential({ name, value }: { name: string; value: string }): boolean {
  if (CLAUDE_CREDENTIAL_VALUES.has(name)) return value !== ''
  return CLAUDE_CREDENTIAL_SWITCHES.has(name) && ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase())
}

export function organizationCredentialVariables(provider: AgentId, pin: ProviderLaunchPin | null | undefined): string[] {
  if (provider !== 'claude-code') return []
  return pin?.environment?.filter(setsClaudeCredential).map(({ name }) => name) ?? []
}

export const sessionLimitsSchema = z.object({
  sessionCloudSync: z.boolean().optional(),
  maxPermissionMode: permissionModeSchema.optional(),
  providers: z.object({
    allowed: z.array(agentIdSchema).nonempty().optional(),
    launch: z.partialRecord(agentIdSchema, providerLaunchPinSchema).optional(),
    claudeAdminConsoleOrganizations: z.array(z.uuid()).nonempty().optional(),
  }).strict().optional(),
  models: z.partialRecord(agentIdSchema, z.array(z.string().trim().min(1)).nonempty()).optional(),
  insights: z.object({ syncAll: z.boolean() }).strict().optional(),
  webhooks: z.object({ allowUnverified: z.boolean() }).strict().optional(),
  apps: z.object({ allowed: z.array(z.enum(OUTSIDE_APP_IDS)).nonempty() }).strict().optional(),
  services: z.object({ allowed: z.array(serviceIdSchema).max(200) }).strict().optional(),
}).strict()
export type SessionLimits = z.infer<typeof sessionLimitsSchema>


export const policyDocumentFields = z.object({
  schemaVersion: z.literal(1),
  organization: z.object({ name: z.string().trim().min(1) }).strict(),
  name: z.string().trim().min(1).optional(),
  supportUrl: httpsUrlSchema.optional(),
  revision: z.number().int().nonnegative().optional(),
  host: managedHostSettingsSchema.optional(),
  sessions: z.object({
    settings: managedSessionSettingsSchema.optional(),
    limits: sessionLimitsSchema.optional(),
  }).strict().optional(),
}).strict()

export type PolicyKind = 'mdm' | 'host' | 'organization'

function lockedModels(settings: ManagedSessionSettings | undefined): { key: string; provider: AgentId; model: string }[] {
  if (!settings) return []
  const out: { key: string; provider: AgentId; model: string }[] = []
  for (const key of ['workerModel', 'fallbackModel', 'textGenerationModel', 'sourceControlWriterModel'] as const) {
    const selection = settings[key]
    if (selection) out.push({ key, provider: selection.provider, model: selection.model })
  }
  return out
}

interface PolicyIssue { path: string[]; message: string }

function lockedModelIssues(document: z.output<typeof policyDocumentFields>): PolicyIssue[] {
  const limits = document.sessions?.limits
  const issues: PolicyIssue[] = []
  for (const locked of lockedModels(document.sessions?.settings)) {
    const allowed = limits?.models?.[locked.provider]
    if (allowed && !allowed.includes(locked.model)) issues.push({ path: ['sessions', 'settings', locked.key], message: `${locked.model} is not in sessions.limits.models.${locked.provider}.` })
    if (limits?.providers?.allowed && !limits.providers.allowed.includes(locked.provider)) issues.push({ path: ['sessions', 'settings', locked.key], message: `${locked.provider} is not in sessions.limits.providers.allowed.` })
  }
  return issues
}

function crossKeyIssues(document: z.output<typeof policyDocumentFields>, kind: PolicyKind): PolicyIssue[] {
  const issues: PolicyIssue[] = []
  if (kind === 'organization' && document.host) issues.push({ path: ['host'], message: 'An organization policy cannot hold host settings. Put them in a host policy.' })
  const mode = document.sessions?.settings?.defaultPermissionMode
  if (mode && isPermissionModeAbove(mode, document.sessions?.limits?.maxPermissionMode)) issues.push({ path: ['sessions', 'settings', 'defaultPermissionMode'], message: 'The default mode cannot be above maxPermissionMode.' })
  if ((document.host?.remoteAccess === false || document.host?.remoteAccess === 'off') && document.host.trustLocalNetwork === true) issues.push({ path: ['host', 'trustLocalNetwork'], message: 'trustLocalNetwork cannot be true when remoteAccess is off.' })
  return [...issues, ...lockedModelIssues(document)]
}

export type PolicyDocument = z.output<typeof policyDocumentFields>

export type PolicyValidation = { ok: true; document: PolicyDocument } | { ok: false; issues: string[] }

const documentWithToolSwitches = z.looseObject({ host: z.looseObject({ solusTools: z.record(z.string(), z.boolean()) }) })

export function policyDocumentSchema(kind: PolicyKind) {
  return z.preprocess((sent) => {
    const { success, data } = documentWithToolSwitches.safeParse(sent)
    return success ? { ...data, host: { ...data.host, solusTools: withRenamedSolusTools(data.host.solusTools) } } : sent
  }, policyDocumentFields.superRefine((document, ctx) => {
    for (const issue of crossKeyIssues(document, kind)) ctx.addIssue({ code: 'custom', ...issue })
  }))
}

export function policyValidation(parsed: z.ZodSafeParseResult<PolicyDocument>): PolicyValidation {
  if (parsed.success) return { ok: true, document: parsed.data }
  return { ok: false, issues: parsed.error.issues.map((issue) => `${issue.path.length ? issue.path.join('.') : '(document)'}: ${issue.message}`) }
}

export function canonicalPolicyJson(json: string): string {
  return JSON.stringify(JSON.parse(json), (_key, value) => value instanceof Object && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    : value)
}

export function organizationPolicyTemplate(name: string): PolicyDocument {
  return { schemaVersion: 1, organization: { name }, sessions: { limits: { insights: { syncAll: true }, webhooks: { allowUnverified: false } } } }
}


export interface PolicySource {
  kind: PolicyKind
  organizationId: string | null
  document: PolicyDocument
}

export type OrganizationPolicies =
  | { state: 'ready'; policy: PolicySource; hostPolicy: PolicySource | null }
  | { state: 'unenforceable'; organizationName: string; reason: string }
  | { state: 'unavailable' }

export interface PolicySet {
  mdm: PolicySource | null
  hostOwnerOrganizationId: string | null
  organizations: { [organizationId: string]: OrganizationPolicies }
}

export const LOCAL_POLICY_ORGANIZATION_ID = 'local'

export function policySourceLabel(source: PolicySource): string {
  const organization = source.document.organization.name
  if (source.kind === 'mdm') return `the MDM policy of ${organization}`
  if (source.kind === 'host') return source.document.name ? `${source.document.name} (${organization})` : `${organization}'s host policy`
  return organization
}


export const REDACTED_LAUNCH_VALUE = '(managed)'

function redactLaunchPin(pin: ProviderLaunchPin): ProviderLaunchPin {
  const redacted: ProviderLaunchPin = {}
  if (pin.environment) redacted.environment = pin.environment.map((variable) => ({ name: variable.name, value: REDACTED_LAUNCH_VALUE }))
  if (pin.binaryPath) redacted.binaryPath = REDACTED_LAUNCH_VALUE
  if (pin.launchArgs) redacted.launchArgs = [REDACTED_LAUNCH_VALUE]
  return redacted
}

function summarizeDocument(document: PolicyDocument): PolicyDocument {
  const limits = document.sessions?.limits
  const launch = limits?.providers?.launch
  const redacted = launch ? Object.fromEntries(Object.entries(launch).map(([provider, pin]) => [provider, pin && redactLaunchPin(pin)])) : undefined
  const providers = limits?.providers ? { ...limits.providers, launch: redacted } : undefined
  const updates = document.host?.updates ? { mode: document.host.updates.mode } : undefined
  return {
    ...document,
    host: document.host ? { ...document.host, updates } : undefined,
    sessions: document.sessions ? { ...document.sessions, limits: limits ? { ...limits, providers } : undefined } : undefined,
  }
}

function summarizeSource(source: PolicySource): PolicySource {
  return { ...source, document: summarizeDocument(source.document) }
}

export function summarizePolicySet(set: PolicySet): PolicySet {
  const organizations: PolicySet['organizations'] = {}
  for (const [organizationId, entry] of Object.entries(set.organizations)) {
    organizations[organizationId] = entry.state === 'ready'
      ? { state: 'ready', policy: summarizeSource(entry.policy), hostPolicy: entry.hostPolicy ? summarizeSource(entry.hostPolicy) : null }
      : entry
  }
  return { mdm: set.mdm ? summarizeSource(set.mdm) : null, hostOwnerOrganizationId: set.hostOwnerOrganizationId, organizations }
}


export const POLICY_REFUSAL_CODES = [
  'PERMISSION_MODE_ABOVE_LIMIT',
  'PROVIDER_NOT_ALLOWED',
  'MODEL_NOT_ALLOWED',
  'SETTING_MANAGED',
  'REMOTE_ACCESS_NOT_ALLOWED',
  'CLOUD_TUNNEL_NOT_ALLOWED',
  'UPDATES_MANAGED',
  'POLICY_UNAVAILABLE',
  'POLICY_UNENFORCEABLE',
  'APP_NOT_ALLOWED',
  'SERVICE_NOT_ALLOWED',
] as const
export type PolicyRefusalCode = (typeof POLICY_REFUSAL_CODES)[number]

export function isPolicyRefusalCode(code: string): code is PolicyRefusalCode {
  return POLICY_REFUSAL_CODES.some((known) => known === code)
}

export const PERMISSION_MODE_LABELS = {
  plan: 'Plan',
  supervised: 'Supervised',
  'accept-edits': 'Accept edits',
  auto: 'Auto',
  'full-access': 'Full access',
} satisfies Record<PermissionMode, string>


export function permissionCeilingMessage(source: PolicySource, ceiling: PermissionMode): string {
  return `${capitalize(policySourceLabel(source))} limits sessions to ${PERMISSION_MODE_LABELS[ceiling]}.`
}

export function providerDeniedMessage(source: PolicySource, provider: AgentId): string {
  return `${capitalize(policySourceLabel(source))} does not allow ${AGENT_LABELS[provider]}.`
}

export function appDeniedMessage(source: PolicySource, app: OutsideAppId): string {
  return `${capitalize(policySourceLabel(source))} does not allow ${OUTSIDE_APP_NAMES[app]} to use Solus.`
}

export function serviceDeniedMessage(source: PolicySource, serviceName: string): string {
  return `${capitalize(policySourceLabel(source))} does not allow the service ${serviceName}.`
}

export function modelDeniedMessage(source: PolicySource, model: string): string {
  return `${capitalize(policySourceLabel(source))} does not allow the model ${model}.`
}

export function settingManagedMessage(setting: string, source: PolicySource): string {
  return `${setting} is managed by ${policySourceLabel(source)}.`
}

export function capabilityDeniedMessage(source: PolicySource, capability: string): string {
  return `${capitalize(policySourceLabel(source))} does not allow ${capability}.`
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}
