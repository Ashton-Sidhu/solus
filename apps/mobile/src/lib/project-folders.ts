import { keepEqual } from "@solus/client-core/keep-equal";
import { projectIdFromScope, projectRepositoryCheckouts, projectScopeKey } from "@solus/client-core/projects";
import { useListened } from "@solus-mobile/app/app-context";
import type { PullRequestFolder } from "@solus-mobile/features/prs/pull-request-directory";
import type { Project } from "@solus/contracts/projects";
import { useEffect, useMemo } from "react";
import { folderPageProjects, type ProjectCheckout, type FolderPageProjects } from "./project-rows";
import { solus } from "../runtime";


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
  environments: readonly { environmentId: string; isEnabled: boolean }[],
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
    const foldersByHost = new Map<string, PullRequestFolder[]>();
    for (const host of reachable) {
      const folders = projectRepositoryCheckouts([host]).map(({ path, name, repositoryKey }) => ({
        path, folderName: name, repositoryKey,
      }));
      if (folders.length) foldersByHost.set(host.hostId, folders);
    }
    return {
      solusProjectId,
      exists: projects.some((project) => project.id === solusProjectId),
      choices: projects.map((project) => ({
        id: projectScopeKey(project.id),
        title: `${project.name} (project)`,
        environmentId: "",
      })),
      foldersByHost,
      hasReachableHost: reachable.length > 0,
      loading: reachable.some((host) => host.state === "idle" || host.state === "loading"),
      errors: reachable.flatMap((host) => host.error ? [{ hostId: host.hostId, message: host.error }] : []),
    };
  }, [solusProjectId, projects, environmentId, environments, revision]);
}
