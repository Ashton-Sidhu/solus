import {
  type OfflineCacheDatabase,
  type OfflineCacheEntry,
  type OfflineCacheKind,
} from '@solus/client-core/offline-cache'

const DATABASE_NAME = 'solus-pull-requests'
const DATABASE_VERSION = 1
const META = 'meta'
const PAYLOAD = 'payload'
const BY_HOST_KIND = 'byHostKind'
const BY_HOST = 'byHost'

interface MetaRecord extends OfflineCacheEntry {
  hostId: string
  kind: OfflineCacheKind
}

interface PayloadRecord {
  hostId: string
  kind: OfflineCacheKind
  key: string
  payload: string
}

function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function committed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
    transaction.onabort = () => reject(transaction.error)
  })
}

function openDatabase(factory: IDBFactory, databaseName: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(databaseName, DATABASE_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      const meta = db.createObjectStore(META, { keyPath: ['hostId', 'kind', 'key'] })
      meta.createIndex(BY_HOST_KIND, ['hostId', 'kind'])
      meta.createIndex(BY_HOST, 'hostId')
      db.createObjectStore(PAYLOAD, { keyPath: ['hostId', 'kind', 'key'] })
    }
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => db.close()
      resolve(db)
    }
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error(`The ${databaseName} cache is held by another tab.`))
  })
}

export function indexedDbOfflineCacheDatabase(factory: IDBFactory, databaseName = DATABASE_NAME): OfflineCacheDatabase {
  let opened: Promise<IDBDatabase> | null = null
  const database = () => {
    if (opened) return opened
    const attempt = openDatabase(factory, databaseName)
    opened = attempt
    attempt.then(undefined, () => { if (opened === attempt) opened = null })
    return attempt
  }
  return {
    get: async (kind, hostId, key) => {
      const transaction = (await database()).transaction([META, PAYLOAD], 'readonly')
      const [meta, payload] = await Promise.all([
        done(transaction.objectStore(META).get([hostId, kind, key])) as Promise<MetaRecord | undefined>,
        done(transaction.objectStore(PAYLOAD).get([hostId, kind, key])) as Promise<PayloadRecord | undefined>,
      ])
      return meta && payload ? { payload: payload.payload, updatedAt: meta.updatedAt } : null
    },
    put: async (kind, hostId, entry) => {
      const transaction = (await database()).transaction([META, PAYLOAD], 'readwrite')
      transaction.objectStore(META).put({ hostId, kind, key: entry.key, bytes: entry.bytes, updatedAt: entry.updatedAt } satisfies MetaRecord)
      transaction.objectStore(PAYLOAD).put({ hostId, kind, key: entry.key, payload: entry.payload } satisfies PayloadRecord)
      await committed(transaction)
    },
    delete: async (kind, hostId, keys) => {
      const transaction = (await database()).transaction([META, PAYLOAD], 'readwrite')
      for (const key of keys) {
        transaction.objectStore(META).delete([hostId, kind, key])
        transaction.objectStore(PAYLOAD).delete([hostId, kind, key])
      }
      await committed(transaction)
    },
    entries: async (kind, hostId) => {
      const transaction = (await database()).transaction(META, 'readonly')
      const rows = await done(transaction.objectStore(META).index(BY_HOST_KIND).getAll([hostId, kind])) as MetaRecord[]
      return rows.map(({ key, bytes, updatedAt }) => ({ key, bytes, updatedAt }))
    },
    deleteHost: async (hostId) => {
      const transaction = (await database()).transaction([META, PAYLOAD], 'readwrite')
      const rows = await done(transaction.objectStore(META).index(BY_HOST).getAll(hostId)) as MetaRecord[]
      for (const row of rows) {
        transaction.objectStore(META).delete([row.hostId, row.kind, row.key])
        transaction.objectStore(PAYLOAD).delete([row.hostId, row.kind, row.key])
      }
      await committed(transaction)
    },
  }
}
