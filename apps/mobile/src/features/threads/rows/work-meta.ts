import type {
  ConversationMeta,
  ConversationStore,
} from "@solus-mobile/features/conversation/conversation-store";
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
