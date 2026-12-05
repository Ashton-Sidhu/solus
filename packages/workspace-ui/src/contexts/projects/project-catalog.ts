import { worktreeProjectRoot } from '@solus/contracts/types'
import { hostKey } from '@solus/client-core/host-key'
import { localProjectParts, projectKeyLabel, projectKeyOf } from '@solus/client-core/project-identity'
import type { ListProjectOption } from '../../components/ui/list-page/list-page'
import { trimTrailingSeparators } from '@solus/contracts/host-path'

export interface ProjectRef {
  serverId: string
  projectRoot: string
}

export type ProjectPageScope =
  | { kind: 'all' }
  | { kind: 'project'; key: string; checkout: ProjectRef | null }

export interface ProjectCatalogEntry extends ProjectRef {
  label: string
  lastSeenAt: number
  repositoryKey?: string | null
}

export interface LogicalProject {
  key: string
  label: string
  checkouts: ProjectCatalogEntry[]
}

export function groupLogicalProjects(checkouts: readonly ProjectCatalogEntry[]): LogicalProject[] {
  const byKey = new Map<string, LogicalProject>()
  for (const checkout of checkouts) {
    const key = logicalProjectKeyFor(checkout)
    const project = byKey.get(key)
    if (project) project.checkouts.push(checkout)
    else byKey.set(key, { key, label: checkout.label, checkouts: [checkout] })
  }
  const lastSeen = (project: LogicalProject) => Math.max(0, ...project.checkouts.map((checkout) => checkout.lastSeenAt))
  return [...byKey.values()].sort((a, b) => lastSeen(b) - lastSeen(a) || a.label.localeCompare(b.label))
}

export function representativeCheckout(
  project: Pick<LogicalProject, 'checkouts'>,
  isConnected: (serverId: string) => boolean,
): ProjectRef | null {
  const checkout = project.checkouts.find((entry) => isConnected(entry.serverId)) ?? project.checkouts[0]
  return checkout ? { serverId: checkout.serverId, projectRoot: checkout.projectRoot } : null
}

export function scopeForProject(project: LogicalProject, isConnected: (serverId: string) => boolean): ProjectPageScope {
  return { kind: 'project', key: project.key, checkout: representativeCheckout(project, isConnected) }
}

export function projectScopeOptions(
  projects: readonly LogicalProject[],
  isConnected: (serverId: string) => boolean,
  cloudServerId: string | null,
): ListProjectOption[] {
  return projectOptionsFor(projects.map((project) => project.key), projects, isConnected, cloudServerId)
}

export function projectOptionsFor(
  projectKeys: Iterable<string>,
  projects: readonly LogicalProject[],
  isConnected: (serverId: string) => boolean,
  cloudServerId: string | null,
): ListProjectOption[] {
  const byKey = new Map(projects.map((project) => [project.key, project]))
  const options: ListProjectOption[] = []
  const listed = new Set<string>()
  for (const key of projectKeys) {
    if (listed.has(key)) continue
    listed.add(key)
    const project = byKey.get(key)
    const option = project
      ? knownProjectOption(project, isConnected)
      : unknownProjectOption(key, isConnected, cloudServerId)
    if (option) options.push(option)
  }
  return options
}

function knownProjectOption(project: LogicalProject, isConnected: (serverId: string) => boolean): ListProjectOption | null {
  const checkout = representativeCheckout(project, isConnected)
  if (!checkout) return null
  return {
    key: project.key,
    projectKey: checkout.projectRoot,
    serverId: checkout.serverId,
    label: project.label,
    available: project.checkouts.some((entry) => isConnected(entry.serverId)),
    removable: true,
    localOnly: project.checkouts.every((entry) => entry.repositoryKey === null),
  }
}

function unknownProjectOption(
  key: string,
  isConnected: (serverId: string) => boolean,
  cloudServerId: string | null,
): ListProjectOption {
  const local = localProjectParts(key)
  return {
    key,
    projectKey: local?.path ?? key,
    serverId: local?.serverId ?? cloudServerId ?? '',
    label: projectKeyLabel(key),
    available: local ? isConnected(local.serverId) : true,
  }
}

export function logicalProjectKeyFor(checkout: Pick<ProjectCatalogEntry, 'serverId' | 'projectRoot' | 'repositoryKey'>): string {
  return projectKeyOf({ serverId: checkout.serverId, path: checkout.projectRoot, repositoryKey: checkout.repositoryKey })
}

export function normalizeProjectRoot(path: string): string {
  const stripped = worktreeProjectRoot(path)
  return trimTrailingSeparators(stripped)
}

export function projectRefKey(ref: ProjectRef): string {
  return hostKey(ref.serverId, ref.projectRoot)
}
