import type {
  ConversationMeta,
  ConversationStore,
} from "@solus-mobile/features/conversation/conversation-store";
import type { TranscriptItem } from "@solus-mobile/features/conversation/lib/transcript-model";
import { useCallback, useSyncExternalStore } from "react";

const subscribeNever = () => () => undefined;

export function useOptionalConversationMeta<T>(
  store: ConversationStore | null,
  select: (meta: ConversationMeta) => T,
  fallback: T,
): T {
  const read = useCallback(
    () => (store ? select(store.metaSnapshotOf()) : fallback),
    [store, select, fallback],
  );
  return useSyncExternalStore(store ? store.meta.subscribe : subscribeNever, read, read);
}

export function itemTimeMs(item: TranscriptItem | undefined): number | null {
  if (!item) return null;
  const time = item.kind === "agent" ? item.startedAt : "timestamp" in item ? item.timestamp : null;
  return time != null && time > 0 ? time : null;
}
