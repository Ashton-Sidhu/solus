import { isSolusApiId } from '@solus/contracts/uplink'


export const LOCAL_ORGANIZATION_ID = 'local'

export function visibleInWindow(organizationId: string | undefined, activeOrganizationId: string | null, usesFilter = true): boolean {
  if (!usesFilter || organizationId === undefined || organizationId === LOCAL_ORGANIZATION_ID) return true
  return organizationId === activeOrganizationId
}

export function usesWindowFilter(serverId: string | null | undefined, cloudHostIds: ReadonlySet<string>): boolean {
  return !serverId || isSolusApiId(serverId) || cloudHostIds.has(serverId)
}
