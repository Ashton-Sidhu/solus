import type { CommandProcesses } from '@solus/client-core/command-processes'
import { type Integration, type IntegrationAuthFinishedEvent, type IntegrationConnection, type IntegrationConnectStartResult, type IntegrationEnvValue, type IntegrationFacts, type IntegrationToolSummary } from '@solus/contracts/integration-types'
import { IntegrationSignIn } from '@solus/contracts/integrations/integration-sign-in'
import { SvelteMap } from 'svelte/reactivity'
import { serverConnections } from '@solus/client-core/server-connections'
import { localApi } from '@solus/client-core/local-api'
import type { AgentProfileCloudRequests } from '@solus/client-core/agent-profile-requests'
import { refKeyOf, type VaultSaveKeyRequest } from '@solus/contracts/vault'

export type IntegrationConnectFlow =
  | { kind: 'starting' }
  | { kind: 'waiting'; flowId: string; url: string; input: 'callback' | 'redirect-url'; expiresAt: string; error?: string; through?: 'cloud' }
  | { kind: 'token'; error?: string; through?: 'cloud' }
  | { kind: 'values'; names: string[]; error?: string }
  | { kind: 'submitting'; flowId?: string; through?: 'cloud' }
  | { kind: 'disconnecting' }
  | { kind: 'failed'; message: string }

export interface CloudSignInPort {
  requests(): AgentProfileCloudRequests | null
  accountUserId(): string | null
  pullHosts(serverId: string): Promise<void>
  setTimer(callback: () => void, ms: number): () => void
}

export const CLOUD_SIGN_IN_POLL_MS = 3_000
export const CLOUD_SIGN_IN_TIMEOUT_MS = 10 * 60_000

export type ConnectionsStatus = 'loading' | 'loaded' | 'unsupported' | 'error'
export interface IntegrationsState {
  integrations: Integration[] | null
  tools: SvelteMap<string, IntegrationToolSummary[]>
  facts: SvelteMap<string, IntegrationFacts>
  toolErrors: SvelteMap<string, string>
  loading: boolean
  error: string
  saving: boolean
  writeError: string
  isUnsupported: boolean
  isDisconnected: boolean
  revision: number
  connections: SvelteMap<string, IntegrationConnection>
  connectionsStatus: ConnectionsStatus
  connectFlows: SvelteMap<string, IntegrationConnectFlow>
  processes: CommandProcesses
}

export function isUnsupportedHostError(cause: unknown): boolean {
  const message = cause instanceof Error ? cause.message : String(cause)
  return /no handler for|unknown method|unknown rpc|not registered|not a function/i.test(message)
}

export function errorText(cause: unknown, fallback: string): string {
  const message = cause instanceof Error ? cause.message.trim() : ''
  return message || fallback
}

function integrationKey(serverId: string, integrationId: string): string {
  return `${serverId}\u0000${integrationId}`
}

function hostFlowId(flow: IntegrationConnectFlow | undefined): string | undefined {
  if (flow?.kind !== 'waiting' && flow?.kind !== 'submitting') return undefined
  return flow.through === 'cloud' ? undefined : flow.flowId
}

function isCloudFlow(flow: IntegrationConnectFlow | undefined): boolean {
  return (flow?.kind === 'waiting' || flow?.kind === 'token' || flow?.kind === 'submitting') && flow.through === 'cloud'
}

function cloudFailureText(result: { kind: 'signed-out' } | { kind: 'offline' } | { kind: 'error'; code: string; message: string | null } | { kind: 'refused'; message: string }): string {
  switch (result.kind) {
    case 'refused': return result.message
    case 'signed-out': return 'Sign in to Solus again to connect through your account.'
    case 'offline': return 'You are offline. Try again when you reconnect.'
    case 'error': return result.message ?? `Solus could not reach your account (${result.code}).`
  }
}

const MAX_TIMER_MS = 2_147_483_647

