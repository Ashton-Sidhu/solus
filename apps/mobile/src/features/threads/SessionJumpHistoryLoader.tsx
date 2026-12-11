import { useEffect, useEffectEvent } from "react";
import { useListened } from "@solus-mobile/app/app-context";
import { finishThreadMessageJump } from "./threadMessageJump";
import type { FeedHistoryControls } from "./rows/feed-list-parts";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import type { ThreadContentPresentation } from "./threadContentPresentation";

export function ThreadJumpHistoryLoader(props: {
  readonly store: ConversationStore;
  readonly requestedJumpId: string;
  readonly jumpMessageId: string;
  readonly contentPresentationKind: ThreadContentPresentation["kind"];
  readonly historyControls?: FeedHistoryControls;
  readonly selectedThreadKey: string;
}) {
  const { feed } = props.store;
  const jumpMessageLoaded = useListened(feed.changes, () => feed.turnKeyOf(props.jumpMessageId) !== null);
  const historyForJump = props.historyControls;
  const loadEarlierForJump = useEffectEvent(() => {
    historyForJump?.onLoadThrough(props.requestedJumpId);
  });
  const jumpHistoryUnloaded =
    historyForJump !== undefined &&
    (historyForJump.hasMoreHistory || historyForJump.gapOrdinal !== null);
  useEffect(() => {
    if (jumpMessageLoaded || props.contentPresentationKind !== "ready") return;
    if (historyForJump?.loading) return;
    if (!jumpHistoryUnloaded || historyForJump?.error !== null) {
      finishThreadMessageJump(props.selectedThreadKey);
      return;
    }
    loadEarlierForJump();
  }, [
    props.contentPresentationKind,
    historyForJump?.error,
    historyForJump?.loading,
    jumpHistoryUnloaded,
    props.jumpMessageId,
    jumpMessageLoaded,
    props.selectedThreadKey,
  ]);
  return null;
}
