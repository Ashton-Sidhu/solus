import type { HostPolicies } from '@solus/contracts/host-policies'

export interface UpdatePolicy {
  managedMessage: string | null
  feedUrl: string | null
}

export function updatePolicyOf(policies: HostPolicies): UpdatePolicy {
  return {
    managedMessage: policies.updatesManagedMessage(),
    feedUrl: policies.hostSetting('updates')?.value.feedUrl ?? null,
  }
}
