import { mFallback, msg } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";
import {
  repositoryRewindCheckpoint,
  TASK_FOLDER_DEFAULT_REPOSITORIES_MAX,
  type TaskFolder,
} from "@t3tools/contracts";
import type {
  CheckpointScopeId,
  OrchestrationV2Checkpoint,
  OrchestrationV2CheckpointFileTotals,
  OrchestrationV2CheckpointScope,
  OrchestrationV2ThreadProjection,
  RunId,
  ThreadTurnRepositoryDiff,
  VcsStatusResult,
  WorkspaceFolder,
} from "@t3tools/contracts";
import { isAbsolutePath } from "@t3tools/shared/path";

type ChangedFiles = OrchestrationV2Checkpoint["files"];

export interface ThreadRepositoryScope {
  readonly scopeId: CheckpointScopeId;
  readonly name: string;
  readonly repositoryPath: string;
  readonly cwd: string;
  readonly relativePath?: string;
}

export interface TurnRepositoryChanges extends ThreadRepositoryScope {
  readonly files: ChangedFiles;
  readonly filesTotal?: OrchestrationV2CheckpointFileTotals;
  readonly baselineMissing: boolean;
}

interface ChangedFileList {
  readonly files: ChangedFiles;
  readonly filesTotal?: OrchestrationV2CheckpointFileTotals | undefined;
}

export interface TurnChangesSource extends ChangedFileList {
  readonly repositories?: ReadonlyArray<TurnRepositoryChanges> | undefined;
}

export interface TurnChanges {
  readonly rootFiles: ChangedFiles;
  readonly repositories: ReadonlyArray<TurnRepositoryChanges>;
  readonly totals: OrchestrationV2CheckpointFileTotals;
}

export interface TurnDiffSection {
  readonly key: string;
  readonly name: string;
  readonly repositoryPath: string | null;
  readonly relativePath: string;
  readonly diff: string;
}

const ROOT_SECTION_KEY = ".";
const NO_REPOSITORY_CHANGES: ReadonlyArray<TurnRepositoryChanges> = Object.freeze([]);
const NO_TURN_REPOSITORY_CHANGES: ReadonlyMap<
  RunId,
  ReadonlyArray<TurnRepositoryChanges>
> = new Map();

export function isRepositoryCheckpointScope(
  scope: Pick<OrchestrationV2CheckpointScope, "repositoryPath">,
): boolean {
  return typeof scope.repositoryPath === "string";
}

export function repositoryCheckpointScopeIds(
  scopes: ReadonlyArray<Pick<OrchestrationV2CheckpointScope, "id" | "repositoryPath">>,
): ReadonlySet<CheckpointScopeId> {
  return new Set(scopes.flatMap((scope) => (isRepositoryCheckpointScope(scope) ? [scope.id] : [])));
}

export function rewindFileRestore(input: {
  readonly projection: Pick<OrchestrationV2ThreadProjection, "checkpoints" | "checkpointScopes">;
  readonly checkpoint: Pick<OrchestrationV2Checkpoint, "status" | "appRunOrdinal"> | undefined;
  readonly taskFolder: Pick<TaskFolder, "projectIsWorktree"> | null | undefined;
}): "files" | "repositories" | null {
  const { checkpoint, projection } = input;
  if (checkpoint === undefined) return null;
  if (checkpoint.status === "ready") return "files";
  if (checkpoint.status !== "missing" || input.taskFolder?.projectIsWorktree !== false) return null;
  const targetOrdinal = checkpoint.appRunOrdinal ?? 0;
  return projection.checkpointScopes.some(
    (scope) =>
      isRepositoryCheckpointScope(scope) &&
      repositoryRewindCheckpoint(
        projection.checkpoints.filter((candidate) => candidate.scopeId === scope.id),
        targetOrdinal,
      ) !== null,
  )
    ? "repositories"
    : null;
}

