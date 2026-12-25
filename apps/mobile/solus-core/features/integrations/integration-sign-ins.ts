import type { AgentProfileCloudRequests } from '@solus/client-core/agent-profile-requests'
import type {
  Integration,
  IntegrationAuthFinishedEvent,
  IntegrationConnectStartResult,
  IntegrationEnvValue,
  IntegrationOAuthClientInput,
} from '@solus/contracts/integration-types'
import { IntegrationSignIn } from '@solus/contracts/integrations/integration-sign-in'
import type { CredentialRef, VaultSaveKeyRequest } from '@solus/contracts/vault'
import { Listeners } from '../../lib/listeners'
import { settle } from '../../lib/settle'
import type { HostConnection } from '../hosts/host-connections'
import { errorMessage } from '../settings/integrations'

export type IntegrationFlow =
  | { readonly kind: 'starting' }
  | { readonly kind: 'waiting'; readonly hostFlowId: string | null; readonly url: string; readonly input: 'callback' | 'redirect-url'; readonly busy: boolean; readonly error: string | null }
  | { readonly kind: 'token'; readonly through: 'host' | 'cloud'; readonly busy: boolean; readonly error: string | null }
  | { readonly kind: 'values'; readonly names: readonly string[]; readonly busy: boolean; readonly error: string | null }
  | { readonly kind: 'failed'; readonly message: string }

export interface IntegrationSignInsDeps {
  existing(hostId: string): HostConnection | null
  accountRequests(): AgentProfileCloudRequests | null
  pullAccount(hostId: string): Promise<void>
  refreshConnections(hostId: string): Promise<void>
  refreshServers(hostId: string): void
}

type AccountFailure = Exclude<Awaited<ReturnType<AgentProfileCloudRequests['accountVault' | 'accountVaultConnect']>>, { kind: 'ok' }>

export const ACCOUNT_SIGN_IN_POLL_MS = 3_000
export const ACCOUNT_SIGN_IN_TIMEOUT_MS = 10 * 60_000
const EXPIRED = 'The sign-in expired. Connect again.'
const SIGNED_OUT: AccountFailure = { kind: 'signed-out' }

function accountFailureText(result: AccountFailure): string {
  switch (result.kind) {
    case 'refused':
      return result.message
    case 'signed-out':
      return 'Sign in to Solus again to connect through your account.'
    case 'offline':
      return 'You are offline. Try again when you reconnect.'
    case 'error':
      return result.message ?? `Solus could not reach your account (${result.code}).`
  }
}

function flowKey(hostId: string, integrationId: string): string {
  return JSON.stringify([hostId, integrationId])
}

function accountRef(integration: Integration): Extract<CredentialRef, { kind: 'mcp' }> {
  return { kind: 'mcp', slug: integration.slug, serverUrl: integration.url }
}

function hostOrigin(connection: HostConnection): string {
  return new URL(connection.transport.serverUrl.replace(/^ws/, 'http')).origin
}

export class IntegrationSignIns {
  readonly changes = new Listeners()
  private readonly flows = new Map<string, IntegrationFlow>()
  private readonly attempts = new Map<string, number>()
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()

  constructor(private readonly deps: IntegrationSignInsDeps) {}

  flowOf(hostId: string, integrationId: string): IntegrationFlow | null {
    return this.flows.get(flowKey(hostId, integrationId)) ?? null
  }

  async connect(hostId: string, integration: Integration): Promise<void> {
    const key = flowKey(hostId, integration.id)
    const running = this.flows.get(key)
    if (running && running.kind !== 'failed') return
    const attempt = this.nextAttempt(key)
    this.set(key, { kind: 'starting' })
    const account = this.accountFor(integration)
    if (account) return this.connectThroughAccount(hostId, integration, account, attempt)
    const connection = this.deps.existing(hostId)
    const result = await settle(async () => this.readyApi(hostId).integrationConnectStart({
      id: integration.id,
      callbackBaseUrl: hostOrigin(connection!),
    }))
    if (!this.isCurrent(key, attempt)) {
      if (result.ok && result.value.kind === 'waiting') this.cancelOnHost(hostId, result.value.flowId)
      return
    }
    if (!result.ok) return this.set(key, { kind: 'failed', message: errorMessage(result.error) })
    await this.started(hostId, integration.id, result.value, attempt)
  }

