import type * as Y from 'yjs'
import { z } from 'zod'
import type { LiveOfflineStore } from './work-live-doc.svelte'


const UNSENT_KEY = 'solus.workLive.unsent'
const storedValue = z.union([z.string(), z.number()]).optional()

export function liveDatabaseName(hostKey: string, workId: string): string {
  return `solus-work-live:${hostKey}:${workId}`
}



export async function indexedDbOffline(name: string): Promise<((doc: Y.Doc) => LiveOfflineStore) | null> {
  if (!('indexedDB' in globalThis)) return null
  const { IndexeddbPersistence } = await import('y-indexeddb')
  return (doc) => {
    const persistence = new IndexeddbPersistence(name, doc)
    return {
      whenLoaded: persistence.whenSynced.then(() => undefined),
      get: async (key) => storedValue.parse(await persistence.get(key)),
      set: async (key, value) => { await persistence.set(key, value) },
      destroy: () => persistence.destroy(),
    }
  }
}

export interface UnsentLiveWork {
  database: string
  serverId: string
  workId: string
  title: string
  unsent: number
}

const unsentListSchema = z.array(z.object({
  database: z.string(),
  serverId: z.string(),
  workId: z.string(),
  title: z.string(),
  unsent: z.number(),
}))

export function unsentLiveWorks(serverId?: string): UnsentLiveWork[] {
  if (!('localStorage' in globalThis)) return []
  try {
    const parsed = unsentListSchema.safeParse(JSON.parse(localStorage.getItem(UNSENT_KEY) ?? '[]'))
    const works = parsed.success ? parsed.data : []
    return serverId ? works.filter((work) => work.serverId === serverId) : works
  } catch {
    return []
  }
}

export function recordUnsentLiveWork(work: UnsentLiveWork): void {
  if (!('localStorage' in globalThis)) return
  const others = unsentLiveWorks().filter((entry) => entry.database !== work.database)
  const next = work.unsent > 0 ? [...others, work] : others
  localStorage.setItem(UNSENT_KEY, JSON.stringify(next))
}

export async function clearLiveWorks(serverId?: string): Promise<void> {
  const cleared = unsentLiveWorks(serverId)
  if (cleared.length === 0) return
  const { clearDocument } = await import('y-indexeddb')
  await Promise.all(cleared.map((work) => clearDocument(work.database).catch(() => undefined)))
  if (!('localStorage' in globalThis)) return
  const kept = unsentLiveWorks().filter((work) => !cleared.some((gone) => gone.database === work.database))
  localStorage.setItem(UNSENT_KEY, JSON.stringify(kept))
}
