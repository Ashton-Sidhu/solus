import { useMemo } from "react";

import type { EnvironmentId } from "@t3tools/contracts";

import { projectFolders } from "../solus/project-folders";
import {
  worktreeRepositoryOptions,
  type WorktreeRepositoryOption,
  type WorktreeRepositoryOptions,
} from "../solus/session-repositories";
import { useEnvironmentQuery } from "./query";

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
  project: {
    readonly environmentId: EnvironmentId;
    readonly workspaceRoot: string;
    readonly solusProjectId: string | null;
  } | null,
): WorktreeRepositoryChoices {
  const solusProjectId = project?.solusProjectId ?? null;
  const members = useEnvironmentQuery(
    project !== null && solusProjectId !== null
      ? projectFolders.members({ environmentId: project.environmentId, input: { solusProjectId } })
      : null,
  );
  const workspaceRoot = project?.workspaceRoot ?? null;
  const ofProject = members.data;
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