function pathSegments(path: string): { root: string; segments: string[] } | undefined {
  const normalized = path.replaceAll("\\", "/");
  const segments = normalized.split("/").filter((segment) => segment.length > 0);
  if (normalized.startsWith("/")) return { root: "/", segments };
  const drive = segments[0];
  if (drive === undefined || !/^[a-zA-Z]:$/.test(drive)) return undefined;
  return { root: drive.toLowerCase(), segments: segments.slice(1) };
}

function relativeFolderPath(from: string, to: string): string | undefined {
  const source = pathSegments(from);
  const target = pathSegments(to);
  if (source === undefined || target === undefined || source.root !== target.root) {
    return undefined;
  }
  const same = (left: string, right: string) =>
    source.root === "/" ? left === right : left.toLowerCase() === right.toLowerCase();
  let shared = 0;
  while (
    shared < source.segments.length &&
    shared < target.segments.length &&
    same(source.segments[shared]!, target.segments[shared]!)
  ) {
    shared += 1;
  }
  return [...source.segments.slice(shared).map(() => ".."), ...target.segments.slice(shared)].join(
    "/",
  );
}

export function isRelativePathInsideFolder(relativePath: string): boolean {
  return relativePath !== ".." && !relativePath.startsWith("../") && !isAbsolutePath(relativePath);
}

function repositoryScope(
  scope: OrchestrationV2CheckpointScope,
  repositoryPath: string,
  threadCwd: string | undefined,
): ThreadRepositoryScope {
  const relativePath =
    threadCwd === undefined ? undefined : relativeFolderPath(threadCwd, scope.cwd);
  return {
    scopeId: scope.id,
    name: scope.label ?? scope.cwd.replaceAll("\\", "/").split("/").findLast(Boolean) ?? scope.cwd,
    repositoryPath,
    cwd: scope.cwd,
    ...(relativePath === undefined ? {} : { relativePath }),
  };
}

function byNameThenPath(left: ThreadRepositoryScope, right: ThreadRepositoryScope): number {
  return (
    left.name.localeCompare(right.name) || left.repositoryPath.localeCompare(right.repositoryPath)
  );
}

export function threadRepositoryScopes(
  projection: Pick<OrchestrationV2ThreadProjection, "checkpointScopes">,
): ReadonlyArray<ThreadRepositoryScope> {
  const scopes = projection.checkpointScopes;
  return scopes
    .flatMap((scope) =>
      scope.repositoryPath === undefined
        ? []
        : [
            repositoryScope(
              scope,
              scope.repositoryPath,
              scopes.find((candidate) => candidate.id === scope.parentScopeId)?.cwd,
            ),
          ],
    )
    .sort(byNameThenPath);
}


const changesByCheckpoint = new WeakMap<
  OrchestrationV2Checkpoint,
  {
    readonly scope: OrchestrationV2CheckpointScope;
    readonly threadCwd: string | undefined;
    readonly changes: TurnRepositoryChanges;
  }
>();
const turnChangesByFirst = new WeakMap<
  TurnRepositoryChanges,
  ReadonlyArray<TurnRepositoryChanges>
>();