  async submit(hostId: string, integration: Integration, value: string): Promise<void> {
    const key = flowKey(hostId, integration.id)
    const flow = this.flows.get(key)
    const trimmed = value.trim()
    const hostFlowId = flow?.kind === 'waiting' ? flow.hostFlowId : null
    if (!trimmed || (flow?.kind !== 'token' && !(flow?.kind === 'waiting' && hostFlowId)) || flow.busy) return
    const attempt = this.nextAttempt(key)
    this.set(key, { ...flow, busy: true, error: null })
    if (flow.kind === 'token' && flow.through === 'cloud') return this.saveAccountKey(hostId, integration, flow, trimmed, attempt)
    const target = hostFlowId ? { flowId: hostFlowId } : { id: integration.id }
    const result = await settle(async () => this.readyApi(hostId).integrationConnectSubmit({ ...target, value: trimmed }))
    if (!this.isCurrent(key, attempt)) return
    if (!result.ok) return this.set(key, { ...flow, error: errorMessage(result.error) })
    if (flow.kind === 'token') await this.connected(hostId, key, attempt)
  }

  async submitValues(hostId: string, integrationId: string, values: IntegrationEnvValue[]): Promise<void> {
    const key = flowKey(hostId, integrationId)
    const held = this.flows.get(key)
    if (held?.kind === 'values' && held.busy) return
    const flow: IntegrationFlow = { kind: 'values', names: held?.kind === 'values' ? held.names : values.map((value) => value.name), busy: false, error: null }
    const attempt = this.nextAttempt(key)
    this.set(key, { ...flow, busy: true })
    const result = await settle(async () => this.readyApi(hostId).integrationConnectSubmit({ id: integrationId, values }))
    if (!this.isCurrent(key, attempt)) return
    if (!result.ok) return this.set(key, { ...flow, error: errorMessage(result.error) })
    await this.connected(hostId, key, attempt)
  }

  async saveOAuthClient(hostId: string, integrationId: string, oauthClient: IntegrationOAuthClientInput): Promise<string | null> {
    const result = await settle(async () => this.readyApi(hostId).integrationUpdate({ id: integrationId, oauthClient }))
    if (!result.ok) return errorMessage(result.error)
    this.deps.refreshServers(hostId)
    return null
  }

  cancel(hostId: string, integrationId: string): void {
    const key = flowKey(hostId, integrationId)
    const flow = this.flows.get(key)
    if (!flow) return
    this.nextAttempt(key)
    this.clear(key)
    if (flow.kind === 'waiting' && flow.hostFlowId) this.cancelOnHost(hostId, flow.hostFlowId)
  }

  finished(hostId: string, event: IntegrationAuthFinishedEvent): void {
    const key = flowKey(hostId, event.integrationId)
    const flow = this.flows.get(key)
    if (flow?.kind !== 'waiting' || flow.hostFlowId !== event.flowId) return
    const attempt = this.nextAttempt(key)
    if (event.outcome === 'cancelled') this.clear(key)
    else if (event.outcome === 'failed') this.set(key, { kind: 'failed', message: event.message?.trim() || 'The sign-in did not finish.' })
    else {
      this.set(key, { ...flow, busy: true, error: null })
      void this.connected(hostId, key, attempt)
    }
  }

  forgetHost(hostId: string): void {
    this.forget((flowHostId) => flowHostId === hostId)
  }

  forgetScope(): void {
    this.forget(() => true)
  }

  private forget(matches: (hostId: string) => boolean): void {
    for (const key of Array.from(this.flows.keys())) {
      const [hostId]: [string, string] = JSON.parse(key)
      if (!matches(hostId)) continue
      this.nextAttempt(key)
      this.clear(key)
    }
  }

  private accountFor(integration: Integration): AgentProfileCloudRequests | null {
    return new IntegrationSignIn(integration).signsInOnHost ? null : this.deps.accountRequests()
  }

  private readyApi(hostId: string): HostConnection['api'] {
    const connection = this.deps.existing(hostId)
    if (connection?.state.readiness !== 'ready') throw new Error('Reconnect to this host.')
    return connection.api
  }

  private async started(hostId: string, integrationId: string, result: IntegrationConnectStartResult, attempt: number): Promise<void> {
    const key = flowKey(hostId, integrationId)
    switch (result.kind) {
      case 'connected':
        return this.connected(hostId, key, attempt)
      case 'token':
        return this.set(key, { kind: 'token', through: 'host', busy: false, error: null })
      case 'env':
        return this.set(key, { kind: 'values', names: result.names, busy: false, error: null })
      case 'cli':
        return this.clear(key)
      case 'waiting':
        this.set(key, { kind: 'waiting', hostFlowId: result.flowId, url: result.url, input: result.input, busy: false, error: null })
        this.after(key, Math.max(Date.parse(result.expiresAt) - Date.now(), 0), () => {
          this.nextAttempt(key)
          this.set(key, { kind: 'failed', message: EXPIRED })
        })
    }
  }

