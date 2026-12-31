import { type Integration, type IntegrationConnection, type IntegrationEnvValue } from '@solus/contracts/integration-types'
import { IntegrationSignIn } from '@solus/contracts/integrations/integration-sign-in'
import type { UploadMaterial, VaultConnection } from '@solus/contracts/vault'
import { ANY_ORGANIZATION } from '../admission/principal'
import { createLogger } from '../logger'
import type { ProfileIntegrationOwner } from '../execution/seats/agent-profile'
import { credentialLocationOf, mcpCredentialRef, type AccountCredentialRead, type ConnectionCredentials } from '../connection-credentials/connection-credentials'
import type { AtlassianCliCalls } from './atlassian-cli/atlassian-cli-server'
import type { AtlassianCliSetups } from './atlassian-cli/atlassian-cli-setup'
import type { IntegrationClients, IntegrationConnectionStore } from './connection-store'
import type { IntegrationStore } from './integration-store'
import type { IntegrationConnectionEvents, IntegrationOAuth } from './oauth'
import { readServerIdentity } from './server-identity'

const log = createLogger('integrations', 'connections.ts')

export interface IntegrationCredentials {
  authorizationFor(integrationId: string, personKey: string): Promise<string | null>
  markNeedsSignIn(integrationId: string, personKey: string, message: string): void
  forgetCached?(integrationId: string, personKey: string): void
  statusFor?(integrationId: string, personKey: string): IntegrationConnection | null
  environmentFor?(integrationId: string, personKey: string): IntegrationEnvValue[] | null
  headersFor?(integrationId: string, personKey: string): Record<string, string> | null
  cliCallsFor?(integrationId: string, personKey: string): AtlassianCliCalls | null
}

export interface FirstPartyCredential {
  token: string
  label: string | null
}

export interface IntegrationConnectionsDeps {
  store: IntegrationConnectionStore
  firstPartyCredential?: (id: 'github', personKey: string) => Promise<FirstPartyCredential | null>
  integrations: Pick<IntegrationStore, 'get' | 'list'> & Partial<Pick<IntegrationStore, 'hostCredentialReferences'>>
  credentials: Pick<ConnectionCredentials, 'read' | 'save' | 'remove' | 'upload' | 'forget' | 'markRefused' | 'saveEnvironment' | 'readEnvironment' | 'removeEnvironment'>
  clients: Pick<IntegrationClients, 'removeClient'>
  oauth: IntegrationOAuth
  events: IntegrationConnectionEvents
  cliSetups?: Pick<AtlassianCliSetups, 'callsFor' | 'signOut'>
  fetch?: typeof fetch
}

export interface ReconcileOutcome {
  uploaded: string[]
  adopted: string[]
  kept: string[]
}

const WITHOUT_AUTHORIZATION = new Set<Integration['auth']['kind']>(['none', 'env', 'headers', 'cli'])

function staysOnHost(integration: Integration): boolean {
  return integration.auth.kind === 'none' || integration.kind === 'stdio' || integration.auth.kind === 'headers' || integration.auth.kind === 'cli'
}

function headersOf(values: IntegrationEnvValue[]): Record<string, string> {
  return Object.fromEntries(values.map(({ name, value }) => [name, value]))
}

function checkValueNames(wanted: string[], values: IntegrationEnvValue[]): void {
  const given = values.map((value) => value.name)
  const missing = wanted.filter((name) => !given.includes(name))
  if (missing.length) throw new Error(`Give a value for ${missing.join(', ')}.`)
  if (new Set(given).size !== given.length || given.some((name) => !wanted.includes(name))) throw new Error(`Give one value for each of ${wanted.join(', ')}, and no other.`)
}

function keyAuthorization(integration: Integration, key: string): string {
  return integration.auth.kind === 'bearer' && integration.auth.scheme === 'basic' ? `Basic ${key}` : `Bearer ${key}`
}

export class IntegrationConnections implements IntegrationCredentials {
  private readonly accountUpdates = new Map<string, string>()

  constructor(private readonly deps: IntegrationConnectionsDeps) {}

