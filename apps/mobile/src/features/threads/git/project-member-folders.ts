import { keepEqual } from "@solus/client-core/keep-equal";
import type { ProjectMemberFolder } from "@solus/contracts/projects";
import { useListened } from "@solus-mobile/app/app-context";
import { useEffect, useMemo } from "react";

import { solus } from "../../../runtime";
import {
  worktreeRepositoryOptions,
  type WorktreeRepositoryOption,
  type WorktreeRepositoryOptions,
} from "../session-repositories";

export interface ProjectMemberFolders {
  readonly folders: readonly ProjectMemberFolder[] | null;
  readonly error: string | null;
}

const NO_MEMBERS: ProjectMemberFolders = Object.freeze({ folders: null, error: null });

export function useProjectMemberFolders(
  hostId: string | null,
  solusProjectId: string | null,
): ProjectMemberFolders {
  useEffect(() => {
    if (solusProjectId !== null) return solus.projects.watchMembers(solusProjectId);
  }, [solusProjectId]);
  const read = useMemo(() => {
    let shown: { revision: number; value: ProjectMemberFolders } | null = null;
    return () => {
      if (hostId === null || solusProjectId === null) return NO_MEMBERS;
      const revision = solus.projects.revision;
      if (shown?.revision === revision) return shown.value;
      const host = solus.projects
        .membersOf(solusProjectId)
        .find((entry) => entry.hostId === hostId);
      const next: ProjectMemberFolders = {
        folders:
          host && (host.state === "ready" || host.isStale)
            ? host.roots.flatMap(({ member, found }) => [...(member ? [member] : []), ...found])
            : null,
        error: host?.error ?? null,
      };
      const value = shown ? keepEqual(next, shown.value) : next;
      shown = { revision, value };
      return value;
    };
  }, [hostId, solusProjectId]);
  return useListened(solus.projects.changes, read);
}

interface WorktreeRepositoryChoices {
  readonly choices: ReadonlyArray<WorktreeRepositoryOption> | null;
  readonly repositories: WorktreeRepositoryOptions | null;
  readonly tracksGitRepositories: boolean;
}

const NO_PROJECT: WorktreeRepositoryChoices = Object.freeze({
  choices: Object.freeze([]),
  repositories: null,
  tracksGitRepositories: false,
});

export function useWorktreeRepositoryChoices(
  folder: {
    readonly hostId: string;
    readonly cwd: string;
    readonly solusProjectId: string | null;
  } | null,
): WorktreeRepositoryChoices {
  const solusProjectId = folder?.solusProjectId ?? null;
  const ofProject = useProjectMemberFolders(folder?.hostId ?? null, solusProjectId).folders;
  const workspaceRoot = folder?.cwd ?? null;
  return useMemo(() => {
    if (workspaceRoot === null || solusProjectId === null) return NO_PROJECT;
    if (ofProject === null) return { choices: null, repositories: null, tracksGitRepositories: true };
    const repositories = worktreeRepositoryOptions(ofProject, workspaceRoot);
    if (repositories === null) return NO_PROJECT;
    return {
      choices: repositories.options,
      repositories,
      tracksGitRepositories: repositories.options.some(
        (option) => option.unavailable === undefined,
      ),
    };
  }, [solusProjectId, ofProject, workspaceRoot]);
}
