import type { SolusToolPreferences } from '@solus/contracts/agent-tools'
import { SvelteMap } from 'svelte/reactivity'
import { serverConnections } from '@solus/client-core/server-connections'
import { settingsSyncStore } from '../../contexts/app/settings-sync.store.svelte'

interface SolusToolsState {
  preferences: SolusToolPreferences | null
  saving: boolean
  error: string
  revision: number
}

class SolusToolsStore {
  states = new SvelteMap<string, SolusToolsState>()
  private watches = new Map<string, { count: number; stop: () => void }>()

  watch(serverId: string): () => void {
    let watch = this.watches.get(serverId)
    if (!watch) {
      const stopConfig = serverConnections.eventsFor(serverId).subscribe('config.changed', ({ config }) => {
        const state = this.states.get(serverId)
        this.states.set(serverId, { preferences: config.solusTools ?? null, saving: state?.saving ?? false, error: config.solusTools ? '' : 'Update or restart this host to configure Solus tools.', revision: (state?.revision ?? 0) + 1 })
      })
      const stopStatus = serverConnections.onReadinessChange((hostId, status) => {
        if (hostId !== serverId) return
        if (status === 'ready') void this.load(serverId)
        else {
          const state = this.states.get(serverId)
          if (state) this.states.set(serverId, { ...state, error: 'Host disconnected.', revision: state.revision + 1 })
        }
      })
      watch = { count: 0, stop: () => { stopConfig(); stopStatus() } }
      this.watches.set(serverId, watch)
      void this.load(serverId)
    }
    watch.count++
    return () => { if (--watch.count === 0) { watch.stop(); this.watches.delete(serverId) } }
  }

  async load(serverId: string): Promise<void> {
    const state = this.states.get(serverId) ?? { preferences: null, saving: false, error: '', revision: 0 }
    this.states.set(serverId, state)
    const revision = state.revision
    try {
      const { config } = await serverConnections.apiFor(serverId).configGet()
      if (this.states.get(serverId)?.revision !== revision) return
      this.states.set(serverId, { ...state, preferences: config.solusTools ?? null, error: config.solusTools ? '' : 'Update or restart this host to configure Solus tools.', revision: revision + 1 })
    } catch {
      if (this.states.get(serverId)?.revision !== revision) return
      this.states.set(serverId, { ...state, error: 'Could not load Solus tools.' })
    }
  }

  async save(serverId: string, patch: SolusToolPreferences): Promise<void> {
    const state = this.states.get(serverId)
    if (!state || !state.preferences || state.saving || state.error) return
    this.states.set(serverId, { ...state, saving: true, error: '', revision: state.revision + 1 })
    try {
      const { config } = await serverConnections.apiFor(serverId).configUpdate({ solusTools: patch })
      settingsSyncStore.hostConfigChanged(serverId, { solusTools: patch })
      const current = this.states.get(serverId)!
      this.states.set(serverId, { ...current, preferences: current.revision === state.revision + 1 ? config.solusTools : current.preferences, saving: false })
    } catch {
      const current = this.states.get(serverId)!
      this.states.set(serverId, { ...current, saving: false, error: 'Could not save Solus tools.' })
    }
  }
}

export const solusToolsStore = new SolusToolsStore()