  async authorizationFor(integrationId: string, personKey: string): Promise<string | null> {
    const integration = this.deps.integrations.get(integrationId, ANY_ORGANIZATION)
    if (!integration || WITHOUT_AUTHORIZATION.has(integration.auth.kind)) return null
    const connection = this.deps.store.get(integrationId, personKey)
    if (new IntegrationSignIn(integration).usesSolusGithub) {
      if (connection?.status !== 'connected') return null
      const credential = await this.deps.firstPartyCredential?.('github', personKey)
      return credential ? `Bearer ${credential.token}` : null
    }
    if (credentialLocationOf(personKey).kind !== 'account' && connection?.status === 'needs-sign-in') return null
    const credential = await this.deps.credentials.read(personKey, mcpCredentialRef(integration))
    if (!credential) return null
    if (credential.location === 'account') return this.accountAuthorization(integration.id, personKey, credential.read)
    if (connection?.status === 'needs-sign-in') return null
    if (integration.auth.kind === 'bearer') return keyAuthorization(integration, credential.token.accessToken)
    try {
      if (!(await this.deps.oauth.acceptsToken(integration, credential.token))) {
        this.markNeedsSignIn(integrationId, personKey, 'The sign-in server changed. Sign in again.')
        return null
      }
      const token = await this.deps.oauth.refreshIfDue(integrationId, personKey, credential.token)
      return token ? `Bearer ${token.accessToken}` : null
    } catch (error) {
      log.warn('integration_authorization_failed', { integrationId, error: error instanceof Error ? error.message : String(error) })
      return null
    }
  }

  private accountAuthorization(integrationId: string, personKey: string, read: AccountCredentialRead): string | null {
    if (read.kind !== 'ok' && read.kind !== 'cached' && !this.deps.store.get(integrationId, personKey)) return null
    switch (read.kind) {
      case 'ok':
        this.recover(integrationId, personKey)
        return read.delivery.authorization
      case 'cached':
        return read.delivery.authorization
      case 'not-connected':
      case 'reconnect-required':
        this.record(integrationId, personKey, 'needs-sign-in', 'Sign in to this server again.')
        return null
      case 'no-executor':
        this.record(integrationId, personKey, 'needs-solus-sign-in', 'Sign in to Solus so this host can use your account connections.')
        return null
      case 'unreachable':
        this.record(integrationId, personKey, 'cloud-unreachable', 'Solus Cloud is unreachable, so this connection cannot be used right now.')
        return null
    }
  }

  async recheckCloud(personKey: string): Promise<void> {
    for (const connection of this.deps.store.list(personKey)) {
      if (connection.source !== 'cloud' || (connection.status !== 'cloud-unreachable' && connection.status !== 'needs-solus-sign-in')) continue
      await this.authorizationFor(connection.integrationId, personKey)
    }
  }

  forgetCached(integrationId: string, personKey: string): void {
    const integration = this.deps.integrations.get(integrationId, ANY_ORGANIZATION)
    if (integration) this.deps.credentials.markRefused(personKey, mcpCredentialRef(integration))
  }

  markNeedsSignIn(integrationId: string, personKey: string, message: string): void {
    const integration = this.deps.integrations.get(integrationId, ANY_ORGANIZATION)
    if (integration) this.deps.credentials.forget(personKey, mcpCredentialRef(integration))
    this.deps.oauth.refreshSchedule.cancel(integrationId, personKey)
    this.record(integrationId, personKey, 'needs-sign-in', message)
    log.info('integration_needs_sign_in', { integrationId, personKey })
  }

  statusFor(integrationId: string, personKey: string): IntegrationConnection | null {
    return this.deps.store.get(integrationId, personKey)
  }

  async connectFirstParty(integration: Integration, personKey: string): Promise<IntegrationConnection> {
    const credential = await this.deps.firstPartyCredential?.('github', personKey)
    if (!credential) throw new Error('Connect GitHub to Solus first, in Settings → Source Control. This server then uses that connection.')
    const connection = this.deps.store.upsert(integration.id, personKey, { status: 'connected', source: 'host', label: credential.label, info: credential.label ? { displayName: credential.label } : null, error: null })
    this.deps.events.connectionChanged(personKey, { integrationId: integration.id, connection })
    log.info('integration_first_party_connected', { integrationId: integration.id, personKey, client: 'github' })
    return connection
  }

  connectAnonymous(integration: Integration, personKey: string): IntegrationConnection {
    const connection = this.deps.store.upsert(integration.id, personKey, { status: 'connected', error: null })
    this.deps.events.connectionChanged(personKey, { integrationId: integration.id, connection })
    return connection
  }

