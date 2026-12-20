import { untrack } from 'svelte'
import { SvelteMap, SvelteSet } from 'svelte/reactivity'
import type { Automation, AutomationAction, AutomationRun, AutomationRunPoint, AutomationsChangedEvent, AutomationTrigger } from '@solus/contracts/types'
import { serverConnections } from '@solus/client-core/server-connections'
import { deleteAutomationSelection } from '@solus/client-core/automation-list'
import { upsertById } from '@solus/client-core/keep-equal'
import type { HostApi } from '@solus/client-core/host-api'
import type { ExecutionPreferences } from '@solus/contracts/settings'
import { recordVisibleInWindow } from '../../lib/organization-filter'
import { organizationSelection } from '../connections/organization-selection.store.svelte'
import { isSolusApiId } from '@solus/contracts/uplink'
import { RUN_GRAPH_WINDOW } from './run-graph-window'



interface PendingDelete {
  id: string
  hostId: string
}

export class AutomationsStore {
  executionPreferences: () => ExecutionPreferences = () => ({})
  private allItems = $state<Automation[]>([])
  runs = new SvelteMap<string, AutomationRun[]>()
  recentRuns = new SvelteMap<string, AutomationRunPoint[]>()
  private showsRunGraphs = false
  loading = $state(false)
  loaded = $state(false)
  private hostByAutomationId = new SvelteMap<string, string>()
  private loadedServerIds = new SvelteSet<string>()
  private loadingServerIds = new SvelteSet<string>()
  readonly loadErrors = new SvelteMap<string, string>()
  private hostWatches = new Map<string, { count: number; stop: () => void }>()
  private revision = 0
  private revisions = new Map<string, number>()
  private hostLoads = new Map<string, Promise<void>>()

  private pendingDeletes = new SvelteMap<string, PendingDelete>()

  items = $derived(this.pendingDeletes.size
    ? this.allItems.filter(item => !this.pendingDeletes.has(item.id))
    : this.allItems)

  watchHost(serverId: string): () => void {
    const hostId = serverConnections.resolveId(serverId)
    let watch = this.hostWatches.get(hostId)
    if (!watch) {
      const stopEvents = serverConnections.eventsFor(hostId).subscribe('automation.changed', (event) => this.applyChange(hostId, event))
      const stopStatus = serverConnections.onReadinessChange((changedHostId, status) => {
        if (changedHostId !== hostId) return
        if (status === 'ready') void this.loadAll(hostId)
        else this.loadErrors.set(hostId, 'Host disconnected. Schedule state may be out of date.')
      })
      watch = { count: 0, stop: () => { stopEvents(); stopStatus() } }
      this.hostWatches.set(hostId, watch)
      void this.loadAll(hostId)
    }
    watch.count++
    return () => {
      if (--watch.count === 0) {
        watch.stop()
        this.hostWatches.delete(hostId)
      }
    }
  }

  get visibleItems(): Automation[] {
    const activeOrganizationId = organizationSelection.activeOrganizationId
    return this.items.filter((automation) => recordVisibleInWindow(automation.organizationId, activeOrganizationId, this.hostByAutomationId.get(automation.id)))
  }

  itemsForHost(serverId: string): Automation[] {
    return this.itemsForHosts([serverId])
  }

  itemsForHosts(serverIds: readonly string[]): Automation[] {
    const resolvedServerIds = new Set(serverIds.map((serverId) => serverConnections.resolveId(serverId)))
    return this.visibleItems.filter((automation) => resolvedServerIds.has(this.hostByAutomationId.get(automation.id) ?? ''))
  }

  hasLoadedHost(serverId: string): boolean {
    return this.loadedServerIds.has(serverConnections.resolveId(serverId))
  }

  isLoadingHost(serverId: string): boolean {
    return this.loadingServerIds.has(serverConnections.resolveId(serverId))
  }

  isInitialLoadingHosts(serverIds: readonly string[]): boolean {
    return serverIds.some((serverId) => !this.hasLoadedHost(serverId) && this.isLoadingHost(serverId))
  }

  showRunGraphs(): void {
    if (this.showsRunGraphs) return
    this.showsRunGraphs = true
    for (const serverId of this.loadedServerIds) {
      if (!isSolusApiId(serverId) && !this.hostLoads.has(serverId)) void this.readRecentRuns(serverId)
    }
  }

  loadAll(serverId?: string): Promise<void> {
    return this.loadHosts(serverId === undefined ? serverConnections.serverIds() : [serverId])
  }

  async loadHosts(scope: readonly string[]): Promise<void> {
    await Promise.all(scope.map((serverId) => this.loadHost(serverConnections.resolveId(serverId))))
    this.loaded = true
  }

  private loadHost(serverId: string): Promise<void> {
    const existingLoad = this.hostLoads.get(serverId)
    if (existingLoad) return existingLoad
    this.loadingServerIds.add(serverId)
    this.loading = true
    const load = this.readHost(serverId).finally(() => {
      this.hostLoads.delete(serverId)
      this.loadingServerIds.delete(serverId)
      this.loadedServerIds.add(serverId)
      this.loading = this.loadingServerIds.size > 0
    })
    this.hostLoads.set(serverId, load)
    return load
  }

