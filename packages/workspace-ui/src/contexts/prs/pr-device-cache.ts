import { OfflineCache, memoryOfflineCacheDatabase } from '@solus/client-core/offline-cache'
import { indexedDbOfflineCacheDatabase } from '../../lib/offline-cache-indexeddb'

export const prDeviceCache = new OfflineCache(
  'indexedDB' in globalThis ? indexedDbOfflineCacheDatabase(globalThis.indexedDB) : memoryOfflineCacheDatabase(),
)
