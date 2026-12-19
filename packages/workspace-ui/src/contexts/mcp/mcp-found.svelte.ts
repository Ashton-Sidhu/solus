import type { FoundFile, DiscoveredHost, DiscoveredHostResult, FoundPlace, FoundServer, FoundServerList, IntegrationFoundAddResult, IntegrationFoundChange, IntegrationToolSummary } from '@solus/contracts/integration-types'
import { removablePlaces } from '@solus/contracts/integrations/found-server-labels'
import { randomId } from '@solus/client-core/random-id'
import { serverConnections } from '@solus/client-core/server-connections'
import { SvelteMap } from 'svelte/reactivity'
import { isUnsupportedHostError } from './integration-sign-ins.svelte'

export type FoundTest = { kind: 'running' } | { kind: 'tools'; tools: IntegrationToolSummary[] } | { kind: 'failed'; message: string }

export interface FoundBatch {
  action: 'add' | 'test' | 'remove'
  servers: FoundServer[]
}

export class McpFound {
  servers = $state<FoundServer[]>([])
  files = $state<FoundFile[]>([])
  portScan = $state<FoundServerList['portScan']>()
  mayChange = $state(false)
  loading = $state(true)
  error = $state('')
  isUnsupported = $state(false)
  adding = $state<string | null>(null)
  changing = $state<string | null>(null)
  batch = $state<{ action: FoundBatch['action']; current: number; total: number; stopping: boolean } | null>(null)
  readonly batchErrors = new SvelteMap<string, string>()
  readonly tests = new SvelteMap<string, FoundTest>()

  constructor(
    private readonly pageServerId: string,
    readonly host: DiscoveredHost,
    private readonly projectPath: string | null,
    private readonly rediscover: () => Promise<void>,
    readonly isMemberProject = false,
  ) {}

  get hostId(): string | null {
    return this.host.hostId
  }

  get projectFolder(): string | null {
    return this.projectPath
  }

  get key(): string {
    return this.host.hostId ?? `project:${this.projectPath ?? ''}`
  }

  get notAdded(): FoundServer[] {
    return this.servers.filter((server) => server.state !== 'added')
  }

  forIntegration(integrationId: string): FoundServer | null {
    return this.servers.find((server) => server.state === 'added' && server.integrationId === integrationId) ?? null
  }

  get problems(): FoundFile[] {
    return this.files.filter((file) => file.problem)
  }

  apply(result: DiscoveredHostResult): void {
    this.loading = false
    this.isUnsupported = result.kind === 'unsupported'
    this.error = result.kind === 'failed' ? result.message : ''
    if (result.kind !== 'loaded') return
    this.servers = this.isMemberProject ? result.list.servers.filter((server) => server.projectOnly) : result.list.servers
    this.files = this.isMemberProject ? result.list.files.filter((file) => file.scope === 'project') : result.list.files
    this.portScan = result.list.portScan
    this.mayChange = result.list.mayChange === true
  }

  private get target(): { hostId?: string; projectPath?: string } {
    return this.host.hostId ? { hostId: this.host.hostId } : { projectPath: this.projectPath ?? undefined }
  }

  private currentEntry(server: FoundServer) {
    const latest = this.servers.find(entry => entry.foundId === server.foundId)
    return latest?.state === server.state && latest.fingerprint === server.fingerprint ? latest : null
  }