  async submitKey(integration: Integration, personKey: string, key: string): Promise<IntegrationConnection> {
    if (integration.auth.kind !== 'bearer') throw new Error('This integration does not take an API key.')
    const identity = await readServerIdentity(integration.url, { authorization: keyAuthorization(integration, key) }, this.deps.fetch)
    this.deps.credentials.save(personKey, mcpCredentialRef(integration), { accessToken: key, tokenType: 'api-key' })
    const connection = this.deps.store.upsert(integration.id, personKey, {
      status: 'connected',
      source: 'host',
      label: identity.label,
      info: identity.label ? { displayName: identity.label } : null,
      error: null,
    })
    this.deps.events.connectionChanged(personKey, { integrationId: integration.id, connection })
    log.info('integration_key_connected', { integrationId: integration.id, personKey })
    return connection
  }

  cliCallsFor(integrationId: string, personKey: string): AtlassianCliCalls | null {
    const integration = this.deps.integrations.get(integrationId, ANY_ORGANIZATION)
    if (integration?.auth.kind !== 'cli') return null
    if (this.deps.store.get(integrationId, personKey)?.status !== 'connected') return null
    return this.deps.cliSetups?.callsFor(personKey) ?? null
  }

  environmentFor(integrationId: string, personKey: string): IntegrationEnvValue[] | null {
    const integration = this.deps.integrations.get(integrationId, ANY_ORGANIZATION)
    if (integration?.auth.kind !== 'env') return null
    if (this.deps.store.get(integrationId, personKey)?.status === 'needs-sign-in') return null
    return this.deps.credentials.readEnvironment(personKey, mcpCredentialRef(integration))
  }

  headersFor(integrationId: string, personKey: string): Record<string, string> | null {
    const integration = this.deps.integrations.get(integrationId, ANY_ORGANIZATION)
    if (integration?.auth.kind !== 'headers') return null
    if (this.deps.store.get(integrationId, personKey)?.status === 'needs-sign-in') return null
    const values = this.deps.credentials.readEnvironment(personKey, mcpCredentialRef(integration))
    return values && headersOf(values)
  }

  valueNamesToEnter(integration: Integration, personKey: string): string[] {
    const names = [...new IntegrationSignIn(integration).valueNames]
    const kept = this.keptValues(integration, personKey)
    const missing = names.filter((name) => !kept.some((value) => value.name === name))
    return missing.length ? missing : names
  }

  private keptValues(integration: Integration, personKey: string): IntegrationEnvValue[] {
    if (this.deps.store.get(integration.id, personKey)?.status !== 'needs-sign-in') return []
    return this.deps.credentials.readEnvironment(personKey, mcpCredentialRef(integration)) ?? []
  }

  private withKeptValues(integration: Integration, personKey: string, given: IntegrationEnvValue[]): IntegrationEnvValue[] {
    return [...this.keptValues(integration, personKey).filter((kept) => !given.some((value) => value.name === kept.name)), ...given]
  }

  submitEnvironment(integration: Integration, personKey: string, given: IntegrationEnvValue[]): IntegrationConnection {
    if (integration.auth.kind !== 'env') throw new Error('This integration does not take environment values.')
    const values = this.withKeptValues(integration, personKey, given)
    checkValueNames(integration.auth.names, values)
    this.deps.credentials.saveEnvironment(personKey, mcpCredentialRef(integration), values)
    const connection = this.deps.store.upsert(integration.id, personKey, { status: 'connected', source: 'host', label: null, info: null, error: null })
    this.deps.events.connectionChanged(personKey, { integrationId: integration.id, connection })
    log.info('integration_environment_connected', { integrationId: integration.id, personKey, names: values.length })
    return connection
  }

  async submitHeaders(integration: Integration, personKey: string, given: IntegrationEnvValue[]): Promise<IntegrationConnection> {
    if (integration.auth.kind !== 'headers') throw new Error('This integration does not take headers.')
    const values = this.withKeptValues(integration, personKey, given)
    checkValueNames(integration.auth.names, values)
    const identity = await readServerIdentity(integration.url, headersOf(values), this.deps.fetch)
    return this.saveHeaderValues(integration, personKey, values, identity.label)
  }

