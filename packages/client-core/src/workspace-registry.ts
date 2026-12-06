
import { solusApiId, type DirectoryWorkspace } from '@solus/contracts/uplink'
import { windowOrganizationSelection } from './organization-selection'
import type { SolusServerTarget } from './server-connection'

export interface KnownWorkspace extends DirectoryWorkspace {
  directoryUrl: string
}

export function ambiguousOrganizationIds(workspaces: readonly KnownWorkspace[]): Set<string> {
  const directoryOf = new Map<string, string>()
  const ambiguous = new Set<string>()
  for (const workspace of workspaces) {
    const seen = directoryOf.get(workspace.organizationId)
    if (seen !== undefined && seen !== workspace.directoryUrl) ambiguous.add(workspace.organizationId)
    directoryOf.set(workspace.organizationId, workspace.directoryUrl)
  }
  return ambiguous
}

export function workspaceFor(workspaces: readonly KnownWorkspace[], serviceId: string): KnownWorkspace | null {
  const matches = workspaces.filter((workspace) => solusApiId(workspace.organizationId) === serviceId)
  if (matches.length === 0 || ambiguousOrganizationIds(matches).size > 0) return null
  return matches[0]!
}

export function activeWorkspace(
  workspaces: readonly KnownWorkspace[],
): KnownWorkspace | null {
  const organizationId = windowOrganizationSelection.organizationIdIn(workspaces)
  return workspaces.find((workspace) => workspace.organizationId === organizationId) ?? null
}

export function workspaceTarget(workspace: KnownWorkspace): SolusServerTarget {
  const id = solusApiId(workspace.organizationId)
  const routes = workspace.routes.filter((route) => route.kind === 'tunnel')
  return {
    id,
    label: workspace.label,
    url: routes[0]?.url ?? '',
    local: false,
    routes,
    uplink: { hostId: id, directoryUrl: workspace.directoryUrl, organizationIds: [workspace.organizationId] },
  }
}