export function deriveTurnRepositoryChanges(
  projection: Pick<OrchestrationV2ThreadProjection, "checkpoints" | "checkpointScopes">,
): ReadonlyMap<RunId, ReadonlyArray<TurnRepositoryChanges>> {
  const scopes = projection.checkpointScopes;
  if (!scopes.some(isRepositoryCheckpointScope)) return NO_TURN_REPOSITORY_CHANGES;
  const scopeById = new Map(scopes.map((scope) => [scope.id, scope]));
  const withoutBaseline = new Set<string>();
  for (const checkpoint of projection.checkpoints) {
    if (checkpoint.status === "missing") {
      withoutBaseline.add(`${checkpoint.scopeId}\u0000${checkpoint.ordinalWithinScope + 1}`);
    }
  }
  const byRun = new Map<RunId, TurnRepositoryChanges[]>();
  for (const checkpoint of projection.checkpoints) {
    if (checkpoint.runId === null || checkpoint.status !== "ready") continue;
    const scope = scopeById.get(checkpoint.scopeId);
    if (scope?.repositoryPath === undefined) continue;
    const baselineMissing =
      checkpoint.files.length === 0 &&
      withoutBaseline.has(`${checkpoint.scopeId}\u0000${checkpoint.ordinalWithinScope}`);
    if (checkpoint.files.length === 0 && !baselineMissing) continue;
    const threadCwd =
      scope.parentScopeId === null ? undefined : scopeById.get(scope.parentScopeId)?.cwd;
    const cached = changesByCheckpoint.get(checkpoint);
    let changes = cached?.changes;
    if (
      cached === undefined ||
      changes === undefined ||
      cached.scope !== scope ||
      cached.threadCwd !== threadCwd ||
      changes.baselineMissing !== baselineMissing
    ) {
      changes = {
        ...repositoryScope(scope, scope.repositoryPath, threadCwd),
        files: checkpoint.files,
        ...(checkpoint.filesTotal === undefined ? {} : { filesTotal: checkpoint.filesTotal }),
        baselineMissing,
      };
      changesByCheckpoint.set(checkpoint, { scope, threadCwd, changes });
    }
    const forRun = byRun.get(checkpoint.runId);
    if (forRun === undefined) byRun.set(checkpoint.runId, [changes]);
    else forRun.push(changes);
  }
  const stable = new Map<RunId, ReadonlyArray<TurnRepositoryChanges>>();
  for (const [runId, repositories] of byRun) {
    repositories.sort(byNameThenPath);
    const first = repositories[0]!;
    const previous = turnChangesByFirst.get(first);
    if (
      previous !== undefined &&
      previous.length === repositories.length &&
      previous.every((entry, index) => entry === repositories[index])
    ) {
      stable.set(runId, previous);
    } else {
      turnChangesByFirst.set(first, repositories);
      stable.set(runId, repositories);
    }
  }
  return stable;
}

function changedFileTotals(list: ChangedFileList): OrchestrationV2CheckpointFileTotals {
  if (list.filesTotal !== undefined) return list.filesTotal;
  let additions = 0;
  let deletions = 0;
  for (const file of list.files) {
    additions += file.additions;
    deletions += file.deletions;
  }
  return { count: list.files.length, additions, deletions };
}

export function turnChanges(turn: TurnChangesSource): TurnChanges {
  const repositories = turn.repositories ?? NO_REPOSITORY_CHANGES;
  const totals = { ...changedFileTotals(turn) };
  for (const repository of repositories) {
    const repositoryTotals = changedFileTotals(repository);
    totals.count += repositoryTotals.count;
    totals.additions += repositoryTotals.additions;
    totals.deletions += repositoryTotals.deletions;
  }
  return { rootFiles: turn.files, repositories, totals };
}

export function turnHasChanges(turn: TurnChangesSource): boolean {
  return turn.files.length > 0 || (turn.repositories?.length ?? 0) > 0;
}

export function repositoryFilePath(relativePath: string, filePath: string): string {
  return relativePath === "" || relativePath === "." ? filePath : `${relativePath}/${filePath}`;
}

export function turnDiffSections(
  diff: {
    readonly diff: string;
    readonly repositories?: ReadonlyArray<ThreadTurnRepositoryDiff> | undefined;
  },
  rootName: string,
): ReadonlyArray<TurnDiffSection> {
  const root: ReadonlyArray<TurnDiffSection> =
    diff.diff.trim() === ""
      ? []
      : [
          {
            key: ROOT_SECTION_KEY,
            name: rootName,
            repositoryPath: null,
            relativePath: "",
            diff: diff.diff,
          },
        ];
  return [
    ...root,
    ...(diff.repositories ?? []).flatMap((repository) =>
      repository.diff.trim() === ""
        ? []
        : [
            {
              key: repository.repositoryPath,
              name: repository.name,
              repositoryPath: repository.repositoryPath,
              relativePath: repository.relativePath,
              diff: repository.diff,
            },
          ],
    ),
  ];
}

