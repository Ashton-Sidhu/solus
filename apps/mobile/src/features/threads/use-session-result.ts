import { useIsFocused } from "@react-navigation/native";
import { pendingSessionResult, scheduleSessionRead } from "@solus/client-core/session-result";
import { useListened } from "@solus-mobile/app/app-context";
import { useSessionRow } from "@solus-mobile/app/use-session-list";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import { useConversationMeta } from "@solus-mobile/features/conversation/feed/use-feed";
import { selectLatestSettledTurnId, selectPhaseKind, selectStatus } from "@solus-mobile/features/conversation/meta-answers";
import { threadKey } from "@solus-mobile/features/threads/thread-directory";
import { useEffect, useRef } from "react";
import { useAppActive } from "../../lib/appState";
import { solus } from "../../runtime";
import { useCommandPaletteOpen } from "../keyboard/HardwareKeyboardCommandProvider";
import { useHostReadScope } from "./session-screen-answers";

export function useSessionResult(store: ConversationStore, hostId: string, sessionId: string, atEnd: boolean) {
  const key = threadKey(hostId, sessionId);
  const row = useSessionRow(solus.sessionList, key);
  const phase = useConversationMeta(store, selectPhaseKind);
  const status = useConversationMeta(store, selectStatus);
  const turnId = useConversationMeta(store, selectLatestSettledTurnId);
  const scope = useHostReadScope(hostId);
  const active = useAppActive();
  const focused = useIsFocused();
  const paletteOpen = useCommandPaletteOpen();
  const receipt = useListened(solus.threadList.changes, () => solus.threadList.facts().viewedAt?.get(key));
  const viewedAt = receipt === undefined ? row?.viewedAt : receipt;
  const { latestSettledAt, latestOutcome } = store.controller.model;
  const savedAt = row?.placement.completedAt ?? 0;
  const wake = row?.placement.snoozedUntil ?? 0;
  const at = Math.max(savedAt, latestSettledAt, wake <= Date.now() ? wake : 0);
  const live = row?.liveStatus ?? status;
  const outcome = latestOutcome && latestSettledAt > savedAt && !row?.placement.isWorking ? latestOutcome : live;
  const unread = receipt === null || Math.max(savedAt, latestSettledAt) > (viewedAt ?? 0);
  const wakeUnread = wake <= Date.now() && wake > (viewedAt ?? 0);
  const result = pendingSessionResult(status === "running" || status === "connecting" ? status : outcome, unread);
  const visit = useRef({ focused: false, marked: false, hold: false });
  const attempted = useRef<string | null>(null);

  useEffect(() => {
    const previous = visit.current;
    const marked = receipt === null;
    const hold = focused && previous.focused && marked && (!previous.marked || previous.hold);
    visit.current = { focused, marked, hold };
    if (!focused || !active || !atEnd || paletteOpen || phase !== "ready" || hold) {
      attempted.current = null;
      return;
    }
    const identity = JSON.stringify([scope, key, turnId, at]);
    if (attempted.current === identity) return;
    return scheduleSessionRead(result ?? (wakeUnread ? "unread" : null), () => {
      attempted.current = identity;
      void solus.threadList.markRead(hostId, sessionId, true, at).catch(() => {});
    });
  }, [active, focused, atEnd, paletteOpen, phase, key, hostId, sessionId, turnId, scope, receipt, result, at, wakeUnread]);

  return { result, at };
}
