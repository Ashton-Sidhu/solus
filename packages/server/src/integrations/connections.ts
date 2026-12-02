import { DEFAULT_INTEGRATION_ACCOUNT, type Integration, type IntegrationConnection, type IntegrationEnvValue } from '@solus/contracts/integration-types'
import { IntegrationSignIn } from '@solus/contracts/integrations/integration-sign-in'
import type { UploadMaterial, VaultConnection } from '@solus/contracts/vault'
import { ANY_ORGANIZATION } from '../admission/principal'
import { createLogger } from '../logger'
import type { ProfileIntegrationOwner } from '../execution/seats/agent-profile'
import { credentialLocationOf, mcpCredentialRef, type AccountCredentialRead, type Vault } from '../vault/vault'
import type { AtlassianCliCalls } from './atlassian-cli/atlassian-cli-server'
import type { AtlassianCliSetups } from './atlassian-cli/atlassian-cli-setup'
import type { IntegrationClients, IntegrationConnectionStore } from './connection-store'
import type { IntegrationStore } from './integration-store'
import type { IntegrationConnectionEvents, IntegrationOAuth } from './oauth'
import { readServerIdentity } from './server-identity'

const log = createLogger('integrations', 'connections.ts')

/** What the gateway asks for one call (docs/plans/mcp-integrations.md §4.1 rules 3 and 4). */
export interface IntegrationCredentials {
  /**
   * The Authorization header value for this integration, person, and account
   * (the first when left out, §13.3), refreshed when due; null when there is no
   * usable connection. Never throws for "not connected".
   */
  authorizationFor(integrationId: string, personKey: string, accountId?: string): Promise<string | null>
  /** The server refused the credential (401/403): record `needs-sign-in` and publish the change. */
  markNeedsSignIn(integrationId: string, personKey: string, message: string, accountId?: string): void
  /** The header stopped working, though the person may still be connected: the next read asks its source again, not a copy. */
  forgetCached?(integrationId: string, personKey: string, accountId?: string): void
  /** The person's own connection row, for `connection_status`; never another person's. */
  statusFor?(integrationId: string, personKey: string): IntegrationConnection | null
  /** Every account the person connected to the integration, the first first (§13.3). */
  accountsFor?(integrationId: string, personKey: string): IntegrationConnection[]
  /**
   * The person's environment values for one account of a `stdio` integration
   * (docs/plans/mcp-first-class.md §7.1), for that server's process only; null
   * when they gave none.
   */
  environmentFor?(integrationId: string, personKey: string, accountId?: string): IntegrationEnvValue[] | null
  /**
   * The person's header values for one account of a `headers` server
   * (docs/plans/mcp-add-server.md), sent on every request to it; null when they
   * gave none, or the server refused them.
   */
  headersFor?(integrationId: string, personKey: string, accountId?: string): Record<string, string> | null
  /**
   * The calls of a `cli` integration's tools for the person
   * (docs/plans/atlassian-cli-server.md §12.5); null when they have no
   * connection or the CLI is not installed.
   */
  cliCallsFor?(integrationId: string, personKey: string): AtlassianCliCalls | null
}

/** A credential a first-party connection supplies (§13.1): the token, and the account it belongs to. */
export interface FirstPartyCredential {
  token: string
  label: string | null
}

export interface IntegrationConnectionsDeps {
  store: IntegrationConnectionStore
  /**
   * The person's credential from a Solus connection, for an integration whose
   * first-party client is that connection's app (GitHub). Null when they have
   * no such connection. Absent where no first-party connection applies.
   */
  firstPartyCredential?: (id: 'github', personKey: string) => Promise<FirstPartyCredential | null>
  integrations: Pick<IntegrationStore, 'get' | 'list'> & Partial<Pick<IntegrationStore, 'hostCredentialReferences'>>
  /** Where each person's credential is, on this host or in their account (docs/plans/access-model.md §2.6). */
  vault: Pick<Vault, 'read' | 'save' | 'remove' | 'upload' | 'forget' | 'markRefused' | 'saveEnvironment' | 'readEnvironment' | 'removeEnvironment'>
  clients: Pick<IntegrationClients, 'removeClient'>
  oauth: IntegrationOAuth
  events: IntegrationConnectionEvents
  /** The setup of the `cli` integrations on this host. Absent where no CLI server runs. */
  cliSetups?: Pick<AtlassianCliSetups, 'callsFor' | 'signOut'>
  fetch?: typeof fetch
}