  async runBatch({ action, servers }: FoundBatch, useValues: ReadonlySet<string>, canContinue: () => boolean) {
    const completed = new Set<string>()
    let removed = 0
    const names = new Set<string>()
    let needsValues = false
    this.batch = { action, current: 0, total: servers.length, stopping: false }
    try {
      for (const server of servers) {
        if (this.batch.stopping || !canContinue() || this.error || this.isUnsupported) break
        this.batch.current++
        const { foundId } = server
        this.batchErrors.delete(foundId)
        const latest = this.currentEntry(server)
        if (!latest) {
          this.batchErrors.set(foundId, 'This entry changed. Review it again.')
          continue
        }
        if (action === 'remove') {
          const result = await this.removeFromFiles(server, latest, canContinue)
          removed += result.count
          if (result.complete) completed.add(foundId)
          continue
        }
        if (latest.state !== 'new') continue
        if (action === 'test') {
          if (!this.mayChange) break
          await this.test(server)
          continue
        }
        // A second config entry with the same name could update the first one.
        const nameKey = JSON.stringify([server.name, server.transport?.kind, server.projectOnly])
        if (names.has(nameKey) && server.foundIn.some(place => place.kind === 'file')) {
          this.batchErrors.set(foundId, 'Another server with this name was just added. Review the change separately.')
          continue
        }
        const result = await this.add(server, useValues.has(foundId))
        if (result.kind === 'saved') {
          names.add(nameKey)
          completed.add(foundId)
          needsValues ||= !!result.needsValues
        } else {
          this.batchErrors.set(foundId, result.kind === 'failed' ? result.message : 'This entry changed. Review it again.')
        }
      }
    } finally {
      this.batch = null
      if (action !== 'test') void this.rediscover()
    }
    return { completed, needsValues, removed }
  }

  private async removeFromFiles(server: FoundServer, latest: FoundServer, canContinue: () => boolean) {
    // Removing the last user entry first would change the project-only row's identity.
    const places = removablePlaces(server).sort((a, b) => Number(a.scope === 'user') - Number(b.scope === 'user'))
    const current = removablePlaces(latest)
    let count = 0
    for (const place of places) {
      if (this.batch?.stopping || !canContinue() || !this.mayChange) break
      if (!current.some(item => item.file === place.file && item.path === place.path && item.name === place.name && item.scope === place.scope)) {
        this.batchErrors.set(server.foundId, 'This entry changed. Review it again.')
        break
      }
      const error = await this.change(server, place, 'delete')
      if (error) {
        this.batchErrors.set(server.foundId, `${place.name} (${place.path}): ${error}`)
        break
      }
      count++
    }
    return { count, complete: count > 0 && count === places.length }
  }

  async add(server: FoundServer, useFileValues: boolean): Promise<IntegrationFoundAddResult | { kind: 'failed'; message: string }> {
    this.batchErrors.delete(server.foundId)
    this.adding = server.foundId
    try {
      const { hostId, projectPath } = this.target
      const result = await serverConnections.apiFor(this.pageServerId).integrationFoundAdd({
        foundId: server.foundId,
        fingerprint: server.fingerprint,
        hostId,
        projectPath: server.projectOnly ? projectPath : undefined,
        useFileValues: useFileValues || undefined,
      })
      if (!this.batch && (result.kind === 'found-changed' || hostId)) void this.rediscover()
      return result
    } catch (cause) {
      return { kind: 'failed', message: messageOf(cause) }
    } finally {
      this.adding = null
    }
  }

  async test(server: FoundServer): Promise<void> {
    this.tests.set(server.foundId, { kind: 'running' })
    try {
      const result = await serverConnections.apiFor(this.pageServerId).integrationFoundTest({ foundId: server.foundId, fingerprint: server.fingerprint, ...this.target })
      if (result.kind === 'found-changed') {
        this.tests.set(server.foundId, { kind: 'failed', message: 'It changed in its file. Read it again before you test it.' })
        void this.rediscover()
        return
      }
      this.tests.set(server.foundId, { kind: 'tools', tools: result.tools })
    } catch (cause) {
      this.tests.set(server.foundId, { kind: 'failed', message: messageOf(cause) })
    }
  }

  closeTest(foundId: string): void {
    this.tests.delete(foundId)
  }

  async change(server: FoundServer, place: FoundPlace, change: IntegrationFoundChange): Promise<string | null> {
    this.batchErrors.delete(server.foundId)
    this.changing = server.foundId
    try {
      const result = await serverConnections.apiFor(this.pageServerId).integrationFoundChange({
        foundId: server.foundId,
        fingerprint: server.fingerprint,
        ...this.target,
        place: { file: place.file, path: place.path, name: place.name },
        change,
      })
      if (!this.batch) void this.rediscover()
      return result.kind === 'found-changed' ? 'It changed in its file. Read it again, then try again.' : null
    } catch (cause) {
      return messageOf(cause)
    } finally {
      this.changing = null
    }
  }
}