export abstract class IntegrationSignIns {
  states = new SvelteMap<string, IntegrationsState>()
  private flowAttempts = new Map<string, number>()
  private expiryTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private cloudPolls = new Map<string, () => void>()
  private cloud: CloudSignInPort | null = null
  private startCliSetup: ((serverId: string, integrationId: string) => void) | null = null

  useCliSetup(start: ((serverId: string, integrationId: string) => void) | null): void {
    this.startCliSetup = start
  }

  useCloudSignIn(port: CloudSignInPort | null): void {
    this.cloud = port
  }


  private cloudFor(integration: Integration | undefined): CloudSignInPort | null {
    const cloud = this.cloud
    if (!cloud || !integration || cloud.accountUserId() === null) return null
    if (integration.auth.kind === 'cli') return null
    return new IntegrationSignIn(integration).signsInOnHost ? null : cloud
  }

  abstract loadConnections(serverId: string): Promise<void>

  connection(serverId: string, integrationId: string): IntegrationConnection | null {
    return this.states.get(serverId)?.connections.get(integrationId) ?? null
  }

  connectFlow(serverId: string, integrationId: string): IntegrationConnectFlow | null {
    return this.states.get(serverId)?.connectFlows.get(integrationId) ?? null
  }

  async connect(serverId: string, integrationId: string): Promise<void> {
    const state = this.states.get(serverId)
    const running = state?.connectFlows.get(integrationId)
    if (!state || (running && running.kind !== 'failed')) return
    const integration = state.integrations?.find((item) => item.id === integrationId)
    if (integration?.auth.kind === 'cli') return this.startCliSetup?.(serverId, integrationId)
    const cloud = this.cloudFor(integration)
    if (integration && cloud) return this.connectThroughCloud(serverId, integration, cloud)
    const attempt = this.nextAttempt(serverId, integrationId)
    this.setFlow(serverId, integrationId, { kind: 'starting' })
    try {
      const result = await serverConnections.apiFor(serverId).integrationConnectStart({
        id: integrationId,
        callbackBaseUrl: serverConnections.httpOriginFor(serverId),
      })
      if (!this.isCurrent(serverId, integrationId, attempt)) {
        if (result.kind === 'waiting') void this.cancelOnHost(serverId, result.flowId)
        return
      }
      this.applyConnectStart(serverId, integrationId, result)
    } catch (cause) {
      if (!this.isCurrent(serverId, integrationId, attempt)) return
      this.setFlow(serverId, integrationId, { kind: 'failed', message: errorText(cause, 'Could not start the sign-in.') })
    }
  }

  private applyConnectStart(serverId: string, integrationId: string, result: IntegrationConnectStartResult): void {
    if (result.kind === 'connected') {
      this.states.get(serverId)?.connections.set(integrationId, result.connection)
      this.clearFlow(serverId, integrationId)
    } else if (result.kind === 'token') {
      this.setFlow(serverId, integrationId, { kind: 'token' })
    } else if (result.kind === 'env') {
      this.setFlow(serverId, integrationId, { kind: 'values', names: result.names })
    } else if (result.kind === 'cli') {
      this.clearFlow(serverId, integrationId)
      this.startCliSetup?.(serverId, result.integrationId)
    } else {
      this.setFlow(serverId, integrationId, { kind: 'waiting', flowId: result.flowId, url: result.url, input: result.input, expiresAt: result.expiresAt })
      this.scheduleExpiry(serverId, integrationId, result.flowId, result.expiresAt)
      void this.openInBrowser(result.url)
    }
  }

