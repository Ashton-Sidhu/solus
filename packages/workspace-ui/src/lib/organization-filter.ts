import { usesWindowFilter, visibleInWindow } from '@solus/client-core/organization-filter'
import { hostCatalog } from '@solus/client-core/host-catalog'

export { LOCAL_ORGANIZATION_ID, visibleInWindow } from '@solus/client-core/organization-filter'

export function recordVisibleInWindow(organizationId: string | undefined, activeOrganizationId: string | null, serverId: string | null | undefined): boolean {
  return visibleInWindow(organizationId, activeOrganizationId, usesWindowFilter(serverId, hostCatalog.cloudHostIds()))
}

export function savesSessionsToCloud(organizationId: string): boolean {
  return hostCatalog.workspaces().find((workspace) => workspace.organizationId === organizationId)?.sessionCloudSync !== false
}
