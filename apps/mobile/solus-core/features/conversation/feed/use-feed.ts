import { useCallback, useSyncExternalStore } from 'react'
import { useListened } from '../../../app/app-context'
import type { ConversationMeta, ConversationStore } from '../conversation-store'
import type { ConversationFeed, FeedSummary } from './conversation-feed'
import type { FeedExpansion } from './feed-expansion'
import type { FeedRow } from './feed-rows'

export function useFeedRows(feed: ConversationFeed): readonly FeedRow[] {
  return useListened(feed.changes, feed.rows)
}

export function useFeedSummary(feed: ConversationFeed): FeedSummary {
  return useListened(feed.changes, feed.summary)
}

export function useFeedOpen(expansion: FeedExpansion, key: string): boolean {
  const subscribe = useCallback((listener: () => void) => expansion.subscribeKey(key, listener), [expansion, key])
  const read = useCallback(() => expansion.isOpen(key), [expansion, key])
  return useSyncExternalStore(subscribe, read, read)
}

export function useConversationMeta<T>(store: ConversationStore, select: (meta: ConversationMeta) => T): T {
  const read = useCallback(() => select(store.metaSnapshotOf()), [store, select])
  return useSyncExternalStore(store.meta.subscribe, read, read)
}
