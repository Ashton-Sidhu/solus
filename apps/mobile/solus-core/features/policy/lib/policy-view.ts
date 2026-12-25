import { HostPolicies, type WorkPolicy } from '@solus/contracts/host-policies'
import {
  isPermissionModeAbove,
  LOCAL_POLICY_ORGANIZATION_ID,
  type ManagedHostKey,
} from '@solus/contracts/policy'
import { type PermissionMode } from '@solus/contracts/types'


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
  sessionRepositoryRetentionDays: 'Session copy retention',
  solusTools: 'Solus tools',
  continueSessionsAfterHostRestart: 'Continuing sessions after a restart',
  updates: 'Solus updates',
} satisfies Record<ManagedHostKey, string>

export function hostLockMessage(policies: HostPolicies | null | undefined, key: ManagedHostKey): string | null {
  return policies?.hostSettingLock(key, HOST_KEY_LABELS[key])?.message ?? null
}


export function updatesLockMessage(policies: HostPolicies | null | undefined): string | null {
  return policies?.updatesManagedMessage() ?? null
}






















