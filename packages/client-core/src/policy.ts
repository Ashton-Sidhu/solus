import type { HostPolicies, WorkPolicy } from '@solus/contracts/host-policies'
import {
  LOCAL_POLICY_ORGANIZATION_ID,
  policySourceLabel,
  type ManagedSessionSettingKey,
  type ManagedSessionSettings,
} from '@solus/contracts/policy'
import type { AgentId } from '@solus/contracts/types'


export interface ManagedSettingLines {
  lockedEverywhere: boolean
  lines: string[]
}

export function managedSettingLines<K extends ManagedSessionSettingKey>(
  policies: HostPolicies,
  organizations: readonly { organizationId: string; name: string }[],
  key: K,
  describe: (value: Exclude<ManagedSessionSettings[K], undefined>) => string,
): ManagedSettingLines {
  const mdm = policies.forWork(LOCAL_POLICY_ORGANIZATION_ID).setting(key)
  if (mdm) return { lockedEverywhere: true, lines: [`All sessions on this host use ${describe(mdm.value)} (${policySourceLabel(mdm.source)}).`] }
  const lines: string[] = []
  for (const organization of organizations) {
    if (organization.organizationId === LOCAL_POLICY_ORGANIZATION_ID) continue
    const rule = policies.forWork(organization.organizationId).setting(key)
    if (rule) lines.push(`${organization.name} sessions use ${describe(rule.value)} (managed).`)
  }
  return { lockedEverywhere: false, lines }
}

export interface LaunchLock {
  all: boolean
  binaryPath: boolean
  launchArgs: boolean
  environment: string[]
  message: string
}

export function launchLock(work: WorkPolicy, provider: AgentId): LaunchLock | null {
  const ceiling = work.ceiling()
  if (ceiling) {
    return {
      all: true,
      binaryPath: true,
      launchArgs: true,
      environment: [],
      message: `${capitalize(policySourceLabel(ceiling.source))} sets how agents start. Your launch settings do not apply.`,
    }
  }
  const { pin, source } = work.launch(provider)
  if (!pin || !source) return null
  return {
    all: false,
    binaryPath: pin.binaryPath !== undefined,
    launchArgs: pin.launchArgs !== undefined,
    environment: pin.environment?.map((variable) => variable.name) ?? [],
    message: `${capitalize(policySourceLabel(source))} pins some launch settings of this provider.`,
  }
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}
