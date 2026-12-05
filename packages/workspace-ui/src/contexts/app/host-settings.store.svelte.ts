import { SvelteMap } from 'svelte/reactivity'
import { serverConnections } from '@solus/client-core/server-connections'
import { subscribeAllHosts } from '@solus/client-core/host-events'
import type { HostConfigPatch, HostConfigSnapshot } from '@solus/contracts/host-config'
import { settingsSyncStore } from './settings-sync.store.svelte'

export interface HostSettingsState {
  previewTunnelEnabled: boolean | undefined
  worktreeCleanupEnabled: boolean | undefined
  worktreeCleanupUnavailable: boolean
  agentAutoUpdates: boolean
  publicAddress: string
  reviewWarmingByProject: Record<string, boolean>
  analyticsEnabled: boolean
  saving: boolean
  error: string
}

class HostSettingsStore {
  readonly states = new SvelteMap<string, HostSettingsState>()
  private readonly revisions = new Map<string, number>()
  private stop: (() => void) | null = null

  start(): () => void {
    if (this.stop) return this.stop
    const stopEvents = subscribeAllHosts('config.changed', (serverId, snapshot) => {
      this.nextRevision(serverId)
      this.adopt(serverId, snapshot)
    })
    const stopStatus = serverConnections.onReadinessChange((serverId, status) => {
      if (status === 'ready') void this.load(serverId)
    })
    for (const serverId of serverConnections.serverIds()) void this.load(serverId)
    this.stop = () => {
      stopEvents()
      stopStatus()
      this.stop = null
    }
    return this.stop
  }

  isReviewWarmingEnabled(serverId: string, projectPath: string): boolean {
    return this.states.get(serverId)?.reviewWarmingByProject[projectPath] === true
  }

  async load(serverId: string): Promise<void> {
    const revision = this.nextRevision(serverId)
    try {
      const snapshot = await serverConnections.apiFor(serverId).configGet()
      if (this.revisions.get(serverId) === revision) this.adopt(serverId, snapshot)
    } catch {
      if (this.revisions.get(serverId) !== revision) return
      const state = this.states.get(serverId)
      if (state) this.states.set(serverId, { ...state, error: 'Could not load this host’s settings.' })
    }
  }

  async setReviewWarmingEnabled(serverId: string, projectPath: string, enabled: boolean): Promise<void> {
    if (!projectPath || projectPath === '~') return
    const state = this.states.get(serverId)
    if (!state) return
    const reviewWarmingByProject = { ...state.reviewWarmingByProject, [projectPath]: enabled }
    await this.write(serverId, { reviewWarmingByProject }, { reviewWarmingByProject })
  }

  async setHostAnalyticsEnabled(serverId: string, enabled: boolean): Promise<void> {
    const state = this.states.get(serverId)
    if (!state) return
    await this.write(serverId, { analyticsEnabled: enabled }, { analyticsEnabled: enabled })
  }

  async setPreviewTunnelEnabled(serverId: string, enabled: boolean): Promise<void> {
    await this.write(serverId, { previewTunnelEnabled: enabled }, { previewTunnelEnabled: enabled })
  }

  async setWorktreeCleanupEnabled(serverId: string, enabled: boolean): Promise<void> {
    await this.write(serverId, { worktreeCleanupEnabled: enabled }, { worktreeCleanupEnabled: enabled })
  }

  async setAgentAutoUpdates(serverId: string, enabled: boolean): Promise<void> {
    await this.write(serverId, { agentAutoUpdates: enabled }, { agentAutoUpdates: enabled })
  }

  async setPublicAddress(serverId: string, publicAddress: string): Promise<void> {
    await this.write(serverId, { publicAddress }, { publicAddress })
  }

  private async write(
    serverId: string,
    patch: HostConfigPatch,
    optimistic: Partial<HostSettingsState>,
  ): Promise<void> {
    const previous = this.states.get(serverId)
    if (!previous || previous.saving) return
    const revision = this.nextRevision(serverId)
    this.states.set(serverId, { ...previous, ...optimistic, saving: true, error: '' })
    try {
      const snapshot = await serverConnections.apiFor(serverId).configUpdate(patch)
      settingsSyncStore.hostConfigChanged(serverId, patch)
      if (this.revisions.get(serverId) === revision) this.adopt(serverId, snapshot)
    } catch (error) {
      if (this.revisions.get(serverId) !== revision) return
      this.states.set(serverId, { ...previous, saving: false, error: error instanceof Error ? error.message : 'Could not save this host’s settings.' })
    }
  }

  private nextRevision(serverId: string): number {
    const revision = (this.revisions.get(serverId) ?? 0) + 1
    this.revisions.set(serverId, revision)
    return revision
  }

  private adopt(serverId: string, snapshot: HostConfigSnapshot): void {
    this.states.set(serverId, {
      previewTunnelEnabled: snapshot.config.previewTunnelEnabled,
      worktreeCleanupEnabled: snapshot.config.worktreeCleanupEnabled,
      worktreeCleanupUnavailable: snapshot.worktreeCleanupUnavailable === true,
      agentAutoUpdates: snapshot.config.agentAutoUpdates ?? false,
      publicAddress: snapshot.config.publicAddress ?? '',
      reviewWarmingByProject: { ...snapshot.config.reviewWarmingByProject },
      analyticsEnabled: snapshot.config.analyticsEnabled,
      saving: false,
      error: '',
    })
  }
}

export const hostSettingsStore = new HostSettingsStore()