/** What a reconcile did, by slug: moved into the account, adopted from it, or left on the host. */
export interface ReconcileOutcome {
  uploaded: string[]
  adopted: string[]
  kept: string[]
}

/** The kinds that send no `Authorization` header: a command's values go into its process (`environmentFor`), and a `headers` server sends its own (`headersFor`). */
const WITHOUT_AUTHORIZATION = new Set<Integration['auth']['kind']>(['none', 'env', 'headers', 'cli'])

/**
 * An integration whose connection never moves into the account: it has none
 * (`none`), or its values are this host's. A `stdio` integration's values stay
 * on this host (mcp-first-class.md §7.8), and so do a `headers` server's. A
 * `cli` integration's sign-in is in the CLI's own folder on this host
 * (atlassian-cli-server.md decision 4).
 */
function staysOnHost(integration: Integration): boolean {
  return integration.auth.kind === 'none' || integration.kind === 'stdio' || integration.auth.kind === 'headers' || integration.auth.kind === 'cli'
}

/** The values a person gave, as the headers of each request. */
function headersOf(values: IntegrationEnvValue[]): Record<string, string> {
  return Object.fromEntries(values.map(({ name, value }) => [name, value]))
}

/** One value for each name, and no other. Throws a plain message that names no value. */
function checkValueNames(wanted: string[], values: IntegrationEnvValue[]): void {
  const given = values.map((value) => value.name)
  const missing = wanted.filter((name) => !given.includes(name))
  if (missing.length) throw new Error(`Give a value for ${missing.join(', ')}.`)
  if (new Set(given).size !== given.length || given.some((name) => !wanted.includes(name))) throw new Error(`Give one value for each of ${wanted.join(', ')}, and no other.`)
}

/** A pasted key as its header: the whole key after the scheme the probe saw. */
function keyAuthorization(integration: Integration, key: string): string {
  return integration.auth.kind === 'bearer' && integration.auth.scheme === 'basic' ? `Basic ${key}` : `Bearer ${key}`
}

/**
 * Each person's connections to the host's integrations (§4): the credential the
 * gateway sends, pasted keys, and disconnect. OAuth sign-in itself is
 * `IntegrationOAuth`'s. Where the credential is, on this host or in the
 * person's account (plans/020 §5), is the vault's choice.
 */
export class IntegrationConnections implements IntegrationCredentials {
  /** The account's `updatedAt` for each person and integration, as the last pull saw it. */
  private readonly accountUpdates = new Map<string, number>()

  constructor(private readonly deps: IntegrationConnectionsDeps) {}

  async authorizationFor(integrationId: string, personKey: string, accountId: string = DEFAULT_INTEGRATION_ACCOUNT): Promise<string | null> {
    const integration = this.deps.integrations.get(integrationId, ANY_ORGANIZATION)
    if (!integration || WITHOUT_AUTHORIZATION.has(integration.auth.kind)) return null
    const connection = this.deps.store.get(integrationId, personKey, accountId)
    if (new IntegrationSignIn(integration).usesSolusGithub) {
      // The token is the person's Solus GitHub connection, so the row alone says
      // whether they connected this server: Disconnect and a refusal end its use.
      if (connection?.status !== 'connected') return null
      const credential = await this.deps.firstPartyCredential?.('github', personKey)
      return credential ? `Bearer ${credential.token}` : null
    }
    // Signed in to Solus: the account holds the credential and says whether it works. Not signed in: a refused credential waits for the person to sign in again.
    if (credentialLocationOf(personKey).kind !== 'account' && connection?.status === 'needs-sign-in') return null
    const credential = await this.deps.vault.read(personKey, mcpCredentialRef(integration, accountId))
    if (!credential) return null
    if (credential.location === 'account') return this.accountAuthorization(integration.id, personKey, credential.read)
    if (integration.auth.kind === 'bearer') return keyAuthorization(integration, credential.token.accessToken)
    try {
      if (!(await this.deps.oauth.acceptsToken(integration, credential.token))) {
        const changed = this.deps.store.upsert(integrationId, personKey, { status: 'needs-sign-in', error: 'The sign-in server changed. Sign in again.' }, accountId)
        this.deps.events.connectionChanged(personKey, { integrationId, connection: changed })
        return null
      }
      const token = await this.deps.oauth.refreshIfDue(integrationId, personKey, credential.token, accountId)
      return token ? `Bearer ${token.accessToken}` : null
    } catch (error) {
      log.warn('integration_authorization_failed', { integrationId, error: error instanceof Error ? error.message : String(error) })
      return null
    }
  }

