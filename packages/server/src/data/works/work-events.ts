import type { HostEventMap } from '@solus/contracts/host-events'
import { afterDatabaseCommit } from '../../db/database'
import { createLogger } from '../../logger'

const log = createLogger('folio', 'work-events.ts')

export type WorkChange = HostEventMap['works.changed']

type WorksChangedListener = (change: WorkChange) => void
const listeners = new Set<WorksChangedListener>()
type WorkDeletedListener = (change: WorkChange) => Promise<() => Promise<number>>
const deletedListeners = new Set<WorkDeletedListener>()

export function onWorksChanged(listener: WorksChangedListener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function onWorkDeleted(listener: WorkDeletedListener): () => void {
  deletedListeners.add(listener)
  return () => deletedListeners.delete(listener)
}

export async function announceWorkDeleted(change: Omit<WorkChange, 'deleted'>): Promise<void> {
  const deleted: WorkChange = { ...change, deleted: true }
  const sends = await Promise.all([...deletedListeners].map(async (listener) => {
    try {
      return await listener(deleted)
    } catch (error) {
      log.error('work_deleted_listener_failed', { workId: change.workId, error: error instanceof Error ? error.message : String(error) })
      return null
    }
  }))
  await afterDatabaseCommit(async () => {
    await Promise.all(sends.map((send) => send?.()))
  })
}

export function emitWorkChanged(change: WorkChange): void {
  void afterDatabaseCommit(async () => {
    for (const listener of listeners) {
      try {
        listener(change)
      } catch (error) {
        log.error('works_changed_listener_failed', { workId: change.workId, error: error instanceof Error ? error.message : String(error) })
      }
    }
  })
}
