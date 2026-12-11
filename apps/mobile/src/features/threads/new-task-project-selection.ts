import { isChat } from "@solus/contracts/chat";
import { sameHostPath } from "@solus/contracts/host-path";
import type { FolderEntry } from "@solus/contracts/types";
import type { SolusFolderShell } from "@solus-mobile/features/threads/thread-directory";
import type { HostsSummary } from "@solus-mobile/features/workspace/hosts-state";
import { msg } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";
import { isHostsUnavailable } from "../home/home-empty-state";

export interface NewTaskFolderRef {
  readonly hostId: string;
  readonly folderPath: string;
}

function usedAt(choice: SolusFolderShell): number {
  const parsed = Date.parse(choice.folder.lastUsedAt || choice.folder.addedAt);
  return Number.isNaN(parsed) ? Number.NEGATIVE_INFINITY : parsed;
}

function byCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function newTaskFolderRows(
  choices: readonly SolusFolderShell[],
  hostFilter: string | undefined,
): readonly SolusFolderShell[] {
  return choices
    .filter((choice) => !isChat(choice.folder.path) && (!hostFilter || choice.hostId === hostFilter))
    .sort(
      (a, b) =>
        usedAt(b) - usedAt(a) ||
        byCodeUnit(a.folder.folderName, b.folder.folderName) ||
        byCodeUnit(a.key, b.key),
    );
}

export function searchNewTaskFolderRows(
  rows: readonly SolusFolderShell[],
  searchText: string,
): readonly SolusFolderShell[] {
  const query = searchText.trim().toLowerCase();
  if (!query) return rows;
  return rows.filter(
    (row) =>
      row.folder.folderName.toLowerCase().includes(query) ||
      row.folder.path.toLowerCase().includes(query),
  );
}

function sameFolder(left: NewTaskFolderRef, right: NewTaskFolderRef | undefined): boolean {
  return right !== undefined && left.hostId === right.hostId && left.folderPath === right.folderPath;
}

export function newTaskFolder(input: {
  readonly hasFolder: (folder: NewTaskFolderRef) => boolean;
  readonly isReady: (hostId: string) => boolean;
  readonly useLastFolder: boolean | undefined;
  readonly filter: {
    readonly folders: readonly NewTaskFolderRef[];
    readonly preferredHostId: string | null;
  } | null;
  readonly currentFolder: NewTaskFolderRef | undefined;
  readonly lastFolder: NewTaskFolderRef | undefined;
}): NewTaskFolderRef | undefined {
  const known = (folder: NewTaskFolderRef | undefined) =>
    folder && input.hasFolder(folder) ? folder : undefined;
  if (input.filter) {
    const ready = input.filter.folders.filter((folder) => input.isReady(folder.hostId));
    return known(
      ready.find((folder) => sameFolder(folder, input.currentFolder)) ??
        ready.find((folder) => sameFolder(folder, input.lastFolder)) ??
        ready.find((folder) => folder.hostId === input.filter?.preferredHostId) ??
        ready[0],
    );
  }
  if (input.useLastFolder === false) return undefined;
  return known(input.currentFolder) ?? known(input.lastFolder);
}

export function findDraftHostCheckout(
  folders: readonly { hostId: string; folder: Pick<FolderEntry, "path" | "repositoryKey"> }[],
  source: { hostId: string; path: string },
  targetHostId: string,
  matchesProject: (path: string) => boolean,
): string | undefined {
  const repoKey = folders.find(({ hostId, folder }) =>
    hostId === source.hostId && sameHostPath(folder.path, source.path),
  )?.folder.repositoryKey;
  if (!repoKey) return undefined;
  return folders.find(({ hostId, folder }) =>
    hostId === targetHostId && folder.repositoryKey === repoKey && matchesProject(folder.path),
  )?.folder.path;
}

export function deriveProjectEmptyState(
  summary: HostsSummary,
  resolve: MessageResolver,
): {
  readonly title: string;
  readonly detail: string;
  readonly loading: boolean;
} {
  if (summary.isLoading) {
    return {
      title: resolve(msg("Loading environments")),
      detail: resolve(msg("Checking saved environments on this device.")),
      loading: true,
    };
  }

  if (summary.hostCount === 0) {
    return {
      title: resolve(msg("No environments connected")),
      detail: resolve(msg("Add an environment before creating a task.")),
      loading: false,
    };
  }

  if (isHostsUnavailable(summary) && !summary.hasSessionList) {
    return {
      title: resolve(msg("Environment unavailable")),
      detail:
        summary.problem ??
        resolve(
          msg(
            "The saved environment is offline. Check the URL or start the environment, then retry.",
          ),
        ),
      loading: false,
    };
  }

  if (summary.waitingHosts.length > 0 && !summary.hasSessionList && summary.problem === null) {
    return {
      title: resolve(msg("Connecting to environment")),
      detail: resolve(msg("Loading projects from the saved environment.")),
      loading: true,
    };
  }

  return {
    title: resolve(msg("No projects found")),
    detail: resolve(msg("The connected environment did not report any projects.")),
    loading: false,
  };
}