  importHeaderValues(integration: Integration, personKey: string, values: IntegrationEnvValue[]): void {
    if (integration.auth.kind !== 'headers' || personKey !== integration.ownerKey) throw new Error('This integration does not take imported headers.')
    const references = this.deps.integrations.hostCredentialReferences?.(integration.id, integration.organizationId) ?? []
    checkValueNames(integration.auth.names.filter((name) => !references.some(([header]) => header === name)), values)
    this.saveHeaderValues(integration, personKey, values, null)
  }

  private saveHeaderValues(integration: Integration, personKey: string, values: IntegrationEnvValue[], label: string | null): IntegrationConnection {
    this.deps.credentials.saveEnvironment(personKey, mcpCredentialRef(integration), values)
    const connection = this.deps.store.upsert(integration.id, personKey, {
      status: 'connected',
      source: 'host',
      label,
      info: label ? { displayName: label } : null,
      error: null,
    })
    this.deps.events.connectionChanged(personKey, { integrationId: integration.id, connection })
    log.info('integration_headers_connected', { integrationId: integration.id, personKey, names: values.length })
    return connection
  }

  async disconnect(integration: Integration, personKey: string): Promise<boolean> {
    if (integration.auth.kind === 'cli') {
      const held = this.deps.store.get(integration.id, personKey) !== null
      await this.deps.cliSetups?.signOut(personKey)
      if (this.deps.store.remove(integration.id, personKey)) this.deps.events.connectionChanged(personKey, { integrationId: integration.id, connection: null })
      log.info('integration_disconnected', { integrationId: integration.id, personKey })
      return held
    }
    if (integration.auth.kind === 'env' || integration.auth.kind === 'headers') {
      const held = this.deps.credentials.removeEnvironment(personKey, mcpCredentialRef(integration))
      const removed = this.deps.store.remove(integration.id, personKey)
      this.deps.events.connectionChanged(personKey, { integrationId: integration.id, connection: null })
      log.info('integration_disconnected', { integrationId: integration.id, personKey })
      return removed || held
    }
    const token = this.deps.credentials.remove(personKey, mcpCredentialRef(integration))
    const removed = this.deps.store.remove(integration.id, personKey)
    this.deps.events.connectionChanged(personKey, { integrationId: integration.id, connection: null })
    if (token && integration.auth.kind === 'oauth') await this.deps.oauth.revoke(integration, token)
    log.info('integration_disconnected', { integrationId: integration.id, personKey })
    return removed || token !== null
  }

  removeAllFor(integration: Integration): void {
    for (const personKey of this.deps.store.removeAllFor(integration.id)) {
      this.deps.credentials.remove(personKey, mcpCredentialRef(integration))
      this.deps.credentials.removeEnvironment(personKey, mcpCredentialRef(integration))
      this.deps.events.connectionChanged(personKey, { integrationId: integration.id, connection: null })
    }
    this.deps.clients.removeClient(integration.id)
  }

  valueNamesChanged(before: Integration, after: Integration): void {
    const previous = new IntegrationSignIn(before).valueNames
    const names = new IntegrationSignIn(after).valueNames
    if (!names.some((name) => previous.includes(name))) return this.removeAllFor(before)
    const ref = mcpCredentialRef(after)
    for (const personKey of this.deps.store.peopleOf(after.id)) {
      const saved = this.deps.credentials.readEnvironment(personKey, ref) ?? []
      const values = saved.filter((value) => names.includes(value.name))
      this.deps.credentials.saveEnvironment(personKey, ref, values)
      const missing = names.filter((name) => !values.some((value) => value.name === name))
      const wasMissing = previous.some((name) => !saved.some((value) => value.name === name))
      if (missing.length) this.record(after.id, personKey, 'needs-sign-in', `Enter a value for ${missing.join(', ')}.`)
      else if (wasMissing) this.record(after.id, personKey, 'connected', null)
    }
    log.info('integration_value_names_changed', { integrationId: after.id, names: names.length })
  }

