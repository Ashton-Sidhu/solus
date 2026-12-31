import { SvelteMap } from 'svelte/reactivity'
import { serverConnections } from '@solus/client-core/server-connections'
import { subscribeAllHosts } from '@solus/client-core/host-events'
import {
  HOST_CONFIG_KEYS,
  mergeHostConfig,
  type HostConfig,
  type HostConfigKey,
  type HostConfigPatch,
  type HostConfigSnapshot,
} from '@solus/contracts/host-config'

type SaveErrors = Partial<Record<HostConfigKey, string>>

interface HostSettingsRecord {
  saved: HostConfigSnapshot | null
  unsaved: readonly HostConfigPatch[]
  loadError: string
  saveErrors: SaveErrors
}

const UNREAD: HostSettingsRecord = { saved: null, unsaved: [], loadError: '', saveErrors: {} }

export class HostSettingsStore {
  private readonly records = new SvelteMap<string, HostSettingsRecord>()
  private readonly revisions = new Map<string, number>()
  private readonly savedListeners = new Set<(serverId: string, before: HostConfig, after: HostConfig) => void>()
  private stop: (() => void) | null = null

  start(): () => void {
    if (this.stop) return this.stop
    const stopEvents = subscribeAllHosts('config.changed', (serverId, snapshot) => this.adopt(serverId, snapshot))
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

  /** Hears only the changes that this app saved. */
  onSaved(listener: (serverId: string, before: HostConfig, after: HostConfig) => void): () => void {
    this.savedListeners.add(listener)
    return () => { this.savedListeners.delete(listener) }
  }

  configFor(serverId: string): HostConfig | undefined {
    const record = this.records.get(serverId)
    return record?.saved ? record.unsaved.reduce(mergeHostConfig, record.saved.config) : undefined
  }

  isSaving(serverId: string, key: HostConfigKey): boolean {
    return this.records.get(serverId)?.unsaved.some((patch) => patch[key] !== undefined) === true
  }

  errorFor(serverId: string, key: HostConfigKey): string {
    const record = this.records.get(serverId)
    return record?.saveErrors[key] || record?.loadError || ''
  }

  isWorktreeCleanupUnavailable(serverId: string): boolean {
    return this.records.get(serverId)?.saved?.worktreeCleanupUnavailable === true
  }

  isReviewWarmingEnabled(serverId: string, projectPath: string): boolean {
    return this.configFor(serverId)?.reviewWarmingByProject[projectPath] === true
  }

  async load(serverId: string): Promise<void> {
    const revision = this.nextRevision(serverId)
    try {
      const snapshot = await serverConnections.apiFor(serverId).configGet()
      if (this.revisions.get(serverId) !== revision) return
      this.adopt(serverId, snapshot)
      this.patchRecord(serverId, { saveErrors: {} })
    } catch {
      if (this.revisions.get(serverId) === revision) this.patchRecord(serverId, { loadError: 'Could not load this host’s settings.' })
    }
  }

  async setReviewWarmingEnabled(serverId: string, projectPath: string, enabled: boolean): Promise<void> {
    const config = this.configFor(serverId)
    if (!config || !projectPath || projectPath === '~') return
    await this.update(serverId, { reviewWarmingByProject: { ...config.reviewWarmingByProject, [projectPath]: enabled } })
  }

  async update(serverId: string, patch: HostConfigPatch): Promise<boolean> {
    const record = this.records.get(serverId)
    if (!record?.saved) return false
    const before = record.saved.config
    const keys = HOST_CONFIG_KEYS.filter((key) => patch[key] !== undefined)
    this.patchRecord(serverId, { unsaved: [...record.unsaved, patch], saveErrors: withErrors(record.saveErrors, keys, '') })
    try {
      const snapshot = await serverConnections.apiFor(serverId).configUpdate(patch)
      this.adopt(serverId, snapshot)
      for (const listener of this.savedListeners) listener(serverId, before, snapshot.config)
      return true
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not save this host’s settings.'
      this.patchRecord(serverId, { saveErrors: withErrors(this.recordFor(serverId).saveErrors, keys, message) })
      return false
    } finally {
      this.patchRecord(serverId, { unsaved: this.recordFor(serverId).unsaved.filter((unsaved) => unsaved !== patch) })
    }
  }

  private adopt(serverId: string, saved: HostConfigSnapshot): void {
    this.nextRevision(serverId)
    this.patchRecord(serverId, { saved, loadError: '' })
  }

  private nextRevision(serverId: string): number {
    const revision = (this.revisions.get(serverId) ?? 0) + 1
    this.revisions.set(serverId, revision)
    return revision
  }

  private recordFor(serverId: string): HostSettingsRecord {
    return this.records.get(serverId) ?? UNREAD
  }

  private patchRecord(serverId: string, change: Partial<HostSettingsRecord>): void {
    this.records.set(serverId, { ...this.recordFor(serverId), ...change })
  }
}

function withErrors(errors: SaveErrors, keys: readonly HostConfigKey[], message: string) {
  const next = { ...errors }
  for (const key of keys) next[key] = message
  return next
}

export const hostSettingsStore = new HostSettingsStore()
