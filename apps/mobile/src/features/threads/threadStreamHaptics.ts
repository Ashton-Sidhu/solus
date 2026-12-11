// @effect-diagnostics globalDate:off - The tracker runs in a store listener, outside an Effect runtime.
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import * as Haptics from "expo-haptics";
import { useEffect } from "react";

export interface StreamingMessageMark {
  readonly id: string;
  readonly textLength: number;
}

const STREAM_HAPTIC_THROTTLE_MS = 320;

function streamingMark(store: ConversationStore, id: string | undefined): StreamingMessageMark | null {
  const item = id === undefined ? undefined : store.item(id);
  return item?.kind === "assistant" && item.streaming ? { id: item.id, textLength: item.text.length } : null;
}

export function shouldTickStreamHaptic(input: {
  readonly previous: StreamingMessageMark | null;
  readonly latest: StreamingMessageMark | null;
  readonly lastTickAt: number;
  readonly now: number;
}): boolean {
  const { previous, latest } = input;
  if (latest === null) return false;
  if (previous?.id !== latest.id) return true;
  if (latest.textLength <= previous.textLength) return false;
  return input.now - input.lastTickAt >= STREAM_HAPTIC_THROTTLE_MS;
}

export function useStreamHaptics(store: ConversationStore): void {
  useEffect(() => {
    let previous = streamingMark(store, store.orderSnapshot().at(-1));
    let lastTickAt = 0;
    return store.subscribeFeedItems((ids) => {
      let latest: StreamingMessageMark | null = null;
      for (const id of ids) latest = streamingMark(store, id) ?? latest;
      if (latest === null) return;
      const now = Date.now();
      const tick = shouldTickStreamHaptic({ previous, latest, lastTickAt, now });
      previous = latest;
      if (!tick) return;
      lastTickAt = now;
      void Haptics.selectionAsync();
    });
  }, [store]);
}
