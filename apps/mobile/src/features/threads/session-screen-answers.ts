import { useListened } from "@solus-mobile/app/app-context";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import { useConversationMeta } from "@solus-mobile/features/conversation/feed/use-feed";
import {
  selectLoadError,
  selectPhaseKind,
  selectCanFillOpeningHistory,
  selectHasOpeningPage,
  selectHistory,
  selectHistoryGapOrdinal,
} from "@solus-mobile/features/conversation/meta-answers";
import { threadKey } from "@solus-mobile/features/threads/thread-directory";
import { useMessages } from "gt-react-native";
import { useCallback, useMemo } from "react";
import { solus } from "../../runtime";
import type { HostConnectionPhase } from "./floating-working-status";
import type { FeedHistoryControls } from "./rows/feed-list-parts";
import { projectThreadContentPresentation, type ThreadContentPresentation } from "./threadContentPresentation";
import { useAwayHostCard } from "./use-away-host-card";

export interface HostConnectionView {
  readonly phase: HostConnectionPhase;
  readonly label: string;
}

const connectionViews = new Map<string, HostConnectionView>();

export function hostConnectionView(hostId: string): HostConnectionView {
  const readiness = solus.connections.state(hostId)?.readiness;
  const phase: HostConnectionPhase =
    readiness === "ready"
      ? "connected"
      : readiness === "checking" || readiness === "reconnecting"
        ? "connecting"
        : "offline";
  const label = solus.connections.nameOf(hostId) ?? solus.registry.host(hostId)?.label ?? hostId;
  const held = connectionViews.get(hostId);
  if (held && held.phase === phase && held.label === label) return held;
  const view = { phase, label };
  connectionViews.set(hostId, view);
  return view;
}

export function useHostConnectionView(hostId: string): HostConnectionView {
  return useListened(solus.connections.changes, () => hostConnectionView(hostId));
}

export function hostReadScope(hostId: string): string {
  const host = solus.connections.state(hostId);
  return JSON.stringify([
    solus.sessionCache.scope(),
    host?.sessionGeneration,
    host?.readiness,
    host?.readiness === "ready" && solus.connections.may(hostId, "host.use"),
  ]);
}

export function useHostReadScope(hostId: string): string {
  useListened(solus.account.changes, () => hostReadScope(hostId));
  return useListened(solus.connections.changes, () => hostReadScope(hostId));
}

export function sessionIsSettled(hostId: string, sessionId: string): boolean {
  const key = threadKey(hostId, sessionId);
  const facts = solus.threadList.facts();
  const record = solus.threads.thread(hostId, sessionId)?.record;
  const view = facts.views.get(key) ?? record?.view;
  const state = facts.states.get(key) ?? record?.state;
  return (view?.settledAt ?? state?.settledAt) != null;
}

export function sessionIsArchived(hostId: string, sessionId: string): boolean {
  const view = solus.threadList.facts().views.get(threadKey(hostId, sessionId)) ??
    solus.threads.thread(hostId, sessionId)?.record.view;
  return view?.archivedAt != null;
}

export function useSessionArchived(hostId: string, sessionId: string): boolean {
  const read = () => sessionIsArchived(hostId, sessionId);
  useListened(solus.threads.changes, read);
  return useListened(solus.threadList.changes, read);
}

export function useSessionSettled(hostId: string, sessionId: string): boolean {
  const read = () => sessionIsSettled(hostId, sessionId);
  useListened(solus.threads.changes, read);
  return useListened(solus.threadList.changes, read);
}

export function useHistoryControls(store: ConversationStore): FeedHistoryControls | undefined {
  const history = useConversationMeta(store, selectHistory);
  const gapOrdinal = useConversationMeta(store, selectHistoryGapOrdinal);
  const hasOpeningPage = useConversationMeta(store, selectHasOpeningPage);
  const canFillOpeningHistory = useConversationMeta(store, selectCanFillOpeningHistory);
  const window = useConversationMeta(
    store,
    useCallback(() => store.controller.model.historyWindow, [store]),
  );
  return useMemo(() => {
    const { controller } = store;
    const hasMoreHistory = window ? !!window.older : history.hasMoreHistory;
    if (!hasMoreHistory && history.error === null && gapOrdinal === null && !window) return undefined;
    return {
      ...history,
      hasMoreHistory,
      gapOrdinal,
      onLoadGap: () => controller.loadHistoryGap("newer"),
      fillOpeningHistory: canFillOpeningHistory ? controller.fillOpeningHistory : undefined,
      hasOpeningPage,
      onLoadEarlier: (beforeInsert?: () => Promise<void>) => void controller.loadOlder(undefined, beforeInsert),
      onLoadThrough: (throughEntryId: string) => void controller.loadOlder(throughEntryId),
    };
  }, [store, history, gapOrdinal, hasOpeningPage, canFillOpeningHistory, window]);
}

export function useSessionContentPresentation(input: {
  readonly store: ConversationStore;
  readonly hostId: string;
  readonly showingDraft: boolean;
  readonly onOpenConnectionEditor: () => void;
}): ThreadContentPresentation {
  const { store, hostId } = input;
  const resolve = useMessages();
  const connection = useHostConnectionView(hostId);
  const loadError = useConversationMeta(store, selectLoadError);
  const phaseKind = useConversationMeta(store, selectPhaseKind);
  const hasRows = useListened(store.feed.changes, () => store.feed.summary().hasRows);
  const hasDetail = !loadError?.noAccess && (hasRows || phaseKind === "ready");
  const detailError = loadError?.message ?? null;
  const awayHostCard = useAwayHostCard({
    store,
    hostId,
    hostLabel: connection.label,
    hasContent: input.showingDraft || hasRows || loadError?.noAccess === true,
    onOpenConnectionEditor: input.onOpenConnectionEditor,
  });
  return useMemo(
    () =>
      awayHostCard
        ? { kind: "away-host", card: awayHostCard }
        : projectThreadContentPresentation({ hasDetail, detailError, connectionState: connection.phase, resolve }),
    [awayHostCard, hasDetail, detailError, connection.phase, resolve],
  );
}
