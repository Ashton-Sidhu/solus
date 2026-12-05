import { managedSettingLines } from '@solus/client-core/policy'
import { HostPolicies, type WorkPolicy } from '@solus/contracts/host-policies'
import {
  isPermissionModeAbove,
  LOCAL_POLICY_ORGANIZATION_ID,
  MANAGED_HOST_KEYS,
  MANAGED_SESSION_SETTING_KEYS,
  permissionCeilingMessage,
  policySourceLabel,
  type ManagedHostKey,
  type ManagedHostSettings,
  type ManagedSessionSettingKey,
  type ManagedSessionSettings,
  type PolicySource,
} from '@solus/contracts/policy'
import { AGENT_LABELS, MODEL_PROFILES, type AgentId, type PermissionMode } from '@solus/contracts/types'
import { PERMISSION_MODE_TEXT } from '../../conversation/lib/run-settings'


export function workPolicy(policies: HostPolicies | null | undefined, organizationId: string | null | undefined): WorkPolicy {
  return policies ? policies.forWork(organizationId) : HostPolicies.none.forWork(LOCAL_POLICY_ORGANIZATION_ID)
}

export function loweredPermissionMode(policy: WorkPolicy, current: PermissionMode): PermissionMode | null {
  const ceiling = policy.ceiling()
  return ceiling && isPermissionModeAbove(current, ceiling.value) ? ceiling.value : null
}


export const HOST_KEY_LABELS = {
  remoteAccess: 'Remote access',
  trustLocalNetwork: 'Local network trust',
  cloudTunnel: 'The Solus Cloud link',
  previewTunnelEnabled: 'Preview tunnel',
  analyticsEnabled: 'Analytics',
  otel: 'OpenTelemetry export',
  archivedAutomationRetentionDays: 'Archived automation retention',
  unfiledRecordingRetentionDays: 'Unfiled recording retention',
  solusTools: 'Solus tools',
  continueSessionsAfterHostRestart: 'Continuing sessions after a restart',
  updates: 'Solus updates',
} satisfies Record<ManagedHostKey, string>

export function hostLockMessage(policies: HostPolicies | null | undefined, key: ManagedHostKey): string | null {
  return policies?.hostSettingLock(key, HOST_KEY_LABELS[key])?.message ?? null
}

export function pairingLockMessage(policies: HostPolicies | null | undefined): string | null {
  const lock = policies?.hostSettingLock('remoteAccess', 'Pairing')
  return lock && (lock.value === false || lock.value === 'off') ? lock.message : null
}

export function updatesLockMessage(policies: HostPolicies | null | undefined): string | null {
  return policies?.updatesManagedMessage() ?? null
}


type ManagedValue<K extends ManagedSessionSettingKey> = Exclude<ManagedSessionSettings[K], undefined>

function modelName(provider: AgentId, model: string): string {
  return MODEL_PROFILES[provider]?.[model]?.label ?? model
}


const RATE_LIMIT_BEHAVIOR = {
  ask: 'ask at a rate limit',
  queue: 'wait for the rate limit to reset',
  continue: 'stop at a rate limit',
  stop: 'stop at a rate limit',
} satisfies Record<ManagedValue<'rateLimitBehavior'>, string>

const SESSION_SETTINGS: { [K in ManagedSessionSettingKey]: { label: string; describe: (value: ManagedValue<K>) => string } } = {
  workerModel: { label: 'Worker model', describe: (value) => (value ? modelName(value.provider, value.model) : "the caller's model by default") },
  fallbackModel: { label: 'Fallback model', describe: (value) => (value ? `${modelName(value.provider, value.model)} while the default provider is out of usage` : 'no fallback model') },
  textGenerationModel: { label: 'Text generation model', describe: (value) => modelName(value.provider, value.model) },
  sourceControlWriterModel: { label: 'Commit writer model', describe: (value) => (value ? modelName(value.provider, value.model) : 'the text-generation model for commits') },
  extraInstructions: { label: 'Extra instructions', describe: () => 'set custom instructions' },
  modelInstructions: { label: 'Model instructions', describe: () => 'set model instructions' },
  delegationInstructions: { label: 'Delegation instructions', describe: () => 'set delegation instructions' },
  sourceControlWriting: { label: 'Commit and pull request writing', describe: () => 'a set writing style for commits and pull requests' },
  worktreeBranchNaming: { label: 'Branch naming', describe: () => 'a set branch name format' },
  codebaseNaming: { label: 'Codebase names', describe: (value) => (value === 'generated' ? 'generated codebase names' : 'codebase names from the folder names') },
  defaultPermissionMode: { label: 'Default mode', describe: (value) => `${PERMISSION_MODE_TEXT[value].label} by default` },
  rateLimitBehavior: { label: 'Rate limits', describe: (value) => RATE_LIMIT_BEHAVIOR[value] },
  reviewAgent: { label: 'Review agent', describe: (value) => `${AGENT_LABELS[value]} for reviews` },
  reviewModel: { label: 'Review model', describe: (value) => `${value} for reviews` },
  reviewGuideInstructions: { label: 'Review guide instructions', describe: () => 'set review guide instructions' },
}