  /**
   * A connection in the account (plans/020 §5.2): its delivered authorization, or
   * the cached one while the cloud does not answer. When the cloud does not answer
   * and the cache ran out, the row says `cloud-unreachable`, never `needs-sign-in`.
   * When no Solus sign-in lets this host ask (the delegation could not be
   * derived), it says `needs-solus-sign-in`: the cloud was not asked, so it was
   * not unreachable. A person with no row here was never seen connected: a failed
   * read leaves them with none, rather than a status for a connection they may not have.
   */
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

  /**
   * The person's delegation was made: their `cloud` rows that waited on it (no sign-in,
   * or no answer) are read again, so a row says what is true now, not at its last call.
   */
  async recheckCloud(personKey: string): Promise<void> {
    for (const connection of this.deps.store.list(personKey)) {
      if (connection.source !== 'cloud' || (connection.status !== 'cloud-unreachable' && connection.status !== 'needs-solus-sign-in')) continue
      await this.authorizationFor(connection.integrationId, personKey)
    }
  }

  forgetCached(integrationId: string, personKey: string, accountId: string = DEFAULT_INTEGRATION_ACCOUNT): void {
    const integration = this.deps.integrations.get(integrationId, ANY_ORGANIZATION)
    // The account is told, so it refreshes now instead of answering the refused token again.
    if (integration) this.deps.vault.markRefused(personKey, mcpCredentialRef(integration, accountId))
  }

  markNeedsSignIn(integrationId: string, personKey: string, message: string, accountId: string = DEFAULT_INTEGRATION_ACCOUNT): void {
    const integration = this.deps.integrations.get(integrationId, ANY_ORGANIZATION)
    if (integration) this.deps.vault.forget(personKey, mcpCredentialRef(integration, accountId))
    this.record(integrationId, personKey, 'needs-sign-in', message, accountId)
    log.info('integration_needs_sign_in', { integrationId, personKey, accountId })
  }

  statusFor(integrationId: string, personKey: string): IntegrationConnection | null {
    return this.deps.store.get(integrationId, personKey)
  }

  accountsFor(integrationId: string, personKey: string): IntegrationConnection[] {
    return this.deps.store.accounts(integrationId, personKey)
  }

  /**
   * An integration whose first-party client is the Solus GitHub app (§13.1):
   * the person's Solus GitHub connection is the credential, so connecting
   * needs no sign-in. Throws a plain message when they have no GitHub connection.
   */
  async connectFirstParty(integration: Integration, personKey: string): Promise<IntegrationConnection> {
    const credential = await this.deps.firstPartyCredential?.('github', personKey)
    if (!credential) throw new Error('Connect GitHub to Solus first, in Settings → Source Control. This server then uses that connection.')
    const connection = this.deps.store.upsert(integration.id, personKey, { status: 'connected', source: 'host', label: credential.label, info: credential.label ? { displayName: credential.label } : null, error: null })
    this.deps.events.connectionChanged(personKey, { integrationId: integration.id, connection })
    log.info('integration_first_party_connected', { integrationId: integration.id, personKey, client: 'github' })
    return connection
  }

  /** An anonymous integration needs no sign-in: the person's row says so. */
  connectAnonymous(integration: Integration, personKey: string): IntegrationConnection {
    const connection = this.deps.store.upsert(integration.id, personKey, { status: 'connected', error: null })
    this.deps.events.connectionChanged(personKey, { integrationId: integration.id, connection })
    return connection
  }

