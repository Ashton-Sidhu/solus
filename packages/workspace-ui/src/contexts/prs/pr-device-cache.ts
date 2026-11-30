import { OfflineCache, memoryOfflineCacheDatabase } from '@solus/client-core/offline-cache'
import { indexedDbOfflineCacheDatabase } from '../../lib/offline-cache-indexeddb'

/** This device's pull request cache: IndexedDB where the browser has it. */
export const prDeviceCache = new OfflineCache(
  'indexedDB' in globalThis ? indexedDbOfflineCacheDatabase(globalThis.indexedDB) : memoryOfflineCacheDatabase(),
)
