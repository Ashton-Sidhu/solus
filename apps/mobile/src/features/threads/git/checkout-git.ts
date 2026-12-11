import type { CheckoutStatus } from "@solus-mobile/features/git/checkout-git";
import type { SessionFolder } from "@solus/contracts/projects";
import { sameHostPath } from "@solus/contracts/host-path";
import {
  gitRepositoryTargetFromRoute,
  type GitRepositoryRouteParams,
  type GitRepositoryTarget,
} from "./git-repository-target";

export function checkoutBranch(status: Pick<CheckoutStatus, "isRepo" | "refName"> | null | undefined) {
  if (status == null) return { kind: "unknown" } as const;
  if (status.isRepo === false) return { kind: "no-repository" } as const;
  return status.refName === null
    ? ({ kind: "detached" } as const)
    : ({ kind: "branch", name: status.refName } as const);
}

export interface CheckoutGitTarget {
  readonly cwd: string;
  readonly repository: GitRepositoryTarget | undefined;
  readonly folder: SessionFolder | undefined;
}

export function checkoutGitTarget(
  workingDirectory: string,
  folders: readonly SessionFolder[],
  params: GitRepositoryRouteParams,
): CheckoutGitTarget {
  const repository = gitRepositoryTargetFromRoute(params);
  if (repository === undefined || sameHostPath(repository.cwd, workingDirectory)) {
    return { cwd: workingDirectory, repository: undefined, folder: undefined };
  }
  return {
    cwd: repository.cwd,
    repository,
    folder: folders.find((folder) => sameHostPath(folder.path, repository.cwd)),
  };
}