  private async readHost(serverId: string): Promise<void> {
    if (isSolusApiId(serverId)) return
    const startedRevision = this.revision
    let list: Automation[]
    let recentRuns: AutomationRunPoint[] | null
    try {
      const api = serverConnections.apiFor(serverId)
      const read = Promise.all([
        api.automationList(),
        this.showsRunGraphs ? api.automationRecentRuns(RUN_GRAPH_WINDOW).catch((): AutomationRunPoint[] => []) : null,
      ])
      read.catch(() => {})
      const capabilities = await serverConnections.capabilitiesFor(serverId)
      if (capabilities.automations !== true) return
      ;[list, recentRuns] = await read
    } catch (error) {
      console.error('automation list host load failed', serverId, error)
      this.loadErrors.set(serverId, 'Schedule state is unavailable. Reconnect or retry.')
      return
    }
    this.loadErrors.delete(serverId)
    const runsByAutomation = recentRuns ? runsByAutomationOf(recentRuns) : null
    const liveIds = new Set<string>()
    for (const automation of list) {
      liveIds.add(automation.id)
      if ((this.revisions.get(automation.id) ?? 0) > startedRevision) continue
      this.hostByAutomationId.set(automation.id, serverId)
      if (runsByAutomation) this.recentRuns.set(automation.id, runsByAutomation.get(automation.id) ?? [])
      this.upsert(automation)
    }
    for (let index = this.allItems.length - 1; index >= 0; index--) {
      const automation = this.allItems[index]
      if (this.hostByAutomationId.get(automation.id) !== serverId) continue
      if ((this.revisions.get(automation.id) ?? 0) > startedRevision) continue
      if (liveIds.has(automation.id)) continue
      this.pendingDeletes.delete(automation.id)
      this.allItems.splice(index, 1)
      this.runs.delete(automation.id)
      this.recentRuns.delete(automation.id)
      this.hostByAutomationId.delete(automation.id)
    }
  }

  private async readRecentRuns(serverId: string): Promise<void> {
    const startedRevision = this.revision
    const runs = await serverConnections.apiFor(serverId).automationRecentRuns(RUN_GRAPH_WINDOW).catch((): AutomationRunPoint[] => [])
    const runsByAutomation = runsByAutomationOf(runs)
    for (const [automationId, hostId] of this.hostByAutomationId) {
      if (hostId !== serverId || (this.revisions.get(automationId) ?? 0) > startedRevision) continue
      this.recentRuns.set(automationId, runsByAutomation.get(automationId) ?? [])
    }
  }

  get(id: string): Automation | undefined {
    if (this.pendingDeletes.has(id)) return undefined
    return this.allItems.find((a) => a.id === id)
  }

  hostFor(id: string | null | undefined): string | null {
    return id ? this.hostByAutomationId.get(id) ?? null : null
  }

  private apiForAutomation(id: string): HostApi {
    const serverId = this.hostByAutomationId.get(id) ?? serverConnections.defaultServerId()
    if (!serverId) throw new Error('Primary Solus connection has not been registered')
    return serverConnections.apiFor(serverId)
  }

  private upsert(a: Automation): void {
    this.revisions.set(a.id, ++this.revision)
    const i = this.allItems.findIndex((x) => x.id === a.id)
    if (i === -1) this.allItems.unshift(a)
    else this.allItems[i] = a
  }

  applyChange(serverId: string, event: AutomationsChangedEvent): void {
    if (event.kind === 'deleted') {
      this.revisions.set(event.automationId, ++this.revision)
      if (this.hostByAutomationId.get(event.automationId) !== serverId) return
      const i = this.allItems.findIndex((a) => a.id === event.automationId)
      if (i !== -1) this.allItems.splice(i, 1)
      this.pendingDeletes.delete(event.automationId)
      this.runs.delete(event.automationId)
      this.recentRuns.delete(event.automationId)
      this.hostByAutomationId.delete(event.automationId)
      return
    }
    // A local host can publish the same change over both its saved connection and the local alias.
    const owner = this.hostFor(event.automation.id)
    if (owner && owner !== serverId) return
    this.hostByAutomationId.set(event.automation.id, serverId)
    this.upsert(event.automation)
    if (event.kind === 'run-started' || event.kind === 'run-updated' || event.kind === 'run-finished') {
      this.applyRecentRun(event.run)
      const existing = this.runs.get(event.automation.id)
      if (existing) this.runs.set(event.automation.id, upsertById(existing, event.run, 'start'))
    }
  }

  private applyRecentRun({ id, automationId, startedAt, finishedAt, status, queued }: AutomationRun): void {
    const point: AutomationRunPoint = { id, automationId, startedAt, finishedAt, status, queued }
    const existing = this.recentRuns.get(automationId) ?? []
    const i = existing.findIndex((r) => r.id === id)
    const next = i === -1 ? [point, ...existing].slice(0, RUN_GRAPH_WINDOW) : existing.with(i, point)
    this.recentRuns.set(automationId, next)
  }

