import { fitsWorktreeDefault } from "@solus/client-core/projects";
import type { Project, ProjectMemberFolder } from "@solus/contracts/projects";
import {
  hostPathFrom,
  hostPathKey,
  isAbsoluteHostPath,
  sameHostPath,
} from "@solus/contracts/host-path";
import { msg } from "gt-react-native";
import { m, type MessageResolver } from "../../i18n/messages";


type ProjectName = Pick<Project, "id" | "name">;

export interface DraftProject {
  readonly options: readonly ProjectName[];
  readonly solusProjectId: string | null;
  readonly automatic: string | null;
  readonly needsChoice: boolean;
}

export function draftProject(input: {
  readonly projects: readonly ProjectName[];
  readonly isPicked: boolean;
  readonly solusProjectId: string | null;
}): DraftProject {
  const { projects } = input;
  const automatic = projects.length === 1 ? projects[0]!.id : null;
  const isValidPick =
    input.isPicked &&
    (input.solusProjectId === null || projects.some((project) => project.id === input.solusProjectId));
  return {
    options: projects,
    solusProjectId: isValidPick ? input.solusProjectId : automatic,
    automatic,
    needsChoice: projects.length > 1 && !isValidPick,
  };
}

export interface WorktreeRepositoryOption {
  readonly repositoryPath: string;
  readonly name: string;
  readonly relativePath?: string;
  readonly unavailable?: "submodule" | "no-commit";
}

export interface WorktreeRepositoryOptions {
  readonly workingIsRepository: boolean;
  readonly options: readonly WorktreeRepositoryOption[];
}

export function worktreeRepositoryOptions(
  members: readonly ProjectMemberFolder[],
  workingDirectory: string,
): WorktreeRepositoryOptions | null {
  const working = members.find(
    (member) => member.state !== "missing" && sameHostPath(member.path, workingDirectory),
  );
  if (!working) return null;
  return {
    workingIsRepository: working.state === "git",
    options: members.flatMap((member): WorktreeRepositoryOption[] => {
      if (member.state !== "git" || sameHostPath(member.path, working.path)) return [];
      const relativePath = hostPathFrom(working.path, member.path);
      if (isAbsoluteHostPath(relativePath)) return [];
      const named: WorktreeRepositoryOption = { repositoryPath: member.path, name: member.name };
      const isInside =
        relativePath !== "" && relativePath !== ".." && !relativePath.startsWith("../");
      const placed: WorktreeRepositoryOption = isInside ? { ...named, relativePath } : named;
      if (member.submodule) return [{ ...placed, unavailable: "submodule" }];
      return [member.hasCommit ? placed : { ...placed, unavailable: "no-commit" }];
    }),
  };
}

export interface WorktreeRepositoryRunSelection {
  readonly selected: readonly string[];
  readonly label: string;
  readonly needsChoice: boolean;
  readonly strategyRepositories: readonly { readonly path: string }[] | undefined;
  readonly runRepositories: readonly string[] | null;
}

export function resolveWorktreeRepositories(
  input: {
    readonly repositories: WorktreeRepositoryOptions | null;
    readonly chosen: readonly string[] | null;
  },
  resolve: MessageResolver = m,
): WorktreeRepositoryRunSelection {
  const { repositories, chosen } = input;
  if (repositories === null) {
    return {
      selected: chosen ?? [],
      label: resolve(msg("Repositories")),
      needsChoice: false,
      strategyRepositories: chosen?.map((path) => ({ path })),
      runRepositories: chosen,
    };
  }
  const available = repositories.options.filter((option) => option.unavailable === undefined);
  const takesAllByDefault = fitsWorktreeDefault(
    available.length,
    repositories.workingIsRepository,
  );
  const wanted = chosen === null ? null : new Set(chosen.map(hostPathKey));
  const selected = available.flatMap((option) =>
    (wanted === null ? takesAllByDefault : wanted.has(hostPathKey(option.repositoryPath)))
      ? [option.repositoryPath]
      : [],
  );
  const needsChoice = chosen === null && !takesAllByDefault && available.length > 0;
  return {
    selected,
    label: needsChoice
      ? resolve(msg("Choose repositories"))
      : selected.length === 0
        ? resolve(msg("No repositories"))
        : selected.length !== 1 && selected.length === available.length
          ? resolve(msg("All repositories"))
          : resolve(
              msg("{count, plural, one {{count} repository} other {{count} repositories}}", {
                count: selected.length,
              }),
            ),
    needsChoice,
    strategyRepositories: chosen === null ? undefined : selected.map((path) => ({ path })),
    runRepositories: chosen === null ? null : selected,
  };
}
