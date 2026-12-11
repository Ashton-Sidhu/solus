import type { ProjectHost } from "@solus-mobile/features/projects/projects";
import type { Project } from "@solus/contracts/projects";
import { isInsideHostPath } from "@solus/contracts/host-path";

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
