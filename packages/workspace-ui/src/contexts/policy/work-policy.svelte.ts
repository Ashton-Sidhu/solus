import { LOCAL_POLICY_ORGANIZATION_ID } from '@solus/contracts/policy'
import { HostPolicies, type WorkPolicy } from '@solus/contracts/host-policies'
import { hosts } from '../hosts/hosts.svelte'
import { organizationSelection } from '../connections/organization-selection.store.svelte'

export function policiesOn(serverId: string): HostPolicies {
  return hosts.get(serverId).policies ?? HostPolicies.none
}

export function workPolicy(serverId: string, organizationId?: string | null): WorkPolicy {
  const policies = hosts.get(serverId).policies
  if (!policies) return HostPolicies.none.forWork(LOCAL_POLICY_ORGANIZATION_ID)
  return policies.forWork(organizationId ?? organizationSelection.activeOrganizationId)
}