export function repositorySectionForPath(
  sections: ReadonlyArray<TurnDiffSection>,
  filePath: string,
): { readonly section: TurnDiffSection; readonly path: string } | null {
  let match: { readonly section: TurnDiffSection; readonly path: string } | null = null;
  for (const section of sections) {
    if (section.repositoryPath === null || section.relativePath === "") continue;
    const prefix = `${section.relativePath}/`;
    if (!filePath.startsWith(prefix)) continue;
    if (match === null || section.relativePath.length > match.section.relativePath.length) {
      match = { section, path: filePath.slice(prefix.length) };
    }
  }
  return match;
}

export const THREAD_REPOSITORY_SECTIONS_VISIBLE = 4;

export interface PinnedThreadRepository {
  readonly repositoryPath: string;
  readonly name: string;
}

export interface ThreadRepositorySection {
  readonly key: string;
  readonly name: string;
  readonly cwd: string;
  readonly origin: "pinned" | "changed" | "worktree";
}

export interface ThreadRepositorySections {
  readonly visible: ReadonlyArray<ThreadRepositorySection>;
  readonly hidden: ReadonlyArray<ThreadRepositorySection>;
}

const NO_SECTIONS: ThreadRepositorySections = Object.freeze({
  visible: Object.freeze([]),
  hidden: Object.freeze([]),
});

export function threadChangedRepositories(
  projection: Pick<OrchestrationV2ThreadProjection, "checkpoints" | "checkpointScopes">,
): ReadonlyArray<ThreadRepositoryScope> {
  const scopes = threadRepositoryScopes(projection);
  if (scopes.length < 2) return scopes;
  const lastChange = new Map<CheckpointScopeId, number>();
  for (const checkpoint of projection.checkpoints) {
    if (checkpoint.runId === null) continue;
    const latest = lastChange.get(checkpoint.scopeId) ?? -1;
    if (checkpoint.ordinalWithinScope > latest) {
      lastChange.set(checkpoint.scopeId, checkpoint.ordinalWithinScope);
    }
  }
  return [...scopes].sort(
    (left, right) => (lastChange.get(right.scopeId) ?? -1) - (lastChange.get(left.scopeId) ?? -1),
  );
}

export type ThreadGitRepository = Pick<ThreadRepositoryScope, "repositoryPath" | "name" | "cwd">;

export function threadGitRepositories(input: {
  readonly changed: ReadonlyArray<ThreadGitRepository>;
  readonly taskFolder: Pick<TaskFolder, "repositories"> | null;
  readonly folders: ReadonlyArray<Pick<WorkspaceFolder, "path" | "name" | "state">> | null;
  readonly threadCwd: string | null;
}): ReadonlyArray<ThreadGitRepository> {
  const reached: ReadonlyArray<ThreadGitRepository> =
    input.taskFolder !== null
      ? input.taskFolder.repositories.map((repository) => ({
          repositoryPath: repository.repositoryPath,
          name: repository.name,
          cwd: repository.worktreePath,
        }))
      : (input.folders ?? []).flatMap((folder) =>
          folder.state === "git" && folder.path !== input.threadCwd
            ? [{ repositoryPath: folder.path, name: folder.name, cwd: folder.path }]
            : [],
        );
  if (reached.length === 0) return input.changed;
  const reachedByPath = new Map(
    reached.map((repository) => [repository.repositoryPath, repository]),
  );
  const listed = new Set(input.changed.map((repository) => repository.repositoryPath));
  return [
    ...input.changed.map(
      (repository) => reachedByPath.get(repository.repositoryPath) ?? repository,
    ),
    ...reached.filter((repository) => !listed.has(repository.repositoryPath)),
  ];
}