  /** A `bearer` integration's key, kept only after the server accepted it. Throws a plain message. */
  async submitKey(integration: Integration, personKey: string, key: string, accountId: string = DEFAULT_INTEGRATION_ACCOUNT): Promise<IntegrationConnection> {
    if (integration.auth.kind !== 'bearer') throw new Error('This integration does not take an API key.')
    const identity = await readServerIdentity(integration.url, { authorization: keyAuthorization(integration, key) }, this.deps.fetch)
    this.deps.vault.save(personKey, mcpCredentialRef(integration, accountId), { accessToken: key, tokenType: 'api-key' })
    const connection = this.deps.store.upsert(integration.id, personKey, {
      status: 'connected',
      source: 'host',
      label: identity.label,
      info: identity.label ? { displayName: identity.label } : null,
      error: null,
    }, accountId)
    this.deps.events.connectionChanged(personKey, { integrationId: integration.id, connection })
    log.info('integration_key_connected', { integrationId: integration.id, personKey, accountId })
    return connection
  }

  cliCallsFor(integrationId: string, personKey: string): AtlassianCliCalls | null {
    const integration = this.deps.integrations.get(integrationId, ANY_ORGANIZATION)
    if (integration?.auth.kind !== 'cli') return null
    // A refused sign-in waits for the person to sign in again, as a refused key does.
    if (this.deps.store.get(integrationId, personKey)?.status !== 'connected') return null
    return this.deps.cliSetups?.callsFor(personKey) ?? null
  }

  environmentFor(integrationId: string, personKey: string, accountId: string = DEFAULT_INTEGRATION_ACCOUNT): IntegrationEnvValue[] | null {
    const integration = this.deps.integrations.get(integrationId, ANY_ORGANIZATION)
    if (integration?.auth.kind !== 'env') return null
    return this.deps.vault.readEnvironment(personKey, mcpCredentialRef(integration, accountId))
  }

  headersFor(integrationId: string, personKey: string, accountId: string = DEFAULT_INTEGRATION_ACCOUNT): Record<string, string> | null {
    const integration = this.deps.integrations.get(integrationId, ANY_ORGANIZATION)
    if (integration?.auth.kind !== 'headers') return null
    // Refused values wait for the person to give new ones, as a refused key does.
    if (this.deps.store.get(integrationId, personKey, accountId)?.status === 'needs-sign-in') return null
    const values = this.deps.vault.readEnvironment(personKey, mcpCredentialRef(integration, accountId))
    return values && headersOf(values)
  }

  /**
   * The person's values for a `stdio` integration (§7.6): one for each of its
   * names, and no other. They are kept on this host and never read back; the
   * process starts with them on its next use. Throws a plain message.
   */
  submitEnvironment(integration: Integration, personKey: string, values: IntegrationEnvValue[], accountId: string = DEFAULT_INTEGRATION_ACCOUNT): IntegrationConnection {
    if (integration.auth.kind !== 'env') throw new Error('This integration does not take environment values.')
    checkValueNames(integration.auth.names, values)
    this.deps.vault.saveEnvironment(personKey, mcpCredentialRef(integration, accountId), values)
    const connection = this.deps.store.upsert(integration.id, personKey, { status: 'connected', source: 'host', label: null, info: null, error: null }, accountId)
    this.deps.events.connectionChanged(personKey, { integrationId: integration.id, connection })
    // The names only: a value is never logged.
    log.info('integration_environment_connected', { integrationId: integration.id, personKey, accountId, names: values.length })
    return connection
  }

  /**
   * The person's header values for a `headers` server
   * (docs/plans/mcp-add-server.md): one for each of its names, and no other,
   * kept only after the server accepted them. They stay on this host, as a
   * command's values do, and are never read back. Throws a plain message.
   */
  async submitHeaders(integration: Integration, personKey: string, values: IntegrationEnvValue[], accountId: string = DEFAULT_INTEGRATION_ACCOUNT): Promise<IntegrationConnection> {
    if (integration.auth.kind !== 'headers') throw new Error('This integration does not take headers.')
    checkValueNames(integration.auth.names, values)
    const identity = await readServerIdentity(integration.url, headersOf(values), this.deps.fetch)
    return this.saveHeaderValues(integration, personKey, values, accountId, identity.label)
  }

  /** Keep only the literal headers the owner chose to copy from a config file. */
  importHeaderValues(integration: Integration, personKey: string, values: IntegrationEnvValue[]): void {
    if (integration.auth.kind !== 'headers' || personKey !== integration.ownerKey) throw new Error('This integration does not take imported headers.')
    const references = this.deps.integrations.hostCredentialReferences?.(integration.id, integration.organizationId) ?? []
    checkValueNames(integration.auth.names.filter((name) => !references.some(([header]) => header === name)), values)
    this.saveHeaderValues(integration, personKey, values, DEFAULT_INTEGRATION_ACCOUNT, null)
  }

