import { nextAfterWrapping } from "@solus/client-core/session-selection";
import { useListened } from "@solus-mobile/app/app-context";
import type { SessionListItem, SessionListLayoutAnswer } from "@solus-mobile/features/sessions/session-list-layout";
import { threadKey } from "@solus-mobile/features/threads/thread-directory";
import type { SessionRow } from "@solus-mobile/features/sessions/session-row";
import { useCallback, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps } from "react";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";

import { parseScopedThreadKey, scopedThreadKey } from "../../lib/scopedEntities";
import { solus } from "../../runtime";
import { listActions } from "./list-actions";
import { useActiveNewTask } from "./active-new-task";
import type { PendingDraftTask } from "../home/pending-draft-tasks";
import type { ThreadSwipeable } from "../home/thread-swipe-actions";
import type { ListFolderScope } from "../home/list-folder-filter";
import { useThreadJumpShortcuts } from "../keyboard/threadKeyboardShortcuts";
import { useSessionSearch, type SessionSearchMatch } from "../keyboard/session-search";
import { hostRows } from "../layout/workspace/host-stores";
import { useSnoozeMenuReader, type SessionListRowScope } from "./session-list-row-scope";
import type { SessionPullRequestMark } from "./session-pull-requests";
import { SessionListRow } from "./SessionListRow";
import {
  ThreadListV2PendingRow,
  ThreadListV2ShowMoreRow,
  ThreadListV2ShelfHeader,
} from "./thread-list-v2-items";
import { requestThreadMessageJump } from "./threadMessageJump";
import { THREAD_LIST_V2_SETTLED_INITIAL_COUNT, THREAD_LIST_V2_SETTLED_PAGE_COUNT } from "./threadListV2";
import { useThreadRowLayout } from "./thread-row-layout";
import { useSessionListItems } from "./useThreadListV2";
import { useThreadListV2ShelfPreferences } from "./use-thread-list-v2-shelf-preferences";

export interface SessionListShowMoreItem {
  readonly kind: "show-more";
  readonly key: "show-more";
  readonly hiddenCount: number;
}

export type SessionListViewItem = SessionListItem | SessionListShowMoreItem;

export interface SessionListViewInput {
  readonly visible: boolean;
  readonly pane: "screen" | "sidebar";
  readonly hostId: string | null;
  readonly folderScope: ListFolderScope | null;
  readonly searchQuery: string;
  readonly openScopedKey: string | null;
  readonly pendingTasks: readonly PendingDraftTask[];
  readonly fullSwipeWidth: number | undefined;
  readonly simultaneousSwipeGesture?: ComponentProps<typeof ThreadSwipeable>["simultaneousWith"];
  readonly onSelectSession: (row: SessionRow) => void;
  readonly onNewSessionOnBranch: (row: SessionRow) => void;
  readonly onOpenPullRequests: (row: SessionRow, mark: SessionPullRequestMark) => void;
  readonly onSelectPendingTask: (pendingTask: PendingDraftTask) => void;
  readonly onDeletePendingTask: (pendingTask: PendingDraftTask) => void;
}

interface Latest {
  readonly items: readonly SessionListItem[];
  readonly selectedKey: string | null;
  readonly input: SessionListViewInput;
  readonly pendingTasks: ReadonlyMap<string, PendingDraftTask>;
  readonly searchMatches: ReadonlyMap<string, SessionSearchMatch>;
  readonly readAnswer: () => SessionListLayoutAnswer;
  readonly isShelfLoaded: boolean;
  readonly toggleWorkingShelf: () => void;
  readonly toggleSnoozedShelf: () => void;
  readonly toggleSettledShelf: () => void;
  readonly showMoreSettled: () => void;
}

const NO_MATCHES: ReadonlyMap<string, SessionSearchMatch> = new Map();

function readyHostIdsOf(hostId: string | null): string {
  return hostRows
    .rows()
    .filter((host) => host.readiness === "ready" && (hostId === null || host.hostId === hostId))
    .map((host) => host.hostId)
    .join("\n");
}

function sessionKeyOf(openScopedKey: string | null): string | null {
  if (openScopedKey === null) return null;
  const ref = parseScopedThreadKey(openScopedKey);
  if (ref === null) return openScopedKey;
  return threadKey(String(ref.environmentId), String(ref.threadId));
}

function hasListedSession(): boolean {
  return solus.sessionList.placements().some((placement) => placement.archivedAt === null && placement.isListed);
}

const subscribeNever = () => () => {};

