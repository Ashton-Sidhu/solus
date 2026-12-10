import { SvelteMap } from 'svelte/reactivity'
import { serverConnections } from '@solus/client-core/server-connections'
import type { OtelSettingsSnapshot } from '@solus/contracts/types'

type OtelStatus = Omit<OtelSettingsSnapshot, 'settings'>

class OtelStatusStore {
  readonly statuses = new SvelteMap<string, OtelStatus>()
  readonly errors = new SvelteMap<string, string>()
  private readonly revisions = new Map<string, number>()

  watch(serverId: string): () => void {
    const stopConfig = serverConnections.eventsFor(serverId).subscribe('config.changed', () => void this.load(serverId))
    const stopReadiness = serverConnections.onReadinessChange((changedId, readiness) => {
      if (changedId === serverId && readiness === 'ready') void this.load(serverId)
    })
    void this.load(serverId)
    return () => {
      stopConfig()
      stopReadiness()
    }
  }

  async load(serverId: string): Promise<void> {
    const revision = (this.revisions.get(serverId) ?? 0) + 1
    this.revisions.set(serverId, revision)
    try {
      const { managedByEnvironment, active } = await serverConnections.apiFor(serverId).otelSettingsGet()
      if (this.revisions.get(serverId) !== revision) return
      this.statuses.set(serverId, { managedByEnvironment, active })
      this.errors.delete(serverId)
    } catch {
      if (this.revisions.get(serverId) === revision) this.errors.set(serverId, 'Could not load telemetry settings.')
    }
  }
}

export const otelStatusStore = new OtelStatusStore()