  private saveHeaderValues(integration: Integration, personKey: string, values: IntegrationEnvValue[], accountId: string, label: string | null): IntegrationConnection {
    this.deps.vault.saveEnvironment(personKey, mcpCredentialRef(integration, accountId), values)
    const connection = this.deps.store.upsert(integration.id, personKey, {
      status: 'connected',
      source: 'host',
      label,
      info: label ? { displayName: label } : null,
      error: null,
    }, accountId)
    this.deps.events.connectionChanged(personKey, { integrationId: integration.id, connection })
    // The names only: a value is never logged.
    log.info('integration_headers_connected', { integrationId: integration.id, personKey, accountId, names: values.length })
    return connection
  }

  /** Removes the person's token and row; revokes an OAuth token when the server names a revocation endpoint. */
  async disconnect(integration: Integration, personKey: string, accountId: string = DEFAULT_INTEGRATION_ACCOUNT): Promise<boolean> {
    if (integration.auth.kind === 'cli') {
      // The sign-out revokes the CLI's token and removes the person's row through the setup's own store.
      const held = this.deps.store.get(integration.id, personKey, accountId) !== null
      await this.deps.cliSetups?.signOut(personKey)
      if (this.deps.store.remove(integration.id, personKey, accountId)) this.deps.events.connectionChanged(personKey, { integrationId: integration.id, accountId, connection: null })
      log.info('integration_disconnected', { integrationId: integration.id, personKey, accountId })
      return held
    }
    if (integration.auth.kind === 'env' || integration.auth.kind === 'headers') {
      const held = this.deps.vault.removeEnvironment(personKey, mcpCredentialRef(integration, accountId))
      const removed = this.deps.store.remove(integration.id, personKey, accountId)
      this.deps.events.connectionChanged(personKey, { integrationId: integration.id, accountId, connection: null })
      log.info('integration_disconnected', { integrationId: integration.id, personKey, accountId })
      return removed || held
    }
    const token = this.deps.vault.remove(personKey, mcpCredentialRef(integration, accountId))
    const removed = this.deps.store.remove(integration.id, personKey, accountId)
    this.deps.events.connectionChanged(personKey, { integrationId: integration.id, accountId, connection: null })
    if (token && integration.auth.kind === 'oauth') await this.deps.oauth.revoke(integration, token)
    log.info('integration_disconnected', { integrationId: integration.id, personKey, accountId })
    return removed || token !== null
  }

  /**
   * The integration was removed, or a command got new environment names: every
   * person's row and credential here, and the host's client for it. Each person
   * gets `integration.connectionChanged` with no connection.
   */
  removeAllFor(integration: Integration): void {
    for (const { personKey, accountId } of this.deps.store.removeAllFor(integration.id)) {
      this.deps.vault.remove(personKey, mcpCredentialRef(integration, accountId))
      this.deps.vault.removeEnvironment(personKey, mcpCredentialRef(integration, accountId))
      // New environment names keep the record: each person's open clients drop the connection now, as at a disconnect.
      this.deps.events.connectionChanged(personKey, { integrationId: integration.id, accountId, connection: null })
    }
    this.deps.clients.removeClient(integration.id)
  }

  // ── The reconcile (plans/020 §5.4) ──

