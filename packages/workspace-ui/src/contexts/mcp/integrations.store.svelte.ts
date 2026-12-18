import { startupServers } from './startup.svelte'
import { connectionNeedsAttention } from '@solus/contracts/integration-types'
import { showsFactsOnRow } from '@solus/contracts/integrations/command-server'
import { CommandProcesses } from '@solus/client-core/command-processes'
import type { CatalogCategoryId, CatalogPage, Integration, IntegrationCatalogListRequest, IntegrationChangedEvent, IntegrationConnectionChangedEvent, IntegrationCreateRequest, IntegrationFacts, IntegrationOAuthClientInput, IntegrationProbeResult, IntegrationUpdateRequest } from '@solus/contracts/integration-types'
import { SvelteMap, SvelteSet } from 'svelte/reactivity'
import { serverConnections } from '@solus/client-core/server-connections'
import { upsertById } from '@solus/client-core/keep-equal'
import { hostCatalog } from '@solus/client-core/host-catalog'
import { INTEGRATION_OAUTH_LOOPBACK_URL } from '@solus/contracts/integrations/oauth-callback'
import { IntegrationSignIn } from '@solus/contracts/integrations/integration-sign-in'
import type { SetupHandoff } from '@solus/contracts/integrations/setup-handoff'
import { errorText, IntegrationSignIns, isUnsupportedHostError, type IntegrationsState } from './integration-sign-ins.svelte'

export type ProbeAttempt = { result: IntegrationProbeResult } | { error: string }

export class IntegrationsStore extends IntegrationSignIns {
  private watches = new Map<string, { count: number; stop: () => void }>()
  private eventSequence = new Map<string, number>()
  private connectionRevisions = new Map<string, number>()
  private connectionEventsDuringLoad = new Map<string, Set<string>>()
  private onSignInExpired: ((serverId: string, integrationName: string) => void) | null = null

  listen(onSignInExpired: (serverId: string, integrationName: string) => void): () => void {
    this.onSignInExpired = onSignInExpired
    const releases = new Map<string, () => void>()
    const follow = (serverId: string) => { if (!releases.has(serverId)) releases.set(serverId, this.watch(serverId)) }
    for (const serverId of serverConnections.serverIds()) follow(serverId)
    const stopCreated = serverConnections.onConnectionCreated((connection) => follow(connection.serverId))
    const stopRemoving = hostCatalog.onForgotten((server) => {
      releases.get(server.id)?.()
      releases.delete(server.id)
      if (!this.watches.has(server.id)) this.states.delete(server.id)
    })
    return () => {
      stopCreated()
      stopRemoving()
      for (const release of releases.values()) release()
      releases.clear()
      this.onSignInExpired = null
    }
  }

  get attentionCount(): number {
    let count = startupServers.count
    for (const state of this.states.values()) {
      for (const connection of state.connections.values()) if (connectionNeedsAttention(connection)) count++
    }
    return count
  }

  watch(serverId: string): () => void {
    let watch = this.watches.get(serverId)
    if (!watch) {
      const stopChanged = serverConnections.eventsFor(serverId).subscribe('integration.changed', (event) => {
        void ('integrationId' in event ? this.applyChange(serverId, event) : this.load(serverId))
      })
      const events = serverConnections.eventsFor(serverId)
      const stopConnection = events.subscribe('integration.connectionChanged', (event) => this.applyConnectionChange(serverId, event))
      const stopAuth = events.subscribe('host.integrationAuthFinished', (event) => this.applyAuthFinished(serverId, event))
      const stopStatus = serverConnections.onReadinessChange((hostId, status) => {
        if (hostId !== serverId) return
        if (status === 'ready') void this.load(serverId)
        else {
          startupServers.forget(serverId)
          const state = this.states.get(serverId)
          if (state) this.states.set(serverId, { ...state, isDisconnected: true, loading: false, revision: state.revision + 1 })
          this.connectionRevisions.set(serverId, (this.connectionRevisions.get(serverId) ?? 0) + 1)
          this.dropHostFlows(serverId)
        }
      })
      watch = { count: 0, stop: () => { startupServers.forget(serverId); stopChanged(); stopConnection(); stopAuth(); stopStatus() } }
      this.watches.set(serverId, watch)
      void this.load(serverId)
    }
    watch.count++
    return () => { if (--watch.count === 0) { watch.stop(); this.watches.delete(serverId) } }
  }

  attentionOf(serverId: string, integration: Integration): 'Needs approval' | 'Needs sign-in' | null {
    const state = this.states.get(serverId)
    if (state?.facts.get(integration.id)?.needsApproval) return 'Needs approval'
    if (state?.connectionsStatus !== 'loaded' || !new IntegrationSignIn(integration).needsConnection) return null
    return state.connections.get(integration.id)?.status === 'connected' ? null : 'Needs sign-in'
  }

  names(): string[] {
    return [...this.states.values()].flatMap((state) => state.integrations?.map((integration) => integration.name) ?? [])
  }

