import type { MachineKind } from '@solus/contracts/uplink'
import type { HostOrganizationsStatus } from '@solus/contracts/organization-scope'
import type { HostPolicies } from '@solus/contracts/host-policies'


export function machineKindLabel(kind: MachineKind): string {
  switch (kind) {
    case 'personal': return 'Personal computer'
    case 'cloud': return 'Cloud host'
  }
}

export interface OrganizationRow {
  organizationId: string
  name: string
  shared: boolean
  insightsManaged: boolean
  insightsOptedIn: boolean
  personalHostsNotAllowed: boolean
}

export function organizationRows(status: HostOrganizationsStatus, policies: HostPolicies | null): OrganizationRow[] {
  return status.organizations.map((organization) => ({
    organizationId: organization.organizationId,
    name: organization.name,
    shared: organization.shared,
    insightsManaged: policies?.forWork(organization.organizationId).syncsAllInsights() === true || (status.kind === 'cloud' && organization.shared),
    insightsOptedIn: status.insightsOptIn.includes(organization.organizationId),
    personalHostsNotAllowed: !organization.hostRules.allowsPersonalHosts && status.kind === 'personal',
  }))
}

export function deliverySummary(status: HostOrganizationsStatus): string | null {
  const waiting = status.delivery.filter((entry) => entry.pending > 0 || entry.failed > 0).map((entry) => {
    const name = status.organizations.find((organization) => organization.organizationId === entry.organizationId)?.name ?? 'Unknown organization'
    return `${name}: ${entry.pending} waiting${entry.failed ? `, ${entry.failed} refused` : ''}`
  })
  if (!waiting.length && !status.deliveryError) return null
  return [...waiting, ...(status.deliveryError ? [`Last error: ${status.deliveryError}`] : [])].join(' · ')
}

export function organizationDetail(row: OrganizationRow): string {
  const parts = [row.shared ? 'Shared with this computer' : 'Not shared with this computer']
  if (row.personalHostsNotAllowed) parts.push('Personal computers: not allowed')
  return parts.join(' · ')
}

export function insightsDetail(row: OrganizationRow): string {
  if (row.insightsManaged) return 'Sync all Insights: On — managed by the organization'
  return row.insightsOptedIn
    ? 'Sync all Insights: Off — this computer sends its Insights for this organization'
    : 'Sync all Insights: Off'
}