export interface PolicyHostView {
  readonly hostLabel: string
  readonly policies: HostPolicies
}

export function managedSettingNotes<K extends ManagedSessionSettingKey>(
  hosts: readonly PolicyHostView[],
  organizations: readonly { organizationId: string; name: string }[],
  key: K,
): string[] {
  const setting = SESSION_SETTINGS[key]
  return hosts.flatMap((host) => managedSettingLines(host.policies, organizations, key, setting.describe).lines.map((line) => `${host.hostLabel}: ${line}`))
}

export function permissionCeilingLines(hosts: readonly PolicyHostView[], organizationId: string | null): string[] {
  return hosts.flatMap((host) => {
    const ceiling = host.policies.forWork(organizationId).ceiling()
    return ceiling ? [`${host.hostLabel}: ${permissionCeilingMessage(ceiling.source, ceiling.value)}`] : []
  })
}


export interface PolicyRuleRow {
  readonly label: string
  readonly value: string
  readonly source: string
}

export interface PolicySourceRow {
  readonly kind: PolicySource['kind']
  readonly heading: string
  readonly name: string
  readonly detail: string
}

export interface PolicyScreenModel {
  readonly refusal: string | null
  readonly sources: readonly PolicySourceRow[]
  readonly hostOwner: string | null
  readonly settings: readonly PolicyRuleRow[]
  readonly limits: readonly PolicyRuleRow[]
  readonly hostKeys: readonly PolicyRuleRow[]
  readonly supportUrl: string | null
}

const SOURCE_HEADINGS = { mdm: 'MDM policy', host: 'Host policy', organization: 'Organization policy' } satisfies Record<PolicySource['kind'], string>

function sourceRow(source: PolicySource): PolicySourceRow {
  const { document } = source
  const parts = [`Managed by ${document.organization.name}`]
  if (source.kind === 'mdm') parts.push('Installed on this machine')
  if (document.revision !== undefined) parts.push(`Revision ${document.revision}`)
  return { kind: source.kind, heading: SOURCE_HEADINGS[source.kind], name: document.name ?? document.organization.name, detail: parts.join(' · ') }
}

function onOff(value: boolean): string {
  return value ? 'On' : 'Off'
}

function list(values: readonly string[]): string {
  return values.join(', ')
}

function hostKeyValue<K extends ManagedHostKey>(key: K, value: NonNullable<ManagedHostSettings[K]>): string {
  const settings = { [key]: value } as ManagedHostSettings
  if (settings.remoteAccess !== undefined) return settings.remoteAccess === false || settings.remoteAccess === 'off' ? 'This machine only' : 'Allowed'
  if (settings.trustLocalNetwork !== undefined) return settings.trustLocalNetwork ? 'Trusted' : 'Pairing required'
  if (settings.cloudTunnel !== undefined) return settings.cloudTunnel ? 'Allowed' : 'Not allowed'
  if (settings.previewTunnelEnabled !== undefined) return onOff(settings.previewTunnelEnabled)
  if (settings.analyticsEnabled !== undefined) return onOff(settings.analyticsEnabled)
  if (settings.continueSessionsAfterHostRestart !== undefined) return onOff(settings.continueSessionsAfterHostRestart)
  if (settings.updates !== undefined) return settings.updates.mode === 'off' ? 'Managed by the organization' : 'Automatic'
  if (settings.archivedAutomationRetentionDays !== undefined) return `${settings.archivedAutomationRetentionDays} days`
  if (settings.unfiledRecordingRetentionDays !== undefined) return `${settings.unfiledRecordingRetentionDays} days`
  if (settings.otel !== undefined) return settings.otel.enabled === undefined ? 'Set' : onOff(settings.otel.enabled)
  if (settings.solusTools !== undefined) {
    const count = Object.keys(settings.solusTools).length
    return count === 1 ? '1 tool' : `${count} tools`
  }
  return 'Set'
}