  async load(serverId: string): Promise<void> {
    void startupServers.load(serverId)
    const state = this.states.get(serverId) ?? this.emptyState(serverId)
    const revision = state.revision + 1
    this.states.set(serverId, { ...state, loading: true, revision })
    void this.loadConnections(serverId)
    try {
      const integrations = await serverConnections.apiFor(serverId).integrationList()
      const current = this.states.get(serverId)
      if (current?.revision !== revision) return
      this.states.set(serverId, { ...current, integrations, loading: false, error: '', isUnsupported: false, isDisconnected: false })
      for (const id of current.tools.keys()) {
        if (!integrations.some((integration) => integration.id === id)) { current.tools.delete(id); current.processes.forget(id) }
      }
      for (const integration of integrations) if (showsFactsOnRow(integration)) void current.processes.load(integration.id)
    } catch (cause) {
      const current = this.states.get(serverId)
      if (current?.revision !== revision) return
      const isUnsupported = isUnsupportedHostError(cause)
      const isDisconnected = serverConnections.readinessFor(serverId).readiness !== 'ready'
      this.states.set(serverId, { ...current, loading: false, isUnsupported, isDisconnected, error: isUnsupported ? '' : 'Could not load integrations.' })
    }
  }

  async loadTools(serverId: string, integrationId: string): Promise<void> {
    const state = this.states.get(serverId)
    if (!state) return
    state.toolErrors.delete(integrationId)
    void state.processes.load(integrationId)
    try {
      const tools = await serverConnections.apiFor(serverId).integrationTools({ id: integrationId })
      this.states.get(serverId)?.tools.set(integrationId, tools)
    } catch (cause) {
      this.states.get(serverId)?.toolErrors.set(integrationId, errorText(cause, 'Could not load the tools.'))
    }
  }

  private emptyState(serverId: string): IntegrationsState {
    const facts = new SvelteMap<string, IntegrationFacts>()
    const toolErrors = new SvelteMap<string, string>()
    const processes = new CommandProcesses({
      api: () => serverConnections.apiFor(serverId),
      facts,
      starting: new SvelteSet(),
      errors: new SvelteMap(),
      onFacts: (integrationId, answer) => { if (answer.reachable === 'running') toolErrors.delete(integrationId) },
      onStarted: (integrationId) => { void this.loadTools(serverId, integrationId) },
    })
    return {
      integrations: null, tools: new SvelteMap(), facts, toolErrors, loading: false, error: '', saving: false, writeError: '', isUnsupported: false, isDisconnected: false, revision: 0,
      connections: new SvelteMap(), connectionsStatus: 'loading', connectFlows: new SvelteMap(), processes,
    }
  }

  async create(serverId: string, request: IntegrationCreateRequest): Promise<Integration | null> {
    return this.write(serverId, 'Could not add the integration.', async () => {
      const integration = await serverConnections.apiFor(serverId).integrationCreate(request)
      this.upsert(serverId, integration)
      return integration
    })
  }

  async update(serverId: string, request: IntegrationUpdateRequest): Promise<Integration | null> {
    return this.write(serverId, 'Could not save the integration.', async () => {
      const integration = await serverConnections.apiFor(serverId).integrationUpdate(request)
      this.upsert(serverId, integration)
      return integration
    })
  }

  async setOAuthClient(serverId: string, integrationId: string, oauthClient: IntegrationOAuthClientInput | null): Promise<Integration | null> {
    return this.write(serverId, oauthClient ? 'Could not save the OAuth client.' : 'Could not remove the OAuth client.', async () => {
      await this.cancel(serverId, integrationId)
      const integration = await serverConnections.apiFor(serverId).integrationUpdate({ id: integrationId, oauthClient })
      this.upsert(serverId, integration)
      return integration
    })
  }

  async remove(serverId: string, integrationId: string): Promise<boolean> {
    const removed = await this.write(serverId, 'Could not remove the integration.', async () => {
      await serverConnections.apiFor(serverId).integrationRemove({ id: integrationId })
      this.drop(serverId, integrationId)
      return true
    })
    return removed === true
  }

  async probe(serverId: string, url: string): Promise<ProbeAttempt> {
    try {
      return { result: await serverConnections.apiFor(serverId).integrationProbe({ url }) }
    } catch (cause) {
      return { error: errorText(cause, 'Could not check this address.') }
    }
  }

  catalogPage(serverId: string, query: string, category: CatalogCategoryId | null, offset: number, limit: number): Promise<CatalogPage> {
    const request: IntegrationCatalogListRequest = { query: query || undefined, offset, limit }
    if (category) request.category = category
    return serverConnections.apiFor(serverId).integrationCatalogList(request)
  }

  setupHandoff(serverId: string, integrationId: string): SetupHandoff | null {
    const integration = this.states.get(serverId)?.integrations?.find((item) => item.id === integrationId)
    if (!integration) return null
    return new IntegrationSignIn(integration).setupHandoffFor(this.connection(serverId, integrationId), { name: integration.name, callbackUrl: INTEGRATION_OAUTH_LOOPBACK_URL })
  }

  integrationNeedingClient(serverId: string, integrationId: string): Integration | null {
    const integration = this.states.get(serverId)?.integrations?.find((item) => item.id === integrationId)
    return integration && new IntegrationSignIn(integration).needsOwnerClient ? integration : null
  }

