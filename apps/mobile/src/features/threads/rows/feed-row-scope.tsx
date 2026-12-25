import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import type { ConversationFeed } from "@solus-mobile/features/conversation/feed/conversation-feed";
import type { TranscriptItemSource } from "@solus-mobile/features/threads/use-transcript-items";
import { createContext, useContext } from "react";

export interface FeedRowScope {
  readonly openedAt?: number;
  readonly hostId: string;
  readonly sessionId: string;
  readonly items: TranscriptItemSource;
  readonly feed: ConversationFeed;
  readonly store: ConversationStore | null;
  readonly revealWork?: (ids: readonly string[]) => Promise<boolean>;
}

const FeedRowScopeContext = createContext<FeedRowScope | null>(null);

export const FeedRowScopeProvider = FeedRowScopeContext.Provider;

export function useFeedRowScope(): FeedRowScope {
  const scope = useContext(FeedRowScopeContext);
  if (!scope) throw new Error("A feed row needs a FeedRowScopeProvider.");
  return scope;
}
