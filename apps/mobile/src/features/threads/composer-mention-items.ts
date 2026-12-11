import type { SessionRow } from "@solus-mobile/features/sessions/session-row";
import type { SolusFolderShell } from "@solus-mobile/features/threads/thread-directory";
import { HOME_FOLDER_PATH } from "@solus-mobile/features/workspace/folder-choices";
import { foldSearchQuery } from "@solus-mobile/lib/shared/paletteSearch";

import type { ComposerCommandItem } from "./ComposerCommandPopover";
import { rankSessionSearch } from "./threadListV2";

const SESSION_RESULT_LIMIT = 5;
const FOLDER_RESULT_LIMIT = 5;

export function matchSessionItems(input: {
  readonly rows: readonly SessionRow[];
  readonly hostId: string;
  readonly sessionId: string | null;
  readonly query: string;
  readonly now: number;
  readonly description: string;
}): ComposerCommandItem[] {
  const candidates = input.rows.filter(
    (row) =>
      row.hostId === input.hostId &&
      row.sessionId !== input.sessionId &&
      row.view?.archivedAt == null &&
      !row.record.parentSessionId &&
      !row.record.delegation,
  );
  return (rankSessionSearch(candidates, input.query, input.now) ?? [])
    .slice(0, SESSION_RESULT_LIMIT)
    .map((row) => ({
      id: `session:${row.key}`,
      type: "session",
      hostId: row.hostId,
      sessionId: row.sessionId,
      label: row.title,
      description: input.description,
    }));
}

export function matchFolderItems(input: {
  readonly folders: readonly SolusFolderShell[];
  readonly currentPath: string | null;
  readonly query: string;
}): ComposerCommandItem[] {
  const query = foldSearchQuery(input.query);
  if (query.length === 0) return [];
  return input.folders
    .filter(
      ({ folder }) =>
        folder.path !== HOME_FOLDER_PATH &&
        folder.path !== input.currentPath &&
        (foldSearchQuery(folder.folderName).includes(query) ||
          foldSearchQuery(folder.path).includes(query)),
    )
    .slice(0, FOLDER_RESULT_LIMIT)
    .map(({ key, folder }) => ({
      id: `folder:${key}`,
      type: "path",
      path: folder.path,
      kind: "directory",
      projectFolder: true,
      label: folder.folderName,
      description: folder.path,
    }));
}