  private async connectThroughAccount(hostId: string, integration: Integration, account: AgentProfileCloudRequests, attempt: number): Promise<void> {
    const key = flowKey(hostId, integration.id)
    const result = await account.accountVaultConnect({ ref: accountRef(integration), auth: integration.auth })
    if (!this.isCurrent(key, attempt)) return
    if (result.kind !== 'ok') return this.set(key, { kind: 'failed', message: accountFailureText(result) })
    const { start } = result
    if (start.kind === 'none') return this.connectedThroughAccount(hostId, key, attempt)
    if (start.kind === 'key') return this.set(key, { kind: 'token', through: 'cloud', busy: false, error: null })
    this.set(key, { kind: 'waiting', hostFlowId: null, url: start.url, input: 'callback', busy: false, error: null })
    this.pollAccount(hostId, integration, attempt, Date.now() + ACCOUNT_SIGN_IN_TIMEOUT_MS)
  }

  private pollAccount(hostId: string, integration: Integration, attempt: number, deadline: number): void {
    const key = flowKey(hostId, integration.id)
    this.after(key, ACCOUNT_SIGN_IN_POLL_MS, async () => {
      const result = await this.deps.accountRequests()?.accountVault()
      if (!this.isCurrent(key, attempt)) return
      if (result?.kind === 'ok' && holdsConnection(result.connections, integration)) return this.connectedThroughAccount(hostId, key, attempt)
      if (Date.now() >= deadline) return this.set(key, { kind: 'failed', message: EXPIRED })
      this.pollAccount(hostId, integration, attempt, deadline)
    })
  }

  private async saveAccountKey(hostId: string, integration: Integration, flow: Extract<IntegrationFlow, { kind: 'token' }>, value: string, attempt: number): Promise<void> {
    const key = flowKey(hostId, integration.id)
    const request: VaultSaveKeyRequest = { ref: accountRef(integration), key: value }
    if (integration.auth.kind === 'bearer') request.scheme = integration.auth.scheme
    const result = await this.deps.accountRequests()?.accountVaultSaveKey(request) ?? SIGNED_OUT
    if (!this.isCurrent(key, attempt)) return
    if (result.kind !== 'ok') return this.set(key, { ...flow, error: accountFailureText(result) })
    if (!holdsConnection(result.connections, integration)) return this.set(key, { ...flow, error: 'The server did not accept that key.' })
    await this.connectedThroughAccount(hostId, key, attempt)
  }

  private async connectedThroughAccount(hostId: string, key: string, attempt: number): Promise<void> {
    await this.deps.pullAccount(hostId)
    await this.connected(hostId, key, attempt)
  }

  private async connected(hostId: string, key: string, attempt: number): Promise<void> {
    await this.deps.refreshConnections(hostId)
    if (this.isCurrent(key, attempt)) this.clear(key)
  }

  private cancelOnHost(hostId: string, flowId: string): void {
    void settle(async () => this.readyApi(hostId).integrationConnectCancel({ flowId }))
  }

  private nextAttempt(key: string): number {
    const attempt = (this.attempts.get(key) ?? 0) + 1
    this.attempts.set(key, attempt)
    return attempt
  }

  private isCurrent(key: string, attempt: number): boolean {
    return this.attempts.get(key) === attempt
  }

  private after(key: string, ms: number, run: () => void): void {
    clearTimeout(this.timers.get(key))
    this.timers.set(key, setTimeout(run, ms))
  }

  private set(key: string, flow: IntegrationFlow): void {
    if (flow.kind !== 'waiting') this.stopTimer(key)
    this.flows.set(key, flow)
    this.changes.notify()
  }

  private clear(key: string): void {
    this.stopTimer(key)
    if (this.flows.delete(key)) this.changes.notify()
  }

  private stopTimer(key: string): void {
    clearTimeout(this.timers.get(key))
    this.timers.delete(key)
  }
}

function holdsConnection(connections: readonly { ref: CredentialRef; status: string }[], integration: Integration): boolean {
  return connections.some(({ ref, status }) => ref.kind === 'mcp' && ref.slug === integration.slug && status === 'connected')
}