  /**
   * After a pull, for every integration the person sees here, shared or their own,
   * with the statuses of their account vault (`VaultConnection`, MCP refs only):
   * a connection the account holds and this host does not use yet is read from
   * the account from now on, which is how a sign-in at the cloud reaches this
   * host. A connection that still lives on this host moves into their account.
   * When the cloud holds none, the host uploads its credential and drops its copy
   * once the cloud confirms. When the cloud holds one, or the upload finds one,
   * the cloud wins: the host revokes its own token and reads from the account
   * from then on. When the cloud is unreachable, nothing is deleted; the next
   * pull tries again.
   */
  async reconcile(owner: ProfileIntegrationOwner, cloudConnections: VaultConnection[]): Promise<ReconcileOutcome> {
    const outcome: ReconcileOutcome = { uploaded: [], adopted: [], kept: [] }
    const held = new Map(cloudConnections.flatMap((connection) => connection.ref.kind === 'mcp' ? [[connection.ref.serverUrl, connection] as const] : []))
    const user = owner.ownerKey
    for (const integration of this.deps.integrations.list(owner.organizationId, owner.ownerKey)) {
      if (staysOnHost(integration)) continue
      const connection = this.deps.store.get(integration.id, user)
      const cloudHeld = held.get(integration.url)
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
      const result = await this.deps.vault.upload(user, mcpCredentialRef(integration), credential, connection.label)
      if (result.kind === 'uploaded') {
        // The cloud holds this very token now: one refresher, so the host's copy goes without a revocation.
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

  /**
   * What this host holds for a person and integration, as the account vault
   * takes it: the key, or the OAuth token with the client that received it and
   * the endpoints the cloud needs to refresh and revoke. Null when the host holds
   * nothing, or an OAuth token it cannot refresh anyway.
   */
  private async exportable(integration: Integration, personKey: string): Promise<UploadMaterial | null> {
    const credential = await this.deps.vault.read(personKey, mcpCredentialRef(integration))
    if (credential?.location !== 'host') return null
    const token = credential.token
    if (integration.auth.kind === 'bearer') return { kind: 'key', key: token.accessToken, scheme: integration.auth.scheme }
    const discover = new IntegrationSignIn(integration).discoverAddress
    if (!token.refreshToken || !discover) return null
    try {
      if (!(await this.deps.oauth.acceptsToken(integration, token))) return null
      const tokenEndpoint = (await this.deps.oauth.tokenEndpointOf(integration)).href
      return { kind: 'oauth', token, client: this.deps.oauth.clientForToken(integration.id, token), tokenEndpoint, discover }
    } catch (error) {
      log.warn('integration_export_failed', { integrationId: integration.id, error: error instanceof Error ? error.message : String(error) })
      return null
    }
  }

  /**
   * The cloud holds this connection now: the host's copy goes, revoked at the
   * server when the cloud did not take this very token, and the row reads from
   * the account from here on.
   */
  private async adoptCloud(integration: Integration, personKey: string, options: { revokeLocal: boolean; label: string | null }): Promise<void> {
    const token = this.deps.vault.remove(personKey, mcpCredentialRef(integration))
    if (token && options.revokeLocal && integration.auth.kind === 'oauth') await this.deps.oauth.revoke(integration, token)
    const connection = this.deps.store.upsert(integration.id, personKey, { status: 'connected', source: 'cloud', label: options.label, error: null })
    this.deps.events.connectionChanged(personKey, { integrationId: integration.id, connection })
    log.info('integration_connection_adopted_cloud', { integrationId: integration.id, personKey, revoked: Boolean(token && options.revokeLocal) })
  }

  /**
   * The account's connection changed since this host last saw it: a sign-in made
   * again, or a new token. A client that signs in at the cloud makes every host
   * pull, so the token this host copied, and the sessions opened with it, go now
   * rather than when the copy expires. The first sight only records the time.
   */
  private followAccountChange(integration: Integration, personKey: string, held: VaultConnection): void {
    const key = `${personKey}\u0000${integration.id}`
    const seen = this.accountUpdates.get(key)
    this.accountUpdates.set(key, held.updatedAt)
    if (seen === undefined || seen === held.updatedAt) return
    this.deps.vault.forget(personKey, mcpCredentialRef(integration))
    // The same row, published: the gateway closes the sessions that send the old header.
    this.deps.events.connectionChanged(personKey, { integrationId: integration.id, connection: this.deps.store.get(integration.id, personKey) })
    log.info('integration_account_connection_changed', { integrationId: integration.id, personKey })
  }

  /** A `cloud` row whose read worked again: back to `connected`. */
  private recover(integrationId: string, personKey: string): void {
    const connection = this.deps.store.get(integrationId, personKey)
    if (!connection || connection.status === 'connected') return
    this.record(integrationId, personKey, 'connected', null)
  }

  private record(integrationId: string, personKey: string, status: IntegrationConnection['status'], error: string | null, accountId: string = DEFAULT_INTEGRATION_ACCOUNT): void {
    const connection = this.deps.store.upsert(integrationId, personKey, { status, error }, accountId)
    this.deps.events.connectionChanged(personKey, { integrationId, connection })
  }
}