  async submit(serverId: string, integrationId: string, value: string): Promise<boolean> {
    const flow = this.states.get(serverId)?.connectFlows.get(integrationId)
    const trimmed = value.trim()
    if (!flow || !trimmed) return false
    if (flow.kind !== 'token' && !(flow.kind === 'waiting' && flow.input === 'redirect-url')) return false
    if (flow.kind === 'token' && flow.through === 'cloud') return this.submitKeyThroughCloud(serverId, integrationId, trimmed)
    const attempt = this.nextAttempt(serverId, integrationId)
    const flowId = flow.kind === 'waiting' ? flow.flowId : undefined
    this.setFlow(serverId, integrationId, { kind: 'submitting', flowId })
    try {
      await serverConnections.apiFor(serverId).integrationConnectSubmit(flowId ? { flowId, value: trimmed } : { id: integrationId, value: trimmed })
      if (!flowId) await this.settleConnected(serverId, integrationId, attempt)
      return true
    } catch (cause) {
      if (this.isCurrent(serverId, integrationId, attempt)) {
        this.setFlow(serverId, integrationId, { ...flow, error: errorText(cause, 'The sign-in did not accept that.') })
      }
      return false
    }
  }

  async submitValues(serverId: string, integrationId: string, values: IntegrationEnvValue[]): Promise<boolean> {
    const flow = this.states.get(serverId)?.connectFlows.get(integrationId)
    const names = flow?.kind === 'values' ? flow.names : values.map((value) => value.name)
    const attempt = this.nextAttempt(serverId, integrationId)
    this.setFlow(serverId, integrationId, { kind: 'submitting' })
    try {
      await serverConnections.apiFor(serverId).integrationConnectSubmit({ id: integrationId, values })
      await this.settleConnected(serverId, integrationId, attempt)
      return true
    } catch (cause) {
      if (this.isCurrent(serverId, integrationId, attempt)) {
        this.setFlow(serverId, integrationId, { kind: 'values', names, error: errorText(cause, 'The host did not save the values.') })
      }
      return false
    }
  }

  async cancel(serverId: string, integrationId: string): Promise<void> {
    const flowId = hostFlowId(this.states.get(serverId)?.connectFlows.get(integrationId))
    this.nextAttempt(serverId, integrationId)
    this.clearFlow(serverId, integrationId)
    if (flowId) await this.cancelOnHost(serverId, flowId)
  }

  async disconnect(serverId: string, integrationId: string): Promise<boolean> {
    const state = this.states.get(serverId)
    if (!state) return false
    const integration = state.integrations?.find((item) => item.id === integrationId)
    const cloud = state.connections.get(integrationId)?.source === 'cloud' ? this.cloudFor(integration) ?? this.cloud : null
    const attempt = this.nextAttempt(serverId, integrationId)
    this.setFlow(serverId, integrationId, { kind: 'disconnecting' })
    try {
      if (cloud && integration) {
        const requests = cloud.requests()
        const result = requests ? await requests.accountVaultDisconnect(refKeyOf({ kind: 'mcp', slug: integration.slug, serverUrl: integration.url })) : { kind: 'signed-out' as const }
        if (result.kind !== 'ok') throw new Error(cloudFailureText(result))
        await cloud.pullHosts(serverId)
      } else {
        await serverConnections.apiFor(serverId).integrationDisconnect({ id: integrationId })
      }
      if (!this.isCurrent(serverId, integrationId, attempt)) return true
      this.states.get(serverId)?.connections.delete(integrationId)
      this.clearFlow(serverId, integrationId)
      return true
    } catch (cause) {
      if (this.isCurrent(serverId, integrationId, attempt)) {
        this.setFlow(serverId, integrationId, { kind: 'failed', message: errorText(cause, 'Could not disconnect.') })
      }
      return false
    }
  }