function taskFolderSections(
  taskFolder: Pick<TaskFolder, "repositories" | "root">,
  changed: ReadonlyArray<ThreadRepositoryScope>,
): ThreadRepositorySection[] {
  const byPath = new Map(
    taskFolder.repositories.map((repository) => [repository.repositoryPath, repository]),
  );
  const ordered = new Set<string>();
  for (const scope of changed) {
    if (byPath.has(scope.repositoryPath)) ordered.add(scope.repositoryPath);
  }
  for (const repository of taskFolder.repositories) ordered.add(repository.repositoryPath);
  const worktrees = [...ordered].map((repositoryPath) => {
    const repository = byPath.get(repositoryPath)!;
    return {
      key: repositoryPath,
      name: repository.name,
      cwd: repository.worktreePath,
      origin: "worktree" as const,
    };
  });
  const inside = changed.flatMap((scope) => {
    const relative = relativeFolderPath(taskFolder.root, scope.cwd);
    return byPath.has(scope.repositoryPath) ||
      relative === undefined ||
      !isRelativePathInsideFolder(relative)
      ? []
      : [
          {
            key: scope.repositoryPath,
            name: scope.name,
            cwd: scope.cwd,
            origin: "changed" as const,
          },
        ];
  });
  return [...worktrees, ...inside];
}

export function threadRepositorySections(input: {
  readonly changed: ReadonlyArray<ThreadRepositoryScope>;
  readonly pinned: ReadonlyArray<PinnedThreadRepository>;
  readonly threadCwd: string | null;
  readonly showAll: boolean;
  readonly taskFolder?: Pick<TaskFolder, "repositories" | "root"> | null | undefined;
  readonly reachesTracked?: boolean | undefined;
}): ThreadRepositorySections {
  const sections: ThreadRepositorySection[] = [];
  if (input.taskFolder != null) {
    sections.push(...taskFolderSections(input.taskFolder, input.changed));
  } else {
    const seen = new Set<string>(input.threadCwd === null ? [] : [input.threadCwd]);
    const add = (section: ThreadRepositorySection) => {
      if (seen.has(section.key)) return;
      seen.add(section.key);
      sections.push(section);
    };
    for (const pin of input.reachesTracked === false ? [] : input.pinned) {
      add({ key: pin.repositoryPath, name: pin.name, cwd: pin.repositoryPath, origin: "pinned" });
    }
    for (const scope of input.changed) {
      add({ key: scope.repositoryPath, name: scope.name, cwd: scope.cwd, origin: "changed" });
    }
  }
  if (sections.length === 0) return NO_SECTIONS;
  if (input.showAll || sections.length <= THREAD_REPOSITORY_SECTIONS_VISIBLE) {
    return { visible: sections, hidden: NO_SECTIONS.hidden };
  }
  return {
    visible: sections.slice(0, THREAD_REPOSITORY_SECTIONS_VISIBLE),
    hidden: sections.slice(THREAD_REPOSITORY_SECTIONS_VISIBLE),
  };
}

export function pinThreadRepository(
  pinned: ReadonlyArray<PinnedThreadRepository>,
  repository: PinnedThreadRepository,
): ReadonlyArray<PinnedThreadRepository> {
  return pinned.some((entry) => entry.repositoryPath === repository.repositoryPath)
    ? pinned
    : [...pinned, repository];
}

export function unpinThreadRepository(
  pinned: ReadonlyArray<PinnedThreadRepository>,
  repositoryPath: string,
): ReadonlyArray<PinnedThreadRepository> {
  const next = pinned.filter((entry) => entry.repositoryPath !== repositoryPath);
  return next.length === pinned.length ? pinned : next;
}

export function pinnableThreadRepositories(input: {
  readonly folders: ReadonlyArray<Pick<WorkspaceFolder, "path" | "name" | "state">>;
  readonly sections: ThreadRepositorySections;
  readonly threadCwd: string | null;
}): ReadonlyArray<PinnedThreadRepository> {
  const shown = new Set(
    [...input.sections.visible, ...input.sections.hidden].map((section) => section.key),
  );
  return input.folders.flatMap((folder) =>
    folder.state !== "git" || folder.path === input.threadCwd || shown.has(folder.path)
      ? []
      : [{ repositoryPath: folder.path, name: folder.name }],
  );
}