export class McpDiscovery {
  hosts = $state<McpFound[]>([])
  refreshing = $state(false)
  readonly self: McpFound
  private discoveryId = ''
  private readonly stops: Array<() => void>

  private readonly members: McpFound[]

  constructor(private readonly serverId: string, private readonly projectPath: string | null, memberProjects: readonly { path: string; name: string }[] = []) {
    this.self = new McpFound(serverId, { hostId: null, label: '' }, projectPath, () => this.discover(true))
    this.members = memberProjects.map((member) => new McpFound(serverId, { hostId: null, label: member.name }, member.path, () => this.discover(true), true))
    this.hosts = [this.self, ...this.members]
    const events = serverConnections.eventsFor(serverId)
    this.stops = [
      events.subscribe('integration.discovered', (event) => {
        if (event.discoveryId === this.discoveryId) this.groupFor(event.host).apply(event.result)
      }),
      events.subscribe('integration.changed', () => {
        // The batch refreshes all hosts once after the last write.
        if (!this.hosts.some(group => group.batch?.action === 'add')) void this.discover()
      }),
      serverConnections.onReadinessChange((hostId, status) => {
        if (hostId === serverId && status === 'ready') void this.discover(true)
      }),
    ]
    void this.discover()
  }

  async discover(refresh = false): Promise<void> {
    const discoveryId = randomId()
    this.discoveryId = discoveryId
    this.refreshing = true
    const api = serverConnections.apiFor(this.serverId)
    try {
      void this.readMembers(api, refresh, discoveryId)
      const { hosts } = await api.integrationDiscover({ discoveryId, projectPath: this.projectPath ?? undefined, refresh: refresh || undefined })
      if (discoveryId !== this.discoveryId) return
      const others = hosts.map((host) => this.groupFor(host)).filter((group) => group !== this.self)
      this.hosts = [this.self, ...this.members, ...others]
    } catch (cause) {
      if (discoveryId !== this.discoveryId) return
      if (isUnsupportedHostError(cause)) await this.discoverSelfOnly(api, refresh, discoveryId)
      else this.self.apply({ kind: 'failed', message: messageOf(cause) })
    }
    if (discoveryId === this.discoveryId) this.refreshing = false
  }

  private async readMembers(api: ReturnType<typeof serverConnections.apiFor>, refresh: boolean, discoveryId: string): Promise<void> {
    await Promise.all(this.members.map(async (member) => {
      const result = await api.integrationFoundList({ projectPath: member.projectFolder ?? undefined, refresh: refresh || undefined }).then(
        (list): DiscoveredHostResult => ({ kind: 'loaded', list }),
        (cause: unknown): DiscoveredHostResult => (isUnsupportedHostError(cause) ? { kind: 'unsupported' } : { kind: 'failed', message: messageOf(cause) }),
      )
      if (discoveryId === this.discoveryId) member.apply(result)
    }))
  }

  private async discoverSelfOnly(api: ReturnType<typeof serverConnections.apiFor>, refresh: boolean, discoveryId: string): Promise<void> {
    this.hosts = [this.self]
    const result = await api.integrationFoundList({ projectPath: this.projectPath ?? undefined, refresh: refresh || undefined }).then(
      (list): DiscoveredHostResult => ({ kind: 'loaded', list }),
      (cause: unknown): DiscoveredHostResult => (isUnsupportedHostError(cause) ? { kind: 'unsupported' } : { kind: 'failed', message: messageOf(cause) }),
    )
    if (discoveryId === this.discoveryId) this.self.apply(result)
  }

  private groupFor(host: DiscoveredHost): McpFound {
    if (!host.hostId) return this.self
    const known = this.hosts.find((group) => group.hostId === host.hostId)
    if (known) return known
    const group = new McpFound(this.serverId, host, null, () => this.discover(true))
    this.hosts.push(group)
    return group
  }

  dispose(): void {
    this.discoveryId = ''
    for (const stop of this.stops) stop()
  }
}

function messageOf(cause: unknown): string {
  return cause instanceof Error && cause.message.trim() ? cause.message.trim() : 'The host did not answer.'
}
