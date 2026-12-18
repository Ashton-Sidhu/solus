




import {
  LOCAL_POLICY_ORGANIZATION_ID,
  capabilityDeniedMessage,
  clampPermissionMode,
  isPermissionModeAbove,
  modelDeniedMessage,
  permissionCeilingMessage,
  providerDeniedMessage,
  appDeniedMessage,
  serviceDeniedMessage,
  settingManagedMessage,
  summarizePolicySet,
  type ManagedHostKey,
  type ManagedHostSettings,
  type ManagedSessionSettingKey,
  type ManagedSessionSettings,
  type PolicyRefusalCode,
  type PolicySet,
  type PolicySource,
  type ProviderLaunchPin,
  type SessionLimits,
} from './policy'
import { AGENT_IDS, type AgentId, type PermissionMode } from './types'
import type { OutsideAppId } from './outside-apps'

export interface PolicyRefusal {
  code: PolicyRefusalCode
  message: string
}

export interface ResolvedRule<Value> {
  value: Value
  source: PolicySource
}

export interface SettingLock<Value> extends ResolvedRule<Value> {
  message: string
}

export interface RunRequest {
  mode: PermissionMode
  provider: AgentId
  model?: string | null
}

export interface LaunchPolicy {
  ownsLaunch: boolean
  pin: ProviderLaunchPin | null
  source: PolicySource | null
}

type LockedSetting<K extends ManagedSessionSettingKey> = Exclude<ManagedSessionSettings[K], undefined>
type HostSetting<K extends ManagedHostKey> = NonNullable<ManagedHostSettings[K]>

export class HostPolicies {
  static readonly none = new HostPolicies({ mdm: null, hostOwnerOrganizationId: null, organizations: {} })

  constructor(readonly set: PolicySet) {}

  forWork(organizationId: string | null | undefined): WorkPolicy {
    return WorkPolicy.resolve(this.set, organizationId || LOCAL_POLICY_ORGANIZATION_ID)
  }

  hostSetting<K extends ManagedHostKey>(key: K): ResolvedRule<HostSetting<K>> | null {
    for (const source of this.hostSources()) {
      const value = source.document.host?.[key]
      if (value !== undefined) {
        return { value: value as HostSetting<K>, source }
      }
    }
    return null
  }

  hostSettingLock<K extends ManagedHostKey>(key: K, label: string): SettingLock<HostSetting<K>> | null {
    const rule = this.hostSetting(key)
    return rule ? { ...rule, message: settingManagedMessage(label, rule.source) } : null
  }

  settingChangeDenial(key: ManagedHostKey, label: string): PolicyRefusal | null {
    const lock = this.hostSettingLock(key, label)
    return lock ? { code: 'SETTING_MANAGED', message: lock.message } : null
  }

  capabilityDenial(key: 'remoteAccess' | 'cloudTunnel', capability: string): PolicyRefusal | null {
    const rule = this.hostSetting(key)
    if (!rule || (key === 'remoteAccess' ? rule.value !== false && rule.value !== 'off' : rule.value)) return null
    return { code: key === 'remoteAccess' ? 'REMOTE_ACCESS_NOT_ALLOWED' : 'CLOUD_TUNNEL_NOT_ALLOWED', message: capabilityDeniedMessage(rule.source, capability) }
  }

  updatesManagedMessage(): string | null {
    const rule = this.hostSetting('updates')
    return rule?.value.mode === 'off' ? `${rule.source.document.organization.name} manages Solus updates.` : null
  }

  summary(): HostPolicies {
    return new HostPolicies(summarizePolicySet(this.set))
  }

  private hostSources(): PolicySource[] {
    if (this.set.mdm) return [this.set.mdm]
    const owner = this.set.hostOwnerOrganizationId ? this.set.organizations[this.set.hostOwnerOrganizationId] : undefined
    return owner?.state === 'ready' && owner.hostPolicy ? [owner.hostPolicy] : []
  }
}

export class WorkPolicy {
  private constructor(
    readonly organizationId: string,
    readonly sources: readonly PolicySource[],
    readonly refusal: PolicyRefusal | null,
  ) {}

  static resolve(set: PolicySet, organizationId: string): WorkPolicy {
    const refused = (refusal: PolicyRefusal) => new WorkPolicy(organizationId, [], refusal)
    const owner = set.mdm || !set.hostOwnerOrganizationId ? null : set.organizations[set.hostOwnerOrganizationId]
    if (set.hostOwnerOrganizationId && !set.mdm) {
      if (owner?.state === 'unenforceable') return refused({ code: 'POLICY_UNENFORCEABLE', message: `This host's Solus version cannot enforce ${owner.organizationName}'s host policy. Update Solus.` })
      if (!owner || owner.state === 'unavailable') return refused({ code: 'POLICY_UNAVAILABLE', message: 'This host has not received its host policy yet. Connect to Solus Cloud and try again.' })
    }
    const sources: PolicySource[] = set.mdm ? [set.mdm] : []
    if (organizationId === LOCAL_POLICY_ORGANIZATION_ID) return new WorkPolicy(organizationId, sources, null)
    const entry = set.organizations[organizationId]
    if (!entry || entry.state === 'unavailable') return refused({ code: 'POLICY_UNAVAILABLE', message: "This host has not received this organization's policy yet. Connect to Solus Cloud and try again." })
    if (entry.state === 'unenforceable') return refused({ code: 'POLICY_UNENFORCEABLE', message: `This host's Solus version cannot enforce ${entry.organizationName}'s policy. Update Solus.` })
    if (entry.hostPolicy) sources.push(entry.hostPolicy)
    sources.push(entry.policy)
    return new WorkPolicy(organizationId, sources, null)
  }

