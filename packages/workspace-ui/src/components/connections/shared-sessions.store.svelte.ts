import { SvelteMap, SvelteSet } from 'svelte/reactivity'
import { serverConnections } from '@solus/client-core/server-connections'
import { sharedSessionsRefreshDelay } from '@solus/client-core/share-link-summary'
import type { SharedSessionLink } from '@solus/contracts/sharing'
import { toasts } from '../../lib/toasts'

type SharedSessions =
  | { state: 'loading' }
  | { state: 'ready'; links: SharedSessionLink[]; readAt: number }
  | { state: 'error' }

class SharedSessionsStore {
  readonly byServer = new SvelteMap<string, SharedSessions>()
  readonly stopping = new SvelteSet<string>()
  private readonly reads = new Map<string, number>()
  private readonly expiryTimers = new Map<string, ReturnType<typeof setTimeout>>()

  watch(serverId: string): () => void {
    const stopChanges = serverConnections.eventsFor(serverId).subscribe('share.changed', ({ resource }) => {
      if (resource.kind === 'session') void this.load(serverId)
    })
    void this.load(serverId)
    return () => {
      stopChanges()
      this.reads.set(serverId, this.nextRead(serverId))
      clearTimeout(this.expiryTimers.get(serverId))
      this.byServer.delete(serverId)
    }
  }

  async load(serverId: string): Promise<void> {
    const read = this.nextRead(serverId)
    this.reads.set(serverId, read)
    if (this.byServer.get(serverId)?.state !== 'ready') this.byServer.set(serverId, { state: 'loading' })
    try {
      const shared = await serverConnections.apiFor(serverId).shareSessionLinks()
      if (this.reads.get(serverId) !== read) return
      this.byServer.set(serverId, { state: 'ready', links: shared.links, readAt: Date.now() })
      clearTimeout(this.expiryTimers.get(serverId))
      const delay = sharedSessionsRefreshDelay(shared)
      if (delay !== null) this.expiryTimers.set(serverId, setTimeout(() => void this.load(serverId), delay))
    } catch {
      if (this.reads.get(serverId) === read) this.byServer.set(serverId, { state: 'error' })
    }
  }

  async stopSharing(serverId: string, link: SharedSessionLink): Promise<void> {
    if (this.stopping.has(link.linkId)) return
    this.stopping.add(link.linkId)
    try {
      await serverConnections.apiFor(serverId).shareSetLink({ resource: { kind: 'session', id: link.sessionId }, role: null, linkId: link.linkId })
    } catch (error) {
      toasts.error(error instanceof Error ? error.message : 'Could not stop sharing')
    }
    if (this.byServer.has(serverId)) await this.load(serverId)
    this.stopping.delete(link.linkId)
  }

  private nextRead(serverId: string): number {
    return (this.reads.get(serverId) ?? 0) + 1
  }
}

export const sharedSessionsStore = new SharedSessionsStore()
