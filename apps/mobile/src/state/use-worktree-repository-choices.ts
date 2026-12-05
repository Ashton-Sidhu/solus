import { useMemo } from "react";

import type { EnvironmentId } from "@t3tools/contracts";

import { codebaseFolders } from "../solus/codebase-folders";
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

const NO_CODEBASE: WorktreeRepositoryChoices = Object.freeze({
  choices: Object.freeze([]),
  repositories: null,
  tracksGitRepositories: false,
});

export function useWorktreeRepositoryChoices(
  project: {
    readonly environmentId: EnvironmentId;
    readonly workspaceRoot: string;
    readonly codebaseId: string | null;
  } | null,
): WorktreeRepositoryChoices {
  const codebaseId = project?.codebaseId ?? null;
  const members = useEnvironmentQuery(
    project !== null && codebaseId !== null
      ? codebaseFolders.members({ environmentId: project.environmentId, input: { codebaseId } })
      : null,
  );
  const workspaceRoot = project?.workspaceRoot ?? null;
  const ofCodebase = members.data;
  return useMemo(() => {
    if (workspaceRoot === null || codebaseId === null) return NO_CODEBASE;
    if (ofCodebase === null) return { choices: null, repositories: null, tracksGitRepositories: true };
    const repositories = worktreeRepositoryOptions(ofCodebase, workspaceRoot);
    if (repositories === null) return NO_CODEBASE;
    return {
      choices: repositories.options,
      repositories,
      tracksGitRepositories: repositories.options.some(
        (option) => option.unavailable === undefined,
      ),
    };
  }, [codebaseId, ofCodebase, workspaceRoot]);
}