  private async connectThroughCloud(serverId: string, integration: Integration, cloud: CloudSignInPort): Promise<void> {
    const integrationId = integration.id
    const attempt = this.nextAttempt(serverId, integrationId)
    this.setFlow(serverId, integrationId, { kind: 'starting' })
    const requests = cloud.requests()
    const result = requests ? await requests.accountVaultConnect({ ref: { kind: 'mcp', slug: integration.slug, serverUrl: integration.url }, auth: integration.auth }) : { kind: 'signed-out' as const }
    if (!this.isCurrent(serverId, integrationId, attempt)) return
    if (result.kind !== 'ok') {
      this.setFlow(serverId, integrationId, { kind: 'failed', message: cloudFailureText(result) })
      return
    }
    const start = result.start
    if (start.kind === 'none') {
      this.clearFlow(serverId, integrationId)
    } else if (start.kind === 'key') {
      this.setFlow(serverId, integrationId, { kind: 'token', through: 'cloud' })
    } else {
      const expiresAt = new Date(Date.now() + CLOUD_SIGN_IN_TIMEOUT_MS).toISOString()
      this.setFlow(serverId, integrationId, { kind: 'waiting', flowId: `cloud:${integration.url}`, url: start.url, input: 'callback', expiresAt, through: 'cloud' })
      this.pollCloudSignIn(serverId, integration, cloud, attempt)
      void this.openInBrowser(start.url)
    }
  }

  private pollCloudSignIn(serverId: string, integration: Integration, cloud: CloudSignInPort, attempt: number): void {
    const integrationId = integration.id
    const key = integrationKey(serverId, integrationId)
    const deadline = Date.now() + CLOUD_SIGN_IN_TIMEOUT_MS
    const read = async () => {
      this.cloudPolls.delete(key)
      if (!this.isCurrent(serverId, integrationId, attempt)) return
      const requests = cloud.requests()
      const result = requests ? await requests.accountVault() : null
      if (!this.isCurrent(serverId, integrationId, attempt)) return
      const connected = result?.kind === 'ok' && result.connections.some((connection) => connection.ref.kind === 'mcp' && connection.ref.slug === integration.slug && connection.status === 'connected')
      if (connected) {
        await this.settleCloudConnected(serverId, integrationId, cloud, attempt)
        return
      }
      if (Date.now() >= deadline) {
        this.setFlow(serverId, integrationId, { kind: 'failed', message: 'The sign-in expired. Connect again.' })
        return
      }
      this.cloudPolls.set(key, cloud.setTimer(() => void read(), CLOUD_SIGN_IN_POLL_MS))
    }
    this.cloudPolls.set(key, cloud.setTimer(() => void read(), CLOUD_SIGN_IN_POLL_MS))
  }

  private async submitKeyThroughCloud(serverId: string, integrationId: string, key: string): Promise<boolean> {
    const integration = this.states.get(serverId)?.integrations?.find((item) => item.id === integrationId)
    const cloud = this.cloudFor(integration)
    if (!integration || !cloud) return false
    const attempt = this.nextAttempt(serverId, integrationId)
    this.setFlow(serverId, integrationId, { kind: 'submitting', through: 'cloud' })
    const requests = cloud.requests()
    const request: VaultSaveKeyRequest = { ref: { kind: 'mcp', slug: integration.slug, serverUrl: integration.url }, key }
    if (integration.auth.kind === 'bearer') request.scheme = integration.auth.scheme
    const result = requests ? await requests.accountVaultSaveKey(request) : { kind: 'signed-out' as const }
    if (!this.isCurrent(serverId, integrationId, attempt)) return true
    const connected = result.kind === 'ok' && result.connections.some((connection) => connection.ref.kind === 'mcp' && connection.ref.slug === integration.slug && connection.status === 'connected')
    if (connected) {
      await this.settleCloudConnected(serverId, integrationId, cloud, attempt)
      return true
    }
    this.setFlow(serverId, integrationId, { kind: 'token', through: 'cloud', error: result.kind === 'ok' ? 'The server did not accept that key.' : cloudFailureText(result) })
    return false
  }

  private async settleCloudConnected(serverId: string, integrationId: string, cloud: CloudSignInPort, attempt: number): Promise<void> {
    await cloud.pullHosts(serverId)
    await this.loadConnections(serverId)
    if (this.isCurrent(serverId, integrationId, attempt)) this.clearFlow(serverId, integrationId)
  }