function limitRows(work: WorkPolicy): PolicyRuleRow[] {
  const rows: PolicyRuleRow[] = []
  const ceiling = work.ceiling()
  if (ceiling) rows.push({ label: 'Highest mode', value: PERMISSION_MODE_TEXT[ceiling.value].label, source: policySourceLabel(ceiling.source) })
  const providers = work.limit('providers')
  if (providers?.value.allowed) rows.push({ label: 'Agents', value: list(providers.value.allowed.map((provider) => AGENT_LABELS[provider])), source: policySourceLabel(providers.source) })
  if (providers?.value.launch && Object.keys(providers.value.launch).length > 0) {
    rows.push({ label: 'Agent launch', value: list(Object.keys(providers.value.launch).map((provider) => AGENT_LABELS[provider as AgentId] ?? provider)), source: policySourceLabel(providers.source) })
  }
  const models = work.limit('models')
  if (models) {
    for (const [provider, allowed] of Object.entries(models.value)) {
      if (allowed) rows.push({ label: `${AGENT_LABELS[provider as AgentId] ?? provider} models`, value: list(allowed.map((model) => modelName(provider as AgentId, model))), source: policySourceLabel(models.source) })
    }
  }
  const insights = work.limit('insights')
  if (insights) rows.push({ label: 'Sync all Insights', value: onOff(insights.value.syncAll), source: policySourceLabel(insights.source) })
  const webhooks = work.limit('webhooks')
  if (webhooks) rows.push({ label: 'Unverified webhooks', value: webhooks.value.allowUnverified ? 'Allowed' : 'Not allowed', source: policySourceLabel(webhooks.source) })
  const cloud = work.limit('sessionCloudSync')
  if (cloud) rows.push({ label: 'Save sessions to Solus Cloud', value: onOff(cloud.value), source: policySourceLabel(cloud.source) })
  return rows
}

function settingRows(work: WorkPolicy): PolicyRuleRow[] {
  return MANAGED_SESSION_SETTING_KEYS.flatMap((key) => {
    const rule = work.setting(key)
    if (!rule) return []
    const setting = SESSION_SETTINGS[key] as { label: string; describe: (value: unknown) => string }
    return [{ label: setting.label, value: setting.describe(rule.value), source: policySourceLabel(rule.source) }]
  })
}

function hostKeyRows(policies: HostPolicies): PolicyRuleRow[] {
  return MANAGED_HOST_KEYS.flatMap((key) => {
    const rule = policies.hostSetting(key)
    return rule ? [{ label: HOST_KEY_LABELS[key], value: hostKeyValue(key, rule.value), source: policySourceLabel(rule.source) }] : []
  })
}

export function policyScreenModel(policies: HostPolicies, organizationId: string, organizationNames: ReadonlyMap<string, string>): PolicyScreenModel {
  const { set } = policies
  const work = policies.forWork(organizationId)
  const shown = work.refusal ? policies.forWork(LOCAL_POLICY_ORGANIZATION_ID) : work
  const ownerId = set.mdm ? null : set.hostOwnerOrganizationId
  const ownerEntry = ownerId ? set.organizations[ownerId] : undefined
  const ownerName = ownerId
    ? organizationNames.get(ownerId) ?? (ownerEntry?.state === 'ready' ? ownerEntry.policy.document.organization.name : ownerEntry?.state === 'unenforceable' ? ownerEntry.organizationName : null) ?? 'Another organization'
    : null
  return {
    refusal: work.refusal?.message ?? null,
    sources: shown.sources.map(sourceRow),
    hostOwner: ownerName ? `${ownerName} manages this host's settings.` : null,
    settings: settingRows(shown),
    limits: limitRows(shown),
    hostKeys: hostKeyRows(policies),
    supportUrl: shown.sources.find((source) => source.document.supportUrl)?.document.supportUrl ?? null,
  }
}
