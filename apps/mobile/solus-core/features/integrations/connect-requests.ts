import type { Integration, IntegrationEnvValue } from '@solus/contracts/integration-types'
import { INTEGRATION_URL_ERROR, integrationUrlSchema } from '@solus/contracts/integration-types'
import { INTEGRATION_OAUTH_LOOPBACK_URL } from '@solus/contracts/integrations/oauth-callback'
import { IntegrationSignIn } from '@solus/contracts/integrations/integration-sign-in'
import { requestAuthOf } from '@solus/contracts/integrations/auth-choice'
import { type ServerSource, urlSourceAdd } from '@solus/contracts/integrations/server-source'
import { SetupHandoff } from '@solus/contracts/integrations/setup-handoff'
import { Listeners } from '../../lib/listeners'
import { settle } from '../../lib/settle'
import type { HostConnection } from '../hosts/host-connections'
import { errorMessage, probeRefusal, urlHost } from '../settings/integrations'
import type { IntegrationSignIns } from './integration-sign-ins'

export interface IntegrationConnectRequest {
  readonly kind: 'integration'
  readonly integrationId: string
  readonly name: string
  readonly addedUrl?: string
}

export interface CustomServerConnectRequest {
  readonly kind: 'custom-server'
  readonly name?: string
  readonly url?: string
}

export type ConnectRequest = IntegrationConnectRequest | CustomServerConnectRequest

export function connectRequestKey(request: ConnectRequest): string {
  return request.kind === 'integration' ? `integration:${request.integrationId}` : 'custom-server'
}

export type AddServerResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly message: string; readonly handoff: SetupHandoff | null }

export interface ConnectRequestsDeps {
  readonly signIns: IntegrationSignIns
  readyConnections(): HostConnection[]
  existing(hostId: string): HostConnection | null
  onConnectionsChange(listener: () => void): () => void
}

interface Watch {
  readonly connection: HostConnection
  readonly stop: () => void
}

const NONE: readonly ConnectRequest[] = []

function sessionKey(hostId: string, sessionId: string): string {
  return JSON.stringify([hostId, sessionId])
}

export class ConnectRequests {
  readonly changes = new Listeners()
  private readonly watches = new Map<string, Watch>()
  private readonly open = new Map<string, readonly ConnectRequest[]>()

  constructor(private readonly deps: ConnectRequestsDeps) {
    deps.onConnectionsChange(() => this.follow())
    this.follow()
  }

  requestsFor(hostId: string, sessionId: string): readonly ConnectRequest[] {
    return this.open.get(sessionKey(hostId, sessionId)) ?? NONE
  }

  dismiss(hostId: string, sessionId: string): void {
    if (this.open.delete(sessionKey(hostId, sessionId))) this.changes.notify()
  }

  decline(hostId: string, sessionId: string): void {
    for (const request of this.requestsFor(hostId, sessionId)) {
      if (request.kind === 'integration') this.deps.signIns.cancel(hostId, request.integrationId)
    }
    this.dismiss(hostId, sessionId)
  }

  async addServer(hostId: string, sessionId: string, name: string, source: Extract<ServerSource, { kind: 'url' }>, installed: Integration | undefined): Promise<AddServerResult> {
    const { url } = source
    if (!integrationUrlSchema.safeParse(url).success) return { ok: false, message: INTEGRATION_URL_ERROR, handoff: null }
    const connection = this.deps.existing(hostId)
    if (connection?.state.readiness !== 'ready') return { ok: false, message: 'Reconnect to this host.', handoff: null }
    const { api } = connection
    const { auth, values } = urlSourceAdd(source)
    if (!installed && (!auth || auth.kind === 'automatic')) {
      const probe = await settle(() => api.integrationProbe({ url }))
      if (!probe.ok) return { ok: false, message: errorMessage(probe.error), handoff: null }
      const refusal = probeRefusal(probe.value)
      if (refusal) {
        const need = IntegrationSignIn.setupNeedOfProbe(probe.value, url)
        const callbackUrl = need === 'oauth-client' ? INTEGRATION_OAUTH_LOOPBACK_URL : undefined
        return { ok: false, message: refusal, handoff: need && new SetupHandoff(need, { name, url, callbackUrl }) }
      }
    }
    const requestAuth = auth && requestAuthOf(auth)
    const added = installed
      ? { ok: true as const, value: installed }
      : await settle(() => api.integrationCreate({ name: name.trim() || urlHost(url), url, ...(requestAuth && { auth: requestAuth }) }))
    if (!added.ok) return { ok: false, message: errorMessage(added.error), handoff: null }
    await this.added(hostId, sessionId, added.value, installed ? [] : values)
    return { ok: true }
  }

  forgetHost(hostId: string): void {
    this.watches.get(hostId)?.stop()
    this.watches.delete(hostId)
    let changed = false
    for (const key of Array.from(this.open.keys())) {
      const [openHostId]: [string, string] = JSON.parse(key)
      if (openHostId === hostId) changed = this.open.delete(key) || changed
    }
    if (changed) this.changes.notify()
  }

  forgetScope(): void {
    if (this.open.size === 0) return
    this.open.clear()
    this.changes.notify()
  }

  private async added(hostId: string, sessionId: string, integration: Integration, values: IntegrationEnvValue[]): Promise<void> {
    if (values.length > 0) await this.deps.signIns.submitValues(hostId, integration.id, values)
    const key = sessionKey(hostId, sessionId)
    const requests = this.open.get(key)
    if (!requests?.some((request) => request.kind === 'custom-server')) return
    this.open.set(key, requests.map((request) => request.kind === 'custom-server'
      ? { kind: 'integration', integrationId: integration.id, name: integration.name, addedUrl: integration.url }
      : request))
    this.changes.notify()
  }

  private add(hostId: string, sessionId: string, request: ConnectRequest): void {
    const key = sessionKey(hostId, sessionId)
    const requests = this.open.get(key) ?? NONE
    const id = connectRequestKey(request)
    const index = requests.findIndex((open) => connectRequestKey(open) === id)
    this.open.set(key, index === -1 ? [...requests, request] : requests.with(index, request))
    this.changes.notify()
  }

  private follow(): void {
    for (const [hostId, watch] of this.watches) {
      if (this.deps.existing(hostId) === watch.connection) continue
      watch.stop()
      this.watches.delete(hostId)
    }
    for (const connection of this.deps.readyConnections()) {
      if (!this.watches.has(connection.hostId)) this.watch(connection)
    }
  }

  private watch(connection: HostConnection): void {
    const { hostId, events } = connection
    const stops = [
      events.subscribe('integration.connectNeeded', ({ sessionId, integrationId, integrationName }) =>
        this.add(hostId, sessionId, { kind: 'integration', integrationId, name: integrationName })),
      events.subscribe('integration.customServerNeeded', ({ sessionId, name, url }) =>
        this.add(hostId, sessionId, { kind: 'custom-server', name, url })),
      events.subscribe('host.integrationAuthFinished', (event) => this.deps.signIns.finished(hostId, event)),
    ]
    this.watches.set(hostId, { connection, stop: () => { for (const stop of stops) stop() } })
  }
}
