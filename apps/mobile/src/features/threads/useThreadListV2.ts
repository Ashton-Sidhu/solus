import { useSessionListLayout } from "@solus-mobile/app/use-session-list";
import {
  SessionListLayout,
  type SessionFolderRef,
  type SessionListLayoutAnswer,
} from "@solus-mobile/features/sessions/session-list-layout";
import { sameItems } from "@solus/client-core/keep-equal";
import { useMemo, useState } from "react";

import { solus } from "../../runtime";
import { usePendingSessionOrder } from "./session-order";
import { readPendingDraftTitle, type PendingDraftTask } from "../home/pending-draft-tasks";
import type { SessionSearchMatch } from "../keyboard/session-search";
import { queuedRowKeys, sessionListDeps } from "./session-list-deps";

const NO_PENDING: readonly PendingDraftTask[] = [];

function useStableItems<T>(items: readonly T[]): readonly T[] {
  const [held, setHeld] = useState(items);
  if (held !== items && !sameItems(held, items)) {
    setHeld(items);
    return items;
  }
  return held;
}

function folderKeyOf(hostId: string, folderPath: string): string {
  return `${hostId}\u0000${folderPath}`;
}

export interface SessionListItemsInput {
  readonly visible: boolean;
  readonly hostId: string | null;
  readonly folders: readonly SessionFolderRef[] | null;
  readonly pendingTasks: readonly PendingDraftTask[];
  readonly searchQuery: string;
  readonly searchMatches: ReadonlyMap<string, SessionSearchMatch>;
  readonly settledLimit: number;
  readonly isWorkingShelfEnabled: boolean;
  readonly isWorkingShelfExpanded: boolean;
  readonly isSnoozedShelfExpanded: boolean;
  readonly isSettledShelfExpanded: boolean;
  readonly selectedKey: string | null;
  readonly selectedPendingKey: string | null;
}

export interface SessionListItems {
  readonly answer: SessionListLayoutAnswer;
  readonly readItems: () => SessionListLayoutAnswer["items"];
  readonly pendingTasks: ReadonlyMap<string, PendingDraftTask>;
}

export function useSessionListItems(input: SessionListItemsInput): SessionListItems {
  const [layout] = useState(() => new SessionListLayout(solus.sessionList, sessionListDeps));
  const pendingOrder = usePendingSessionOrder();
  const queuedKeys = queuedRowKeys(new Set());
  const { hostId, folders, searchQuery } = input;
  const folderKeys = useMemo(
    () => folders && new Set(folders.map((folder) => folderKeyOf(folder.hostId, folder.folderPath))),
    [folders],
  );
  const shownPending = useStableItems(
    useMemo(() => {
      if (input.pendingTasks.length === 0) return NO_PENDING;
      const query = searchQuery.trim().toLocaleLowerCase();
      return input.pendingTasks.filter(
        (pendingTask) =>
          (hostId === null || pendingTask.hostId === hostId) &&
          (folderKeys === null || folderKeys.has(folderKeyOf(pendingTask.hostId, pendingTask.folderPath))) &&
          (query.length === 0 || readPendingDraftTitle(pendingTask).toLocaleLowerCase().includes(query)),
      );
    }, [input.pendingTasks, hostId, folderKeys, searchQuery]),
  );
  const pendingKeys = useMemo(() => shownPending.map((pendingTask) => pendingTask.key), [shownPending]);
  const pendingTasks = useMemo(
    () => new Map(shownPending.map((pendingTask) => [pendingTask.key, pendingTask])),
    [shownPending],
  );
  const matchedKeys = useMemo(
    () => (input.searchMatches.size === 0 ? null : new Set(input.searchMatches.keys())),
    [input.searchMatches],
  );
  const linkedKeys = useMemo(() => new Set([...input.searchMatches.values()].filter((match) => match.messageId === null).map((match) => match.key)), [input.searchMatches]);
  const options = {
    hostId,
    folders,
    searchQuery: searchQuery.trim(),
    matchedKeys,
    linkedKeys,
    settledLimit: input.settledLimit,
    pendingOrder,
    isWorkingShelfEnabled: input.isWorkingShelfEnabled,
    isWorkingShelfExpanded: input.isWorkingShelfExpanded,
    isSnoozedShelfExpanded: input.isSnoozedShelfExpanded,
    isSettledShelfExpanded: input.isSettledShelfExpanded,
    selectedKey: input.selectedKey,
    selectedPendingKey: input.selectedPendingKey,
    queuedKeys,
    pendingKeys,
  };
  const answer = useSessionListLayout(layout, options, input.visible);
  // Shortcuts and reply navigation still need fresh order while the list is covered.
  const readItems = () => layout.answer(options).items;
  return { answer, readItems, pendingTasks };
}
