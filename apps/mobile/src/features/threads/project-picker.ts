import { groupByProject } from "@solus/client-core/project-identity";
import { projectIconSourceOf, type ProjectIconSource } from "@solus/client-core/project-icon";
import { byPickerOrder } from "@solus/client-core/project-picker-order";
import { projectRootKey, projectsHolding } from "@solus/client-core/projects";
import type { SolusFolderShell } from "@solus-mobile/features/threads/thread-directory";
import type { SharedProject } from "@solus/contracts/shared-projects";
import { isChat } from "@solus/contracts/chat";
import type { ProjectHost } from "@solus-mobile/features/projects/projects";
import type { Project } from "@solus/contracts/projects";
import { hostPathBaseName, isInsideHostPath, sameHostPath } from "@solus/contracts/host-path";

export interface DraftProjectContext {
  readonly hostId: string;
  readonly path: string;
  readonly solusProjectId: string | null;
}

export function projectPickerDestinations(
  project: Project,
  hosts: readonly ProjectHost[],
  current?: DraftProjectContext,
) {
  return hosts.flatMap((host) => {
    const roots = project.roots.filter((root) =>
      root.hostId === host.hostId,
    );
    const first = roots[0];
    if (!first) return [];
    const currentPath = host.hostId === current?.hostId ? current.path : undefined;
    const holding = currentPath === undefined ? undefined : roots.find((root) =>
      isInsideHostPath(root.path, currentPath),
    );
    const path = currentPath !== undefined && holding && !holding.container
      ? currentPath
      : (holding ?? first).path;
    return [{ hostId: host.hostId, label: host.label, isReady: host.isReady, path, roots }];
  });
}

export interface ProjectPickerRow {
  key: string;
  name: string;
  searchText: string;
  lastUsed: number;
  selected: boolean;
  hostLabel: string | null;
  icon: ProjectIconSource | null;
  target: { hostId: string; path: string; projectId?: string } | null;
}

export function folderUseTimes(choices: readonly SolusFolderShell[]): ReadonlyMap<string, number> {
  return new Map(choices.map(({ hostId, folder }) => [
    projectRootKey({ hostId, path: folder.path }),
    Date.parse(folder.lastUsedAt) || Date.parse(folder.addedAt) || 0,
  ]));
}

export function projectLastUsed(project: Project, times: ReadonlyMap<string, number>): number {
  return Math.max(0, ...project.roots.map((root) => times.get(projectRootKey(root)) ?? 0)) || project.updatedAt;
}

export function projectPickerRows(
  projects: readonly Project[],
  choices: readonly SolusFolderShell[],
  allHosts: readonly ProjectHost[],
  pinnedIds: readonly string[],
  sharedProjects: readonly SharedProject[],
  preferredHostId: string | null,
  current?: DraftProjectContext,
  hostFilter?: string,
): ProjectPickerRow[] {
  const hosts = hostFilter ? allHosts.filter((host) => host.hostId === hostFilter) : allHosts;
  const rows: ProjectPickerRow[] = [];
  const shared = new Map(sharedProjects.map((project) => [project.id, project]));
  const ready = new Set(hosts.filter((host) => host.isReady).map((host) => host.hostId));
  const folders = choices.filter(({ hostId, folder }) =>
    (!hostFilter || hostId === hostFilter) && folder.path !== "~" && !isChat(folder.path),
  );
  const times = folderUseTimes(folders);
  const linked = new Set<string>();
  for (const project of projects) {
    const key = project.details?.sharedProjectId ?? project.id;
    if (linked.has(key)) continue;
    const destinations = projectPickerDestinations(project, hosts, current);
    if (hostFilter && !destinations.length) continue;
    linked.add(key);
    const destination = destinations.find((host) => host.isReady && host.hostId === preferredHostId)
      ?? destinations.find((host) => host.isReady);
    const item = shared.get(key);
    const name = item?.name ?? project.name;
    rows.push({
      key, name,
      icon: item ? { ...item, roots: project.roots } : projectIconSourceOf(project),
      selected: project.id === current?.solusProjectId,
      searchText: [name, ...destinations.flatMap((host) => [host.label, ...host.roots.map((root) => root.path)])].join(" "),
      lastUsed: projectLastUsed(project, times),
      hostLabel: destination?.hostId === preferredHostId ? null : destination?.label ?? destinations[0]?.label ?? null,
      target: destination ? { hostId: destination.hostId, path: destination.path, projectId: project.id } : null,
    });
  }
  if (!hostFilter) {
    for (const key of new Set(pinnedIds)) {
      const item = shared.get(key);
      if (!item || linked.has(key)) continue;
      rows.push({
        key, name: item.name, searchText: item.name, icon: { ...item, roots: [] },
        selected: false, lastUsed: 0, hostLabel: null, target: null,
      });
    }
  }

  const groups = groupByProject(folders, ({ hostId, folder }) => ({
    serverId: hostId, path: folder.path, repositoryKey: folder.repositoryKey,
  }));
  for (const { key, checkouts } of groups) {
    if (checkouts.some(({ hostId, folder }) => projectsHolding(projects, { hostId, path: folder.path }).length)) continue;
    const online = checkouts.filter(({ hostId }) => ready.has(hostId));
    const active = current && online.find(({ hostId, folder }) =>
      hostId === current.hostId && sameHostPath(current.path, folder.path),
    );
    const chosen = active ?? online.find(({ hostId }) => hostId === preferredHostId) ?? online[0];
    if (!chosen) continue;
    const { hostId, hostLabel, folder } = chosen;
    rows.push({
      key: `folder:${key}`, name: folder.folderName, icon: null,
      searchText: [folder.folderName, key, folder.path, hostLabel].join(" "),
      selected: current?.solusProjectId === null && !!active,
      lastUsed: Math.max(...checkouts.map((entry) => times.get(projectRootKey({ hostId: entry.hostId, path: entry.folder.path })) ?? 0)),
      hostLabel: hostId === preferredHostId ? null : hostLabel,
      target: { hostId, path: folder.path },
    });
  }
  rows.sort(byPickerOrder(pinnedIds));
  if (current && current.path && current.path !== "~" && !isChat(current.path) && ready.has(current.hostId)
    && !projectsHolding(projects, current).length
    && !folders.some(({ hostId, folder }) => hostId === current.hostId && sameHostPath(current.path, folder.path))) {
    rows.unshift({
      key: `current:${current.path}`, name: hostPathBaseName(current.path) || current.path, icon: null,
      searchText: current.path, selected: current.solusProjectId === null, lastUsed: 0, hostLabel: null,
      target: { hostId: current.hostId, path: current.path },
    });
  }
  return rows;
}