  setting<K extends ManagedSessionSettingKey>(key: K): ResolvedRule<LockedSetting<K>> | null {
    for (const source of this.sources) {
      const value = source.document.sessions?.settings?.[key]
      if (value !== undefined) {
        return { value: value as LockedSetting<K>, source }
      }
    }
    return null
  }

  settingLock<K extends ManagedSessionSettingKey>(key: K, label: string): SettingLock<LockedSetting<K>> | null {
    const rule = this.setting(key)
    return rule ? { ...rule, message: settingManagedMessage(label, rule.source) } : null
  }

  limit<K extends keyof SessionLimits>(key: K): ResolvedRule<NonNullable<SessionLimits[K]>> | null {
    for (const source of this.sources) {
      const value = source.document.sessions?.limits?.[key]
      if (value !== undefined) {
        return { value: value as NonNullable<SessionLimits[K]>, source }
      }
    }
    return null
  }

  ceiling(): ResolvedRule<PermissionMode> | null {
    return this.limit('maxPermissionMode')
  }

  modeDenial(mode: PermissionMode): PolicyRefusal | null {
    if (this.refusal) return this.refusal
    const ceiling = this.ceiling()
    if (!ceiling || !isPermissionModeAbove(mode, ceiling.value)) return null
    return { code: 'PERMISSION_MODE_ABOVE_LIMIT', message: permissionCeilingMessage(ceiling.source, ceiling.value) }
  }

  providerDenial(provider: AgentId): PolicyRefusal | null {
    if (this.refusal) return this.refusal
    const rule = this.limit('providers')
    if (!rule?.value.allowed || rule.value.allowed.some((allowed) => allowed === provider)) return null
    return { code: 'PROVIDER_NOT_ALLOWED', message: providerDeniedMessage(rule.source, provider) }
  }

  modelDenial(provider: AgentId, model: string): PolicyRefusal | null {
    const providerDenied = this.providerDenial(provider)
    if (providerDenied) return providerDenied
    const rule = this.limit('models')
    const allowed = byProvider(rule?.value, provider)
    if (!rule || !allowed || allowed.includes(model)) return null
    return { code: 'MODEL_NOT_ALLOWED', message: modelDeniedMessage(rule.source, model) }
  }

  appDenial(app: OutsideAppId): PolicyRefusal | null {
    if (this.refusal) return this.refusal
    const rule = this.limit('apps')
    if (!rule || rule.value.allowed.includes(app)) return null
    return { code: 'APP_NOT_ALLOWED', message: appDeniedMessage(rule.source, app) }
  }

  serviceDenial(service: { id: string; name: string }): PolicyRefusal | null {
    if (this.refusal) return this.refusal
    const rule = this.limit('services')
    if (!rule || rule.value.allowed.includes(service.id)) return null
    return { code: 'SERVICE_NOT_ALLOWED', message: serviceDeniedMessage(rule.source, service.name) }
  }

  selectionDenial(provider: AgentId, model?: string | null): PolicyRefusal | null {
    return model ? this.modelDenial(provider, model) : this.providerDenial(provider)
  }

  runDenial(run: RunRequest): PolicyRefusal | null {
    return this.modeDenial(run.mode) ?? this.selectionDenial(run.provider, run.model)
  }

  clampMode(mode: PermissionMode): PermissionMode {
    return clampPermissionMode(mode, this.ceiling()?.value)
  }

  defaultMode(personal: PermissionMode): PermissionMode {
    return this.clampMode(this.setting('defaultPermissionMode')?.value ?? personal)
  }

  launch(provider: AgentId): LaunchPolicy {
    const ceiling = this.ceiling()
    for (const source of this.sources) {
      const pin = byProvider(source.document.sessions?.limits?.providers?.launch, provider)
      if (pin) return { ownsLaunch: ceiling !== null, pin, source }
    }
    return { ownsLaunch: ceiling !== null, pin: null, source: ceiling?.source ?? null }
  }

  withLocks<Values extends object>(values: Values, keys: readonly ManagedSessionSettingKey[]): Values {
    let next: Values | null = null
    for (const key of keys) {
      const rule = this.setting(key)
      if (!rule) continue
      next ??= { ...values }
      Object.assign(next, { [key]: rule.value })
    }
    return next ?? values
  }

  claudeAdminConsoleOrganizations(): readonly string[] | null {
    if (this.refusal) return null
    return this.limit('providers')?.value.claudeAdminConsoleOrganizations ?? null
  }

  syncsAllInsights(): boolean | null {
    return this.limit('insights')?.value.syncAll ?? null
  }

  sessionCloudSync(): ResolvedRule<boolean> | null {
    return this.limit('sessionCloudSync')
  }

  allowsUnverifiedWebhooks(): boolean {
    if (this.refusal) return false
    return this.limit('webhooks')?.value.allowUnverified ?? this.organizationId === LOCAL_POLICY_ORGANIZATION_ID
  }
}

function byProvider<Value>(record: Partial<Record<AgentId, Value>> | undefined, provider: AgentId): Value | undefined {
  const id = AGENT_IDS.find((candidate) => candidate === provider)
  return id && record ? record[id] : undefined
}
