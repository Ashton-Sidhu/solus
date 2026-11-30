import { OfflineCache } from '@solus/client-core/offline-cache'
import { sessionHistoryCache } from '@solus/client-core/session-history-cache'
import { indexedDbOfflineCacheDatabase } from '../../lib/offline-cache-indexeddb'

const DATABASE_NAME = 'solus-session-history'
let attached = false

/** Attach IndexedDB persistence to the shared session history cache once on desktop and web. */
export function attachSessionHistoryDeviceCache(): void {
  if (attached || !('indexedDB' in globalThis)) return
  attached = true
  sessionHistoryCache.attachStorage(new OfflineCache(indexedDbOfflineCacheDatabase(globalThis.indexedDB, DATABASE_NAME)))
}
