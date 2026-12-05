import { serverConnections } from '@solus/client-core/server-connections'
import type { LiveHost, WorkLiveDoc } from './work-live-doc.svelte'

export interface WorkLiveLease {
  readonly live: Promise<WorkLiveDoc>
  release(): void
}

function liveHost(serverId: string): LiveHost {
  return {
    api: () => serverConnections.apiFor(serverId),
    subscribe: (type, listener) => serverConnections.eventsFor(serverId).subscribe(type, listener),
    onConnection: (listener) => serverConnections.onReadinessChange((changed, readiness) => {
      if (changed !== serverId) return
      if (readiness === 'ready') listener(true)
      else if (readiness === 'reconnecting' || readiness === 'unreachable' || readiness === 'refused') listener(false)
    }),
    isConnected: () => serverConnections.readinessFor(serverId).readiness === 'ready',
  }
}

export class WorkLiveStore {
  private readonly held = new Map<string, { live: Promise<WorkLiveDoc>; refs: number }>()

  constructor(private readonly options: { title: (workId: string) => string }) {}

  acquire(serverId: string, workId: string, onLocalEdit?: () => void): WorkLiveLease {
    const key = `${serverId}\u0000${workId}`
    let entry = this.held.get(key)
    if (!entry) {
      const live = this.open(serverId, workId, onLocalEdit)
      entry = { live, refs: 0 }
      this.held.set(key, entry)
      live.catch(() => { if (this.held.get(key) === entry) this.held.delete(key) })
    }
    entry.refs += 1
    const held = entry
    let released = false
    return {
      live: held.live,
      release: () => {
        if (released) return
        released = true
        held.refs -= 1
        if (held.refs > 0) return
        this.held.delete(key)
        void held.live.then((live) => live.destroy(), () => {})
      },
    }
  }

  private async open(serverId: string, workId: string, onLocalEdit?: () => void): Promise<WorkLiveDoc> {
    const [{ WorkLiveDoc }, { indexedDbOffline, liveDatabaseName, recordUnsentLiveWork }, schemaVersion] = await Promise.all([
      import('./work-live-doc.svelte'),
      import('./work-live-offline'),
      import('@solus/document-model/schema').then((schema) => schema.DOCUMENT_SCHEMA_VERSION),
    ])
    const database = liveDatabaseName(serverId, workId)
    const live = new WorkLiveDoc({
      workId,
      schemaVersion,
      host: liveHost(serverId),
      offline: (await indexedDbOffline(database)) ?? undefined,
      onLocalEdit,
      onUnsentChange: (unsent) => recordUnsentLiveWork({ database, serverId, workId, title: this.options.title(workId), unsent }),
    })
    void live.start()
    return live
  }
}