export function useHasListedSession(visible: boolean): boolean {
  return useSyncExternalStore(visible ? solus.sessionList.placementChanges.subscribe : subscribeNever, hasListedSession, hasListedSession);
}

export function useSessionListView(input: SessionListViewInput) {
  const rowLayout = useThreadRowLayout();
  const activeNewTask = useActiveNewTask();
  const selectedKey = activeNewTask ? null : sessionKeyOf(input.openScopedKey);
  const selectedPendingKey = activeNewTask?.pendingKey ?? null;
  const shelf = useThreadListV2ShelfPreferences();
  const readyHostIdsText = useListened(
    hostRows.changes,
    useCallback(() => readyHostIdsOf(input.hostId), [input.hostId]),
  );
  const searchHostIds = useMemo(
    () => (readyHostIdsText === "" ? [] : readyHostIdsText.split("\n")),
    [readyHostIdsText],
  );
  const search = useSessionSearch(searchHostIds, input.searchQuery);
  const searchMatches = useMemo(() => {
    if (search.matches.length === 0) return NO_MATCHES;
    const byKey = new Map<string, SessionSearchMatch>();
    for (const match of search.matches) if (!byKey.has(match.key)) byKey.set(match.key, match);
    return byKey;
  }, [search.matches]);

  const [settledLimit, setSettledLimit] = useState(THREAD_LIST_V2_SETTLED_INITIAL_COUNT);
  const settledResetKey = `${input.hostId ?? "all"}:${input.folderScope?.key ?? "all"}:${input.searchQuery.trim()}`;
  const [lastSettledResetKey, setLastSettledResetKey] = useState(settledResetKey);
  if (lastSettledResetKey !== settledResetKey) {
    setLastSettledResetKey(settledResetKey);
    setSettledLimit(THREAD_LIST_V2_SETTLED_INITIAL_COUNT);
  }

  const { answer, readAnswer, pendingTasks } = useSessionListItems({
    visible: input.visible,
    hostId: input.hostId,
    folders: input.folderScope?.folders ?? null,
    pendingTasks: input.pendingTasks,
    searchQuery: input.searchQuery,
    searchMatches,
    settledLimit,
    isWorkingShelfEnabled: shelf.workingShelfEnabled,
    isWorkingShelfExpanded: shelf.workingShelfExpanded,
    isSnoozedShelfExpanded: shelf.snoozedShelfExpanded,
    isSettledShelfExpanded: shelf.settledShelfExpanded,
    selectedKey,
    selectedPendingKey,
  });

  const showMoreCount = shelf.settledShelfExpanded ? answer.hiddenSettledCount : 0;
  const items = useMemo<readonly SessionListViewItem[]>(
    () =>
      showMoreCount > 0
        ? [...answer.items, { kind: "show-more", key: "show-more", hiddenCount: showMoreCount }]
        : answer.items,
    [answer.items, showMoreCount],
  );

  const latest = useRef<Latest | null>(null);
  latest.current = {
    items: answer.items,
    selectedKey,
    input,
    pendingTasks,
    searchMatches,
    readAnswer,
    isShelfLoaded: shelf.loaded,
    toggleWorkingShelf: shelf.toggleWorkingShelf,
    toggleSnoozedShelf: shelf.toggleSnoozedShelf,
    toggleSettledShelf: shelf.toggleSettledShelf,
    showMoreSettled: () => setSettledLimit((count) => count + THREAD_LIST_V2_SETTLED_PAGE_COUNT),
  };
  const openSwipeable = useRef<SwipeableMethods | null>(null);
  const closeOpenSwipeable = useCallback(() => openSwipeable.current?.close(), []);

  const handlers = useMemo(() => {
    const now = () => latest.current!;
    return {
      async onSettleSession(row: SessionRow) {
        const before = now();
        const settled = await listActions.settle(row);
        const after = now();
        if (!settled || before.selectedKey !== row.key || after.selectedKey !== row.key) return settled;
        const current = before.items.find((item) => item.kind === "session" && item.key === row.key);
        if (!current) return settled;
        const eligible = new Set(after.readAnswer().items.flatMap((item) =>
          item.kind === "session" && item.variant === "card" ? [item.key] : [],
        ));
        const next = nextAfterWrapping(before.items, current, (item) => eligible.has(item.key));
        const session = next && solus.sessionList.row(next.key);
        if (session) after.input.onSelectSession(session);
        return settled;
      },
      onSelectSession: (row: SessionRow) => {
        const current = now();
        const match = current.searchMatches.size && current.readAnswer().contentOnlyKeys.has(row.key) ? current.searchMatches.get(row.key) : undefined;
        listActions.acknowledgeSelection(row);
        if (match?.messageId)
          requestThreadMessageJump(
            scopedThreadKey(row.hostId, row.sessionId),
            match.messageId,
          );
        current.input.onSelectSession(row);
        openSwipeable.current?.close();
      },
      onNewSessionOnBranch: (row: SessionRow) => now().input.onNewSessionOnBranch(row),
      onOpenPullRequests: (row: SessionRow, mark: SessionPullRequestMark) => {
        openSwipeable.current?.close();
        now().input.onOpenPullRequests(row, mark);
      },
      onSelectPendingTask: (pendingTask: PendingDraftTask) => now().input.onSelectPendingTask(pendingTask),
      onDeletePendingTask: (pendingTask: PendingDraftTask) => now().input.onDeletePendingTask(pendingTask),
      onSwipeableWillOpen: (methods: SwipeableMethods) => {
        if (openSwipeable.current !== methods) {
          openSwipeable.current?.close();
          openSwipeable.current = methods;
        }
      },
      onSwipeableClose: (methods: SwipeableMethods) => {
        if (openSwipeable.current === methods) openSwipeable.current = null;
      },
    };
  }, []);

  const readSnoozeMenu = useSnoozeMenuReader();
  const scope = useMemo<SessionListRowScope>(
    () => ({
      ...handlers,
      pane: input.pane,
      rowLayout,
      readSnoozeMenu,
      fullSwipeWidth: input.fullSwipeWidth,
      isWorkingShelfEnabled: shelf.workingShelfEnabled,
      searchQuery: search.query,
      searchMatches,
      contentOnlyKeys: answer.contentOnlyKeys,
      ...(input.simultaneousSwipeGesture ? { simultaneousSwipeGesture: input.simultaneousSwipeGesture } : {}),
    }),
    [
      handlers,
      input.pane,
      rowLayout,
      readSnoozeMenu,
      input.fullSwipeWidth,
      shelf.workingShelfEnabled,
      search.query,
      searchMatches,
      answer.contentOnlyKeys,
      input.simultaneousSwipeGesture,
    ],
  );

  const renderItem = useCallback(({ item }: { readonly item: SessionListViewItem }) => {
    const current = latest.current!;
    const pane = current.input.pane;
    switch (item.kind) {
      case "session":
        return <SessionListRow item={item} />;
      case "pending": {
        const pendingTask = current.pendingTasks.get(item.pendingKey);
        return pendingTask ? <ThreadListV2PendingRow item={item} pendingTask={pendingTask} /> : null;
      }
      case "working-shelf":
        return (
          <ThreadListV2ShelfHeader
            kind="working"
            count={item.count}
            hiddenStatus={item.hiddenStatus}
            disabled={!current.isShelfLoaded}
            expanded={item.isExpanded}
            onToggle={current.toggleWorkingShelf}
            pane={pane}
          />
        );
      case "snoozed-shelf":
        return (
          <ThreadListV2ShelfHeader
            kind="snoozed"
            count={item.count}
            hiddenStatus={item.hiddenStatus}
            disabled={!current.isShelfLoaded}
            expanded={item.isExpanded}
            onToggle={current.toggleSnoozedShelf}
            pane={pane}
          />
        );
      case "settled-shelf":
        return (
          <ThreadListV2ShelfHeader
            kind="settled"
            count={item.count}
            hiddenStatus={item.hiddenStatus}
            disabled={!current.isShelfLoaded}
            expanded={item.isExpanded}
            onToggle={current.toggleSettledShelf}
            pane={pane}
          />
        );
      case "show-more":
        return (
          <ThreadListV2ShowMoreRow pane={pane} hiddenCount={item.hiddenCount} onPress={current.showMoreSettled} />
        );
    }
  }, []);

  const extraData = useMemo(
    () => ({ pendingTasks, isShelfLoaded: shelf.loaded }),
    [pendingTasks, shelf.loaded],
  );

  const readItems = () => readAnswer().items;
  useThreadJumpShortcuts(
    readItems,
    (key) => {
      const row = solus.sessionList.row(key);
      if (row) handlers.onSelectSession(row);
    },
    (pendingKey) => {
      const pendingTask = pendingTasks.get(pendingKey);
      if (pendingTask) input.onSelectPendingTask(pendingTask);
    },
  );

  return { answer, readItems, items, scope, renderItem, extraData, search, closeOpenSwipeable };
}

export function sessionListItemKey(item: SessionListViewItem): string {
  return item.key;
}

export function sessionListItemType(item: SessionListViewItem): string {
  return item.kind === "session" ? `session-${item.variant}` : item.kind;
}