export function addableTaskFolderRepositories(input: {
  readonly folders: ReadonlyArray<Pick<WorkspaceFolder, "path" | "name" | "state">>;
  readonly taskFolder: Pick<TaskFolder, "projectRoot" | "repositories">;
}): ReadonlyArray<PinnedThreadRepository> {
  const present = new Set(
    input.taskFolder.repositories.map((repository) => repository.repositoryPath),
  );
  return input.folders.flatMap((folder) =>
    folder.state !== "git" ||
    folder.path === input.taskFolder.projectRoot ||
    present.has(folder.path)
      ? []
      : [{ repositoryPath: folder.path, name: folder.name }],
  );
}

export interface WorktreeRepositoryChoice {
  readonly repositoryPath: string;
  readonly name: string;
  readonly relativePath?: string;
}

export function worktreeRepositoryChoices(input: {
  readonly folders: ReadonlyArray<Pick<WorkspaceFolder, "path" | "name" | "state">>;
  readonly projectRoot: string;
}): ReadonlyArray<WorktreeRepositoryChoice> {
  return input.folders.flatMap((folder) => {
    if (folder.state !== "git") return [];
    const relativePath = relativeFolderPath(input.projectRoot, folder.path);
    return [
      {
        repositoryPath: folder.path,
        name: folder.name,
        ...(relativePath === undefined ||
        relativePath === "" ||
        !isRelativePathInsideFolder(relativePath)
          ? {}
          : { relativePath }),
      },
    ];
  });
}

export interface WorktreeRepositorySelection {
  readonly selected: ReadonlyArray<string>;
  readonly label: string;
  readonly needsChoice: boolean;
  readonly strategyRepositories: ReadonlyArray<{ readonly path: string }> | undefined;
}

export function resolveWorktreeRepositorySelection(
  input: {
    readonly choices: ReadonlyArray<WorktreeRepositoryChoice> | null;
    readonly chosen: ReadonlyArray<string> | undefined;
  },
  resolve: MFunctionType = mFallback,
): WorktreeRepositorySelection {
  const { choices, chosen } = input;
  if (choices === null) {
    const selected = chosen ?? [];
    return {
      selected,
      label: resolve(msg("Repositories")),
      needsChoice: false,
      strategyRepositories: chosen?.map((path) => ({ path })),
    };
  }
  const takesAllByDefault = choices.length <= TASK_FOLDER_DEFAULT_REPOSITORIES_MAX;
  const wanted = chosen === undefined ? null : new Set(chosen);
  const selected = choices.flatMap((choice) =>
    (wanted === null ? takesAllByDefault : wanted.has(choice.repositoryPath))
      ? [choice.repositoryPath]
      : [],
  );
  const needsChoice = chosen === undefined && !takesAllByDefault;
  return {
    selected,
    label: needsChoice
      ? resolve(msg("Choose repositories"))
      : selected.length === 0
        ? resolve(msg("No repositories"))
        : selected.length !== 1 && selected.length === choices.length
          ? resolve(msg("All repositories"))
          : resolve(
              msg("{count, plural, one {{count} repository} other {{count} repositories}}", {
                count: selected.length,
              }),
            ),
    needsChoice,
    strategyRepositories: chosen === undefined ? undefined : selected.map((path) => ({ path })),
  };
}

export interface RepositorySectionSummary {
  readonly branch: string | null;
  readonly isRepository: boolean;
  readonly changedFiles: number;
  readonly insertions: number;
  readonly deletions: number;
  readonly pullRequest: NonNullable<VcsStatusResult["pr"]> | null;
}

export function repositorySectionSummary(
  status: VcsStatusResult | null | undefined,
): RepositorySectionSummary | null {
  if (status == null) return null;
  return {
    branch: status.refName,
    isRepository: status.isRepo,
    changedFiles: status.workingTree.files.length,
    insertions: status.workingTree.insertions,
    deletions: status.workingTree.deletions,
    pullRequest: status.pr,
  };
}
