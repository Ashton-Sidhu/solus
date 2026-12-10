import { keepEqual } from "@solus/client-core/keep-equal";
import { projectIdFromScope, projectRepositoryCheckouts, projectScopeKey } from "@solus/client-core/projects";
import { useListened } from "@solus-mobile/app/app-context";
import type { ProjectHostFolders } from "@solus-mobile/features/projects/projects";
import type { Project } from "@solus/contracts/projects";
import { ProjectId, type EnvironmentId, type ProjectTrackedFolder } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { useEffect, useMemo } from "react";
import {
  projectFolderRows,
  memberFoldersOf,
  projectScannedFolders,
  folderPageProjects,
  type ProjectFolderRow,
  type ProjectCheckout,
  type FolderPageProjects,
} from "./project-rows";
import { hostCommand } from "./host-command";
import { solus } from "./runtime";


interface ProjectHostTarget {
  readonly environmentId: EnvironmentId;
  readonly input: { readonly solusProjectId: string };
}

function onHost(
  hosts: readonly ProjectHostFolders[],
  hostId: string,
): ProjectHostFolders | undefined {
  return hosts.find((host) => host.hostId === hostId);
}

function hostAnswer<A>(select: (hosts: readonly ProjectHostFolders[], hostId: string) => A) {
  const family = Atom.family((key: string) => {
    const [hostId, solusProjectId]: [string, string] = JSON.parse(key);
    const read = () => {
      const hosts = solus.projects.membersOf(solusProjectId);
      return { value: select(hosts, hostId), waiting: onHost(hosts, hostId)?.state === "loading" };
    };
    return Atom.readable(
      (get) => {
        let shown = read();
        let isDisposed = false;
        let stop: (() => void) | undefined;
        queueMicrotask(() => {
          if (!isDisposed) stop = solus.projects.watchMembers(solusProjectId);
        });
        get.addFinalizer(() => {
          isDisposed = true;
          stop?.();
        });
        get.addFinalizer(
          solus.projects.changes.subscribe(() => {
            const next = read();
            const value = keepEqual(next.value, shown.value);
            if (value === shown.value && next.waiting === shown.waiting) return;
            shown = { value, waiting: next.waiting };
            get.setSelf(AsyncResult.success<A, Error>(value, { waiting: next.waiting }));
          }),
        );
        return AsyncResult.success<A, Error>(shown.value, { waiting: shown.waiting });
      },
      () => void solus.projects.refreshMembers(solusProjectId),
    );
  });
  return (target: ProjectHostTarget) =>
    family(JSON.stringify([target.environmentId, target.input.solusProjectId]));
}

function readyHostId(hostId: string): string {
  const host = solus.projects.hosts().find((entry) => entry.hostId === hostId);
  if (!host?.isReady) throw new Error("This host is not ready. Wait until it is connected, then try again.");
  return host.hostId;
}

export const projectFolders = {
  listFolders: hostAnswer((hosts, hostId) => ({ folders: projectFolderRows(hosts, hostId) })),
  members: hostAnswer((hosts, hostId) => memberFoldersOf(onHost(hosts, hostId))),
  scanFolders: hostAnswer((hosts, hostId) => ({
    folders: projectScannedFolders(onHost(hosts, hostId)),
  })),
  update: hostCommand(
    "projects.folders.update",
    "host.use",
    async (
      environmentId,
      input: {
        readonly solusProjectId: string;
        readonly trackFolders?: readonly Pick<ProjectTrackedFolder, "path" | "name">[];
        readonly untrackFolders?: readonly Pick<ProjectFolderRow, "path" | "otherHost">[];
      },
    ) => {
      for (const folder of input.trackFolders ?? []) {
        await solus.projects.addRoot(input.solusProjectId, { hostId: environmentId, path: folder.path });
      }
      for (const folder of input.untrackFolders ?? []) {
        await solus.projects.removeRoot(input.solusProjectId, {
          hostId: folder.otherHost?.hostId ?? readyHostId(environmentId),
          path: folder.path,
        });
      }
    },
  ),
};

function shownAnswers<A>() {
  const held = new Map<string, { revision: number; value: A }>();
  return (key: string, read: () => A): A => {
    const last = held.get(key);
    const revision = solus.projects.revision;
    if (last?.revision === revision) return last.value;
    const next = read();
    const value = last ? keepEqual(next, last.value) : next;
    held.set(key, { revision, value });
    return value;
  };
}

const folderProjects = shownAnswers<readonly Project[]>();
const pageProjects = shownAnswers<FolderPageProjects>();

export function readFolderProjects(hostId: string, path: string): readonly Project[] {
  return folderProjects(JSON.stringify([hostId, path]), () =>
    solus.projects.projectsOfFolder(hostId, path),
  );
}

export function readFolderPageProjects(
  checkouts: readonly ProjectCheckout[],
): FolderPageProjects {
  return pageProjects(
    JSON.stringify(checkouts.map((checkout) => [checkout.hostId, checkout.path])),
    () => folderPageProjects(solus.projects, checkouts),
  );
}

export function usePullRequestProject(
  scope: string | undefined,
  environmentId: string | null,
  environments: readonly { environmentId: EnvironmentId; isEnabled: boolean }[],
) {
  const solusProjectId = projectIdFromScope(scope);
  const projects = useListened(solus.projects.changes, () => solus.projects.projects());
  const revision = useListened(solus.projects.changes, () => solusProjectId ? solus.projects.revision : 0);
  useEffect(() => {
    if (solusProjectId) return solus.projects.watchMembers(solusProjectId);
  }, [solusProjectId]);
  return useMemo(() => {
    const hosts = solusProjectId ? solus.projects.membersOf(solusProjectId).filter(
      (host) => (!environmentId || host.hostId === environmentId) &&
        environments.some((environment) => environment.isEnabled && environment.environmentId === host.hostId),
    ) : [];
    const reachable = hosts.filter((host) => host.presence === "ready");
    const pathsByHost = new Map<string, ProjectId[]>();
    for (const { host, path } of projectRepositoryCheckouts(reachable)) {
      const paths = pathsByHost.get(host.hostId) ?? [];
      paths.push(ProjectId.make(path));
      pathsByHost.set(host.hostId, paths);
    }
    return {
      solusProjectId,
      exists: projects.some((project) => project.id === solusProjectId),
      choices: projects.map((project) => ({
        id: projectScopeKey(project.id),
        title: `${project.name} (project)`,
        environmentId: "",
      })),
      pathsByHost,
      hasReachableHost: reachable.length > 0,
      loading: reachable.some((host) => host.state === "idle" || host.state === "loading"),
      errors: reachable.flatMap((host) => host.error ? [{ hostId: host.hostId, message: host.error }] : []),
    };
  }, [solusProjectId, projects, environmentId, environments, revision]);
}