  async create(
    serverId: string,
    name: string,
    action: AutomationAction,
    trigger: AutomationTrigger,
    enabled = true,
    executionPreferences: ExecutionPreferences = this.executionPreferences(),
  ): Promise<Automation> {
    const capabilities = await serverConnections.capabilitiesFor(serverId)
    if (action.targetSessionId && !capabilities.automationTargets) throw new Error('Update this host to target a session.')
    if (capabilities.automations !== true) {
      throw new Error('Automations are not supported on this host')
    }
    const created = await serverConnections.apiFor(serverId).automationCreate(name, action, enabled, trigger, executionPreferences)
    this.hostByAutomationId.set(created.id, serverId)
    this.upsert(created)
    return created
  }

  async clone(id: string): Promise<Automation> {
    const source = this.get(id)
    const serverId = this.hostByAutomationId.get(id) ?? serverConnections.defaultServerId()
    if (!source || !serverId) throw new Error('Automation not found')
    const { name, action, trigger, executionPreferences } = $state.snapshot(source)
    return this.create(serverId, `${name} copy`, action, trigger, false, executionPreferences?.preferences)
  }

  async update(
    id: string,
    patch: { archived?: boolean; name?: string; enabled?: boolean; favorite?: boolean; action?: Partial<AutomationAction>; trigger?: AutomationTrigger },
  ): Promise<void> {
    if (patch.action?.targetSessionId || this.get(id)?.action.targetSessionId) {
      const serverId = this.hostFor(id)
      if (!serverId || !(await serverConnections.capabilitiesFor(serverId)).automationTargets) throw new Error('Update this host to target a session.')
      if (serverId !== this.hostFor(id)) throw new Error('The automation host changed. Reload the automation.')
    }
    const edits = patch.action !== undefined || patch.trigger !== undefined
    const updated = await this.apiForAutomation(id).automationUpdate(id, edits ? { ...patch, executionPreferences: this.executionPreferences() } : patch)
    if (updated) this.upsert(updated)
  }

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    const updated = await this.apiForAutomation(id).automationSetEnabled(id, enabled)
    if (updated) this.upsert(updated)
  }

  async setFavorite(id: string, favorite: boolean): Promise<void> {
    const updated = await this.apiForAutomation(id).automationUpdate(id, { favorite })
    if (updated) this.upsert(updated)
  }

  softRemove(ids: string[]): PendingDelete[] {
    const pending: PendingDelete[] = []
    for (const id of ids) {
      const hostId = this.hostFor(id)
      if (!hostId || this.pendingDeletes.has(id)) continue
      const entry = { id, hostId }
      this.pendingDeletes.set(id, entry)
      pending.push(entry)
    }
    return pending
  }

  restorePending(pending: PendingDelete[]): void {
    for (const entry of pending) {
      if (this.pendingDeletes.get(entry.id) === entry) this.pendingDeletes.delete(entry.id)
    }
  }

  async commitPending(pending: PendingDelete[]): Promise<number> {
    const failed = await deleteAutomationSelection(pending, async entry => {
      const { id, hostId } = entry
      if (this.pendingDeletes.get(id) !== entry) return true
      if (this.hostFor(id) !== hostId) return false
      const deleted = await serverConnections.apiFor(hostId).automationDelete(id)
      if (deleted && this.pendingDeletes.get(id) === entry) {
        this.applyChange(hostId, { kind: 'deleted', automationId: id })
      }
      return deleted
    })
    this.restorePending(pending)
    return failed.size
  }

  async runNow(id: string): Promise<void> {
    if (!await this.apiForAutomation(id).automationRun(id)) throw new Error('This automation is paused or unavailable.')
    await Promise.all([this.refreshOne(id), this.loadRuns(id)])
  }

  async cancel(id: string): Promise<void> {
    await this.apiForAutomation(id).automationCancel(id)
    await Promise.all([this.refreshOne(id), this.loadRuns(id)])
  }

  async refreshOne(id: string): Promise<void> {
    const revision = this.revisions.get(id)
    const fresh = await this.apiForAutomation(id).automationRead(id)
    if (fresh && revision === this.revisions.get(id)) this.upsert(fresh)
  }

  async loadRuns(id: string): Promise<void> {
    const host = this.hostFor(id)
    const previous = untrack(() => this.runs.get(id))
    if (!previous) this.runs.set(id, [])
    const runs = await this.apiForAutomation(id).automationListRuns(id)
    if (this.hostFor(id) !== host) return
    const current = this.runs.get(id)
    if (current?.length && current !== previous) {
      const loaded = new Set(previous)
      const updated = current.filter(run => !loaded.has(run))
      const changedIds = new Set(updated.map(run => run.id))
      this.runs.set(id, [...updated, ...runs.filter(run => !changedIds.has(run.id))])
    } else this.runs.set(id, runs)
  }
}

function runsByAutomationOf(runs: readonly AutomationRunPoint[]): Map<string, AutomationRunPoint[]> {
  const byAutomation = new Map<string, AutomationRunPoint[]>()
  for (const run of runs) {
    const held = byAutomation.get(run.automationId)
    if (held) held.push(run)
    else byAutomation.set(run.automationId, [run])
  }
  return byAutomation
}