  async loadConnections(serverId: string): Promise<void> {
    const state = this.states.get(serverId)
    if (!state) return
    const revision = (this.connectionRevisions.get(serverId) ?? 0) + 1
    this.connectionRevisions.set(serverId, revision)
    const changed = new Set<string>()
    this.connectionEventsDuringLoad.set(serverId, changed)
    if (state.connectionsStatus !== 'loaded') this.states.set(serverId, { ...state, connectionsStatus: 'loading' })
    try {
      const list = await serverConnections.apiFor(serverId).integrationConnectionList()
      const current = this.states.get(serverId)
      if (!current || this.connectionRevisions.get(serverId) !== revision) return
      for (const id of current.connections.keys()) {
        if (!changed.has(id) && !list.some((connection) => connection.integrationId === id)) current.connections.delete(id)
      }
      for (const connection of list) {
        if (!changed.has(connection.integrationId)) current.connections.set(connection.integrationId, connection)
      }
      this.states.set(serverId, { ...current, connectionsStatus: 'loaded' })
    } catch (cause) {
      const current = this.states.get(serverId)
      if (!current || this.connectionRevisions.get(serverId) !== revision) return
      this.states.set(serverId, { ...current, connectionsStatus: isUnsupportedHostError(cause) ? 'unsupported' : 'error' })
    } finally {
      if (this.connectionEventsDuringLoad.get(serverId) === changed) this.connectionEventsDuringLoad.delete(serverId)
    }
  }

  clearWriteError(serverId: string): void {
    const state = this.states.get(serverId)
    if (state?.writeError) this.states.set(serverId, { ...state, writeError: '' })
  }

  private async write<T>(serverId: string, fallback: string, run: () => Promise<T>): Promise<T | null> {
    const state = this.states.get(serverId)
    if (!state || state.saving) return null
    this.states.set(serverId, { ...state, saving: true, writeError: '' })
    try {
      const value = await run()
      const current = this.states.get(serverId)
      if (current) this.states.set(serverId, { ...current, saving: false })
      return value
    } catch (cause) {
      const current = this.states.get(serverId)
      if (current) this.states.set(serverId, { ...current, saving: false, writeError: errorText(cause, fallback) })
      return null
    }
  }

  private async applyChange(serverId: string, { integrationId, change }: Extract<IntegrationChangedEvent, { integrationId: string }>): Promise<void> {
    const state = this.states.get(serverId)
    if (!state) return
    if (change === 'tools' || change === 'facts') {
      if (state.tools.has(integrationId)) void this.loadTools(serverId, integrationId)
      else if (showsFactsOnRow(state.integrations?.find((item) => item.id === integrationId))) void state.processes.load(integrationId)
      return
    }
    if (state.integrations === null || state.loading) {
      void this.load(serverId)
      return
    }
    const key = `${serverId}\u0000${integrationId}`
    const sequence = (this.eventSequence.get(key) ?? 0) + 1
    this.eventSequence.set(key, sequence)
    if (change === 'removed') {
      this.drop(serverId, integrationId)
      return
    }
    try {
      const integration = await serverConnections.apiFor(serverId).integrationGet({ id: integrationId })
      if (this.eventSequence.get(key) !== sequence || this.states.get(serverId)?.loading) return
      if (integration) this.upsert(serverId, integration)
      else this.drop(serverId, integrationId)
      if (integration?.kind === 'stdio') void state.processes.load(integrationId)
    } catch {
      if (this.eventSequence.get(key) === sequence) void this.load(serverId)
    }
  }

  private applyConnectionChange(serverId: string, event: IntegrationConnectionChangedEvent): void {
    const state = this.states.get(serverId)
    if (!state) return
    const { integrationId, connection } = event
    const previous = state.connections.get(integrationId)
    if (previous?.status === 'connected' && connection?.status === 'needs-sign-in') {
      const name = state.integrations?.find((integration) => integration.id === integrationId)?.name ?? 'An MCP server'
      this.onSignInExpired?.(serverId, name)
    }
    this.connectionEventsDuringLoad.get(serverId)?.add(integrationId)
    if (connection) state.connections.set(integrationId, connection)
    else state.connections.delete(integrationId)
  }

  private upsert(serverId: string, integration: Integration): void {
    const state = this.states.get(serverId)
    if (!state?.integrations) return
    this.states.set(serverId, { ...state, integrations: upsertById(state.integrations, integration) })
  }

  private drop(serverId: string, integrationId: string): void {
    const state = this.states.get(serverId)
    if (!state) return
    state.tools.delete(integrationId)
    state.processes.forget(integrationId)
    state.toolErrors.delete(integrationId)
    state.connections.delete(integrationId)
    this.nextAttempt(serverId, integrationId)
    this.clearFlow(serverId, integrationId)
    if (state.integrations?.some((item) => item.id === integrationId)) {
      this.states.set(serverId, { ...state, integrations: state.integrations.filter((item) => item.id !== integrationId) })
    }
  }
}