  async reconcile(owner: ProfileIntegrationOwner, cloudConnections: VaultConnection[]): Promise<ReconcileOutcome> {
    const outcome: ReconcileOutcome = { uploaded: [], adopted: [], kept: [] }
    const held = new Map(cloudConnections.flatMap((connection) => connection.ref.kind === 'mcp' ? [[connection.ref.slug, connection] as const] : []))
    const user = owner.ownerKey
    for (const integration of this.deps.integrations.list(owner.organizationId, owner.ownerKey)) {
      if (staysOnHost(integration)) continue
      const connection = this.deps.store.get(integration.id, user)
      const cloudHeld = held.get(integration.slug)
      if (connection?.source === 'cloud') {
        if (cloudHeld) this.followAccountChange(integration, user, cloudHeld)
        continue
      }
      if (cloudHeld?.status === 'connected' && connection?.status !== 'connected') {
        await this.adoptCloud(integration, user, { revokeLocal: true, label: cloudHeld.label })
        outcome.adopted.push(integration.slug)
        continue
      }
      if (!connection || connection.status !== 'connected') continue
      if (cloudHeld) {
        await this.adoptCloud(integration, user, { revokeLocal: true, label: cloudHeld.label })
        outcome.adopted.push(integration.slug)
        continue
      }
      const credential = await this.exportable(integration, user)
      if (!credential) {
        outcome.kept.push(integration.slug)
        continue
      }
      const result = await this.deps.credentials.upload(user, mcpCredentialRef(integration), credential, connection.label)
      if (result.kind === 'uploaded') {
        await this.adoptCloud(integration, user, { revokeLocal: false, label: connection.label })
        outcome.uploaded.push(integration.slug)
      } else if (result.kind === 'held') {
        await this.adoptCloud(integration, user, { revokeLocal: true, label: connection.label })
        outcome.adopted.push(integration.slug)
      } else {
        log.info('integration_connection_kept_on_host', { integrationId: integration.id, reason: result.kind })
        outcome.kept.push(integration.slug)
      }
    }
    if (outcome.uploaded.length || outcome.adopted.length) log.info('integration_connections_reconciled', { personKey: user, ...outcome })
    return outcome
  }

  private async exportable(integration: Integration, personKey: string): Promise<UploadMaterial | null> {
    const credential = await this.deps.credentials.read(personKey, mcpCredentialRef(integration))
    if (credential?.location !== 'host') return null
    const token = credential.token
    if (integration.auth.kind === 'bearer') return { kind: 'key', key: token.accessToken, scheme: integration.auth.scheme }
    const discover = new IntegrationSignIn(integration).discoverAddress
    if (!token.refreshToken || !discover) return null
    try {
      if (!(await this.deps.oauth.acceptsToken(integration, token))) return null
      const tokenEndpoint = (await this.deps.oauth.tokenEndpointOf(integration)).href
      return { kind: 'oauth', token, client: this.deps.oauth.clientForToken(integration, token), tokenEndpoint, discover }
    } catch (error) {
      log.warn('integration_export_failed', { integrationId: integration.id, error: error instanceof Error ? error.message : String(error) })
      return null
    }
  }

  private async adoptCloud(integration: Integration, personKey: string, options: { revokeLocal: boolean; label: string | null }): Promise<void> {
    const token = this.deps.credentials.remove(personKey, mcpCredentialRef(integration))
    if (token && options.revokeLocal && integration.auth.kind === 'oauth') await this.deps.oauth.revoke(integration, token)
    const connection = this.deps.store.upsert(integration.id, personKey, { status: 'connected', source: 'cloud', label: options.label, error: null })
    this.deps.events.connectionChanged(personKey, { integrationId: integration.id, connection })
    log.info('integration_connection_adopted_cloud', { integrationId: integration.id, personKey, revoked: Boolean(token && options.revokeLocal) })
  }

  private followAccountChange(integration: Integration, personKey: string, held: VaultConnection): void {
    const key = `${personKey}\u0000${integration.id}`
    const seen = this.accountUpdates.get(key)
    this.accountUpdates.set(key, held.updatedAt)
    if (seen === undefined || seen === held.updatedAt) return
    this.deps.credentials.forget(personKey, mcpCredentialRef(integration))
    this.deps.events.connectionChanged(personKey, { integrationId: integration.id, connection: this.deps.store.get(integration.id, personKey) })
    log.info('integration_account_connection_changed', { integrationId: integration.id, personKey })
  }

  private recover(integrationId: string, personKey: string): void {
    const connection = this.deps.store.get(integrationId, personKey)
    if (!connection || connection.status === 'connected') return
    this.record(integrationId, personKey, 'connected', null)
  }

  private record(integrationId: string, personKey: string, status: IntegrationConnection['status'], error: string | null): void {
    const connection = this.deps.store.upsert(integrationId, personKey, { status, error })
    this.deps.events.connectionChanged(personKey, { integrationId, connection })
  }
}
