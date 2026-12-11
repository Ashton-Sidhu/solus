export interface GitRepositoryTarget {
  readonly key: string;
  readonly cwd: string;
  readonly name: string;
}

export type GitRepositoryRouteParams = {
  readonly repositoryCwd?: string;
  readonly repositoryName?: string;
};

function folderName(cwd: string): string {
  return cwd.replaceAll("\\", "/").split("/").findLast(Boolean) ?? cwd;
}

export function gitRepositoryTargetFromRoute(
  params: GitRepositoryRouteParams,
): GitRepositoryTarget | undefined {
  const cwd = params.repositoryCwd?.trim() ?? "";
  if (cwd.length === 0) return undefined;
  const name = params.repositoryName?.trim() ?? "";
  return { key: cwd, cwd, name: name.length > 0 ? name : folderName(cwd) };
}

export function gitRepositoryRouteParams(
  repository: GitRepositoryTarget | undefined,
): GitRepositoryRouteParams {
  return repository === undefined
    ? {}
    : { repositoryCwd: repository.cwd, repositoryName: repository.name };
}
