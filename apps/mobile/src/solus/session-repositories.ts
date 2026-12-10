import { fitsWorktreeDefault } from "@solus/client-core/projects";
import type { Project, ProjectMemberFolder, SessionFolder } from "@solus/contracts/projects";
import type { DiffRequest, TurnSnapshot } from "@solus/contracts/git-types";
import {
  hostPathFrom,
  hostPathKey,
  isAbsoluteHostPath,
  sameHostPath,
} from "@solus/contracts/host-path";
import type { SessionChangeSummary } from "@solus/contracts/session-digest";
import {
  threadRepositorySections,
  type PinnedThreadRepository,
  type ThreadRepositorySection,
  type WorktreeRepositoryChoice,
  type WorktreeRepositorySelection,
} from "@t3tools/client-runtime/state/thread-repositories";
import { CheckpointScopeId } from "@t3tools/contracts";
import { msg } from "gt-react-native";
import { m, type MessageResolver } from "../i18n/messages";
import { reviewTurnDiffText } from "../state/reviewTurnDiffs";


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

export interface WorktreeRepositoryOption extends WorktreeRepositoryChoice {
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

export interface WorktreeRepositoryRunSelection extends WorktreeRepositorySelection {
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

export type SessionFolderMark = "worktree" | "attached" | "created" | "observed";

export function sessionFolderMark(folder: SessionFolder): SessionFolderMark | null {
  if (!sameHostPath(folder.path, folder.repositoryPath)) return "worktree";
  return folder.source === "codebase" ? null : folder.source;
}

export function sessionFolderMarkText(
  mark: SessionFolderMark,
  resolve: MessageResolver = m,
): string {
  switch (mark) {
    case "worktree":
      return resolve(
        msg("Worktree", {
          $context:
            "mark of a repository row: the session works in its own worktree of the repository",
        }),
      );
    case "attached":
      return resolve(
        msg("Attached", {
          $context: "mark of a repository row: a folder that was attached to the session",
        }),
      );
    case "created":
      return resolve(
        msg("Created", { $context: "mark of a repository row: a folder that the session made" }),
      );
    case "observed":
      return resolve(
        msg("Not attached", {
          $context:
            "mark of a repository row: the session changed the folder, but the agent was not given the folder",
        }),
      );
  }
}

export interface SessionFolderActions {
  readonly tracksWithGit: boolean;
  readonly attaches: boolean;
  readonly detaches: boolean;
}

export function sessionFolderActions(folder: SessionFolder): SessionFolderActions {
  return {
    tracksWithGit: folder.state === "plain",
    attaches: !folder.granted,
    detaches: folder.granted && folder.source === "attached",
  };
}

export interface SessionRepositorySection extends ThreadRepositorySection {
  readonly folder: SessionFolder | null;
}

export interface SessionRepositorySections {
  readonly visible: readonly SessionRepositorySection[];
  readonly hidden: readonly SessionRepositorySection[];
}

export function sessionRepositorySections(input: {
  readonly folders: readonly SessionFolder[];
  readonly pinned: readonly PinnedThreadRepository[];
  readonly threadCwd: string | null;
  readonly showAll: boolean;
  readonly worksInTaskFolder: boolean;
}): SessionRepositorySections {
  const folderByKey = new Map(input.folders.map((folder) => [folder.path, folder]));
  const sections = threadRepositorySections({
    changed: input.folders.map((folder) => ({
      scopeId: CheckpointScopeId.make(folder.path),
      name: folder.name,
      repositoryPath: folder.path,
      cwd: folder.path,
    })),
    pinned: input.worksInTaskFolder ? [] : input.pinned,
    threadCwd: input.threadCwd,
    showAll: input.showAll,
  });
  const withFolder = (section: ThreadRepositorySection): SessionRepositorySection => ({
    ...section,
    folder: section.origin === "pinned" ? null : (folderByKey.get(section.key) ?? null),
  });
  return { visible: sections.visible.map(withFolder), hidden: sections.hidden.map(withFolder) };
}

export function addableWorktreeRepositories(
  candidates: readonly ProjectMemberFolder[],
): PinnedThreadRepository[] {
  return candidates.map((member) => ({ repositoryPath: member.path, name: member.name }));
}

export function pinnableRepositories(input: {
  readonly members: readonly Pick<ProjectMemberFolder, "path" | "name" | "state">[];
  readonly sections: SessionRepositorySections;
  readonly threadCwd: string | null;
}): PinnedThreadRepository[] {
  const shown = new Set(
    [...input.sections.visible, ...input.sections.hidden].map((section) =>
      hostPathKey(section.key),
    ),
  );
  return input.members.flatMap((member) =>
    member.state !== "git" ||
    (input.threadCwd !== null && sameHostPath(member.path, input.threadCwd)) ||
    shown.has(hostPathKey(member.path))
      ? []
      : [{ repositoryPath: member.path, name: member.name }],
  );
}

export const REVIEW_ROOT_REPOSITORY = ".";

export interface ReviewRepository {
  readonly key: string;
  readonly name: string;
  readonly relativePath: string;
  readonly repositoryPath: string | undefined;
}

export function reviewRepositories(input: {
  readonly workingDirectory: string;
  readonly rootName: string;
  readonly folders: readonly SessionFolder[];
  readonly summary: Pick<SessionChangeSummary, "repositories"> | null;
}): ReviewRepository[] {
  const byRepository = new Map<string, SessionFolder>();
  for (const folder of input.folders) {
    if (folder.state !== "git") continue;
    const key = hostPathKey(folder.repositoryPath);
    if (!byRepository.has(key)) byRepository.set(key, folder);
  }
  if (byRepository.size === 0) return [];
  const changed = input.summary?.repositories ?? [];
  const changedNames = new Map(
    changed.map((repository) => [hostPathKey(repository.repositoryPath), repository.name]),
  );
  const ordered = [
    ...changed.flatMap((repository) => {
      const folder = byRepository.get(hostPathKey(repository.repositoryPath));
      return folder ? [folder] : [];
    }),
    ...[...byRepository.values()].filter(
      (folder) => !changedNames.has(hostPathKey(folder.repositoryPath)),
    ),
  ];
  return [
    {
      key: REVIEW_ROOT_REPOSITORY,
      name: input.rootName,
      relativePath: "",
      repositoryPath: undefined,
    },
    ...ordered.flatMap((folder): ReviewRepository[] => {
      const relativePath = hostPathFrom(input.workingDirectory, folder.path);
      if (!relativePath || isAbsoluteHostPath(relativePath)) return [];
      return [
        {
          key: folder.repositoryPath,
          name: changedNames.get(hostPathKey(folder.repositoryPath)) ?? folder.name,
          relativePath,
          repositoryPath: folder.path,
        },
      ];
    }),
  ];
}

export interface ReviewTurn {
  readonly id: string;
  readonly timestamp: number;
  readonly userMessagePreview: string;
  readonly indexes: Readonly<{ [repositoryKey: string]: number }>;
}

export function joinTurnsByTrace(
  repositories: readonly {
    readonly key: string;
    readonly snapshots: readonly Pick<
      TurnSnapshot,
      "index" | "timestamp" | "userMessagePreview" | "traceId"
    >[];
  }[],
): ReviewTurn[] {
  const turns = new Map<
    string,
    {
      id: string;
      timestamp: number;
      userMessagePreview: string;
      indexes: { [key: string]: number };
    }
  >();
  for (const repository of repositories) {
    for (const snapshot of repository.snapshots) {
      const id = snapshot.traceId ?? `${repository.key}\u0000${snapshot.index}`;
      const turn = turns.get(id);
      if (!turn) {
        turns.set(id, {
          id,
          timestamp: snapshot.timestamp,
          userMessagePreview: snapshot.userMessagePreview,
          indexes: { [repository.key]: snapshot.index },
        });
        continue;
      }
      turn.indexes[repository.key] = snapshot.index;
      turn.timestamp = Math.max(turn.timestamp, snapshot.timestamp);
      turn.userMessagePreview ||= snapshot.userMessagePreview;
    }
  }
  return [...turns.values()].sort((a, b) => b.timestamp - a.timestamp);
}

export type ReviewSectionScope =
  | { readonly kind: "branch" | "working-tree" | "session" }
  | { readonly kind: "turn"; readonly indexes: ReviewTurn["indexes"] };

export interface ReviewDiffRead {
  readonly key: string;
  readonly name: string;
  readonly relativePath: string;
  readonly request: DiffRequest;
}

export function reviewDiffReads(
  repositories: readonly ReviewRepository[],
  scope: ReviewSectionScope,
): ReviewDiffRead[] {
  const targets: readonly ReviewRepository[] =
    repositories.length > 0
      ? repositories
      : [{ key: REVIEW_ROOT_REPOSITORY, name: "", relativePath: "", repositoryPath: undefined }];
  return targets.flatMap((repository): ReviewDiffRead[] => {
    let request: DiffRequest;
    if (scope.kind === "turn") {
      const index = scope.indexes[repository.key];
      if (index === undefined) return [];
      request = { scope: { kind: "turn", index } };
    } else {
      request = { scope: { kind: scope.kind } };
    }
    if (repository.repositoryPath !== undefined) request.repositoryPath = repository.repositoryPath;
    return [
      {
        key: repository.key,
        name: repository.name,
        relativePath: repository.relativePath,
        request,
      },
    ];
  });
}

export interface ReviewSectionPatch {
  readonly diff: string;
  readonly groups:
    | readonly { readonly key: string; readonly name: string; readonly relativePath: string }[]
    | undefined;
}

export function combinedReviewPatch(
  answers: readonly (Pick<ReviewDiffRead, "key" | "name" | "relativePath"> & {
    readonly patch: string | null;
  })[],
): ReviewSectionPatch {
  const changed = answers.filter((answer) => (answer.patch ?? "").trim() !== "");
  const root = changed.find((answer) => answer.relativePath === "");
  const diff = reviewTurnDiffText({
    diff: root?.patch ?? "",
    repositories: changed.flatMap((answer) =>
      answer.relativePath === ""
        ? []
        : [
            {
              name: answer.name,
              repositoryPath: answer.key,
              relativePath: answer.relativePath,
              diff: answer.patch ?? "",
            },
          ],
    ),
  });
  return {
    diff,
    groups:
      changed.length > 1
        ? changed.map(({ key, name, relativePath }) => ({ key, name, relativePath }))
        : undefined,
  };
}