  async openInBrowser(url: string): Promise<void> {
    const opened = await localApi.openExternal?.(url).catch(() => false)
    if (!opened) globalThis.window?.open(url, '_blank', 'noopener,noreferrer')
  }

  protected applyAuthFinished(serverId: string, event: IntegrationAuthFinishedEvent): void {
    const flowId = hostFlowId(this.states.get(serverId)?.connectFlows.get(event.integrationId))
    if (!flowId || flowId !== event.flowId) return
    const attempt = this.nextAttempt(serverId, event.integrationId)
    if (event.outcome === 'failed') {
      this.setFlow(serverId, event.integrationId, { kind: 'failed', message: event.message?.trim() || 'The sign-in did not finish.' })
    } else if (event.outcome === 'cancelled') {
      this.clearFlow(serverId, event.integrationId)
    } else {
      this.setFlow(serverId, event.integrationId, { kind: 'submitting' })
      void this.settleConnected(serverId, event.integrationId, attempt)
    }
  }

  private async settleConnected(serverId: string, integrationId: string, attempt: number): Promise<void> {
    if (this.connection(serverId, integrationId)?.status !== 'connected') await this.loadConnections(serverId)
    if (this.isCurrent(serverId, integrationId, attempt)) this.clearFlow(serverId, integrationId)
  }

  protected dropHostFlows(serverId: string): void {
    const state = this.states.get(serverId)
    if (!state) return
    for (const [integrationId, flow] of state.connectFlows) {
      if (flow.kind === 'token' || flow.kind === 'values' || flow.kind === 'failed' || isCloudFlow(flow)) continue
      this.nextAttempt(serverId, integrationId)
      this.clearFlow(serverId, integrationId)
    }
  }

  private scheduleExpiry(serverId: string, integrationId: string, flowId: string, expiresAt: string): void {
    const delay = Date.parse(expiresAt) - Date.now()
    if (!Number.isFinite(delay)) return
    const key = integrationKey(serverId, integrationId)
    this.expiryTimers.set(key, setTimeout(() => {
      this.expiryTimers.delete(key)
      if (hostFlowId(this.states.get(serverId)?.connectFlows.get(integrationId)) !== flowId) return
      this.nextAttempt(serverId, integrationId)
      this.setFlow(serverId, integrationId, { kind: 'failed', message: 'The sign-in expired. Connect again.' })
    }, Math.min(Math.max(delay, 0), MAX_TIMER_MS)))
  }

  private async cancelOnHost(serverId: string, flowId: string): Promise<void> {
    await serverConnections.apiFor(serverId).integrationConnectCancel({ flowId }).catch(() => {})
  }

  protected nextAttempt(serverId: string, integrationId: string): number {
    const key = integrationKey(serverId, integrationId)
    const attempt = (this.flowAttempts.get(key) ?? 0) + 1
    this.flowAttempts.set(key, attempt)
    return attempt
  }

  private isCurrent(serverId: string, integrationId: string, attempt: number): boolean {
    return this.flowAttempts.get(integrationKey(serverId, integrationId)) === attempt
  }

  private setFlow(serverId: string, integrationId: string, flow: IntegrationConnectFlow): void {
    if (flow.kind !== 'waiting' && flow.kind !== 'submitting') this.clearExpiry(serverId, integrationId)
    this.states.get(serverId)?.connectFlows.set(integrationId, flow)
  }

  protected clearFlow(serverId: string, integrationId: string): void {
    this.clearExpiry(serverId, integrationId)
    this.states.get(serverId)?.connectFlows.delete(integrationId)
  }

  private clearExpiry(serverId: string, integrationId: string): void {
    const key = integrationKey(serverId, integrationId)
    const timer = this.expiryTimers.get(key)
    if (timer) clearTimeout(timer)
    this.expiryTimers.delete(key)
    this.cloudPolls.get(key)?.()
    this.cloudPolls.delete(key)
  }

}
