import type { IntegrationPlace } from '@solus/contracts/integration-types'
import { mcpPlaceKey, mcpScopeOf, type McpScope } from '@solus/client-core/mcp-scope'
import { serverConnections } from '@solus/client-core/server-connections'
import { SvelteMap } from 'svelte/reactivity'
import { errorText } from './integration-sign-ins.svelte'

export type McpPlaceRead =
  | { kind: 'loading' }
  | { kind: 'loaded'; scope: McpScope }
  | { kind: 'failed'; message: string }

export class McpPlacesStore {
  private readonly reads = new SvelteMap<string, McpPlaceRead>()
  private readonly revisions = new Map<string, number>()

  constructor() {
    serverConnections.onReadinessChange((hostId, status) => {
      if (status === 'ready') return
      for (const key of this.reads.keys()) if (key.startsWith(`${hostId}\u0000`)) this.reads.delete(key)
    })
  }

  readOf(serverId: string, place: IntegrationPlace): McpPlaceRead | undefined {
    return this.reads.get(keyOf(serverId, place))
  }

  scopeOf(serverId: string, place: IntegrationPlace | null): McpScope | null {
    if (!place) return null
    const read = this.readOf(serverId, place)
    return read?.kind === 'loaded' ? read.scope : null
  }

  async ensure(serverId: string, place: IntegrationPlace, refresh = false): Promise<void> {
    const key = keyOf(serverId, place)
    const known = this.reads.get(key)
    if (known && (!refresh || known.kind === 'loading')) return
    const revision = (this.revisions.get(key) ?? 0) + 1
    this.revisions.set(key, revision)
    if (known?.kind !== 'loaded') this.reads.set(key, { kind: 'loading' })
    try {
      const keys = await serverConnections.apiFor(serverId).integrationPlace(place)
      if (this.revisions.get(key) === revision) this.reads.set(key, { kind: 'loaded', scope: mcpScopeOf(keys) })
    } catch (cause) {
      if (this.revisions.get(key) === revision) this.reads.set(key, { kind: 'failed', message: errorText(cause, 'Could not read this place on the host.') })
    }
  }
}

function keyOf(serverId: string, place: IntegrationPlace): string {
  return `${serverId}\u0000${mcpPlaceKey(place)}`
}
