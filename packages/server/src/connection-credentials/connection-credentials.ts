import { join } from 'node:path'
import { z } from 'zod'
import { integrationEnvValueSchema, type Integration, type IntegrationEnvValue } from '@solus/contracts/integration-types'
import { oauthTokenSchema, type OAuthToken } from '@solus/contracts/integrations/oauth-protocol'
import { keysIn } from '@solus/contracts/keys'
import { parseUserKey } from '@solus/contracts/user'
import {
  mcpDeliverySchema,
  linearDeliverySchema,
  refKeyOf,
  type CredentialRef,
  type LinearRef,
  type McpDelivery,
  type McpRef,
  type ProviderRef,
  type UploadMaterial,
  type VaultDelivery,
  type VaultProvider,
} from '@solus/contracts/vault'
import { failureError, type SolusCloudApi } from '@solus/client-core/sdk/cloud-api'
import { isApiMode } from '../host/api-mode'
import { machineKind } from '../host/machine-kind'
import { account } from '../host/account'
import { cloudAccountOf, isHostUserKey } from '../host/host-user'
import { createLogger } from '../logger'
import { dataDir } from '../platform/paths'
import { secretStore, type SecretStore } from '../platform/secrets'
import { currentPersonKey } from './acting-scope'
import { accountReads, type AccountReads } from './account-reads'


const log = createLogger('main', 'vault')

export type { CredentialRef }

export type McpCredentialRef = McpRef & { integrationId: string }

export function mcpCredentialRef(integration: Pick<Integration, 'id' | 'slug' | 'url'>): McpCredentialRef {
  return { kind: 'mcp', integrationId: integration.id, slug: integration.slug, serverUrl: integration.url }
}

export const LINEAR_REF: LinearRef = { kind: 'provider', provider: 'linear' }

export class EncryptionUnavailableError extends Error {
  constructor() {
    super('Secure storage is unavailable on this system, so the token cannot be saved safely.')
    this.name = 'EncryptionUnavailableError'
  }
}


export type CredentialLocation = { kind: 'host' } | { kind: 'account'; accountId: string } | { kind: 'none' }


export function isMachineOwner(personKey: string | null): boolean {
  return personKey !== null && !isApiMode() && machineKind() !== 'cloud' && isHostUserKey(personKey)
}

export function credentialLocationOf(personKey: string | null): CredentialLocation {
  if (personKey === null) return isApiMode() ? { kind: 'none' } : { kind: 'host' }
  if (isMachineOwner(personKey)) {
    const accountId = account.accountId()
    return accountId ? { kind: 'account', accountId } : { kind: 'host' }
  }
  const accountId = cloudAccountOf(personKey)
  return accountId ? { kind: 'account', accountId } : { kind: 'none' }
}

export function usesAccountIntegration(): boolean {
  return credentialLocationOf(currentPersonKey()).kind !== 'host'
}


export type AccountCredentialSource = (userId: string, ref: CredentialRef) => Promise<VaultDelivery | null>

let accountCredentialSource: AccountCredentialSource | null = null

export function useAccountCredentialSource(source: AccountCredentialSource | null): void {
  accountCredentialSource = source
}

const RENEWAL_MARGIN_MS = 60_000

export type CloudCredentialRead =
  | { kind: 'ok'; delivery: McpDelivery }
  | { kind: 'not-connected' }
  | { kind: 'reconnect-required' }
  | { kind: 'no-executor' }
  | { kind: 'unreachable' }

export type CloudCredentialUpload =
  | { kind: 'uploaded' }
  | { kind: 'held' }
  | { kind: 'refused' }
  | { kind: 'no-executor' }
  | { kind: 'unreachable' }

export type AccountCredentialRead = CloudCredentialRead | { kind: 'cached'; delivery: McpDelivery }

export type McpCredential =
  | { location: 'host'; token: OAuthToken }
  | { location: 'account'; read: AccountCredentialRead }

const PROVIDER_HOST_KEYS = {
  github: 'github-oauth',
  atlassian: 'atlassian-oauth',
  linear: 'linear-api-key',
} satisfies Record<VaultProvider, string>

function hostKeyOf(ref: ProviderRef): string {
  return PROVIDER_HOST_KEYS[ref.provider]
}

function mcpHostKey(integrationId: string, personKey: string): string {
  return `integration-token-${integrationId}-${Buffer.from(personKey).toString('base64url')}`
}

function envHostKey(integrationId: string, personKey: string): string {
  return mcpHostKey(integrationId, personKey).replace(/^integration-token-/, 'integration-env-')
}

const envValuesSchema = z.array(integrationEnvValueSchema)

function cloudRefOf(ref: ProviderRef | McpRef): CredentialRef {
  return ref.kind === 'mcp' ? { kind: 'mcp', slug: ref.slug, serverUrl: ref.serverUrl } : ref
}

export function readHostCredential<T>(provider: VaultProvider, schema: z.ZodType<T>): T | null {
  const key = PROVIDER_HOST_KEYS[provider]
  return secretStore().loadJson(key, join(dataDir(), `${key}.bin`), schema)
}

export interface VaultDeps {
  onMcpRemoved?: (integrationId: string, personKey: string) => void
  reads?: Pick<AccountReads, 'cloud'>
  secrets?: SecretStore
  now?: () => number
}

export class ConnectionCredentials {
  private readonly cache = new Map<string, McpDelivery>()
  private readonly reading = new Map<string, Promise<CloudCredentialRead>>()
  private readonly refusedDeliveries = new Set<string>()

  constructor(private readonly deps: VaultDeps = {}) {}

  read<T>(personKey: string | null, ref: ProviderRef, schema: z.ZodType<T>): Promise<T | null>
  read(personKey: string | null, ref: McpCredentialRef): Promise<McpCredential | null>
  async read<T>(personKey: string | null, ref: ProviderRef | McpCredentialRef, schema?: z.ZodType<T>): Promise<T | McpCredential | null> {
    if (ref.kind === 'mcp') return this.readMcp(personKey, ref)
    if (!schema) throw new Error('A provider credential is read with its schema.')
    return this.readLogin(personKey, ref, schema)
  }

  save<T>(personKey: string | null, ref: ProviderRef, value: T): void
  save(personKey: string | null, ref: McpCredentialRef, token: OAuthToken): void
  save<T>(personKey: string | null, ref: ProviderRef | McpCredentialRef, value: T | OAuthToken): void {
    if (ref.kind !== 'mcp') {
      if (credentialLocationOf(personKey).kind !== 'host') throw new Error('Manage this connection on the account website.')
      this.saveHost(hostKeyOf(ref), value)
      return
    }
    if (!hasMcpCredentials(personKey)) throw new Error('Only a person who is not a guest connects an MCP server.')
    this.saveHost(mcpHostKey(ref.integrationId, personKey), value)
  }

  remove(personKey: string | null, ref: ProviderRef): void
  remove(personKey: string | null, ref: McpCredentialRef): OAuthToken | null
  remove(personKey: string | null, ref: ProviderRef | McpCredentialRef): OAuthToken | null | void {
    if (ref.kind !== 'mcp') {
      if (credentialLocationOf(personKey).kind !== 'host') throw new Error('Disconnect this account on the account website.')
      this.removeHost(hostKeyOf(ref))
      return
    }
    if (!hasMcpCredentials(personKey)) return null
    this.deps.onMcpRemoved?.(ref.integrationId, personKey)
    this.forget(personKey, ref)
    const key = mcpHostKey(ref.integrationId, personKey)
    const token = this.loadHost(key, oauthTokenSchema)
    this.removeHost(key)
    return token
  }

  move(fromKey: string, toKey: string, integrationIds: string[]): void {
    for (const integrationId of integrationIds) {
      try {
        const token = this.loadHostToChange(mcpHostKey(integrationId, fromKey), oauthTokenSchema)
        if (token && !this.loadHostToChange(mcpHostKey(integrationId, toKey), oauthTokenSchema)) this.saveHost(mcpHostKey(integrationId, toKey), token)
        this.deps.onMcpRemoved?.(integrationId, fromKey)
        this.removeHost(mcpHostKey(integrationId, fromKey))
        const values = this.loadHostToChange(envHostKey(integrationId, fromKey), envValuesSchema)
        if (values && !this.loadHostToChange(envHostKey(integrationId, toKey), envValuesSchema)) this.saveHost(envHostKey(integrationId, toKey), values)
        this.removeHost(envHostKey(integrationId, fromKey))
      } catch (error) {
        log.warn('integration_token_move_failed', { integrationId, error: error instanceof Error ? error.message : String(error) })
      }
    }
  }

  async settleLinked(personKey: string): Promise<void> {
    for (const provider of keysIn(PROVIDER_HOST_KEYS))
      if (provider !== 'linear') this.removeHost(PROVIDER_HOST_KEYS[provider])
    const hostKey = PROVIDER_HOST_KEYS.linear
    const held = this.loadHost(hostKey, linearDeliverySchema)
    if (!held) return
    const result = await this.upload(personKey, LINEAR_REF, { kind: 'key', key: held.key }, null)
    if (result.kind !== 'uploaded' && result.kind !== 'held') {
      log.info('host_key_kept_until_upload', { credential: hostKey, reason: result.kind })
      return
    }
    this.removeHost(hostKey)
    log.info('host_key_moved_to_account', { credential: hostKey, outcome: result.kind })
  }

  forgetPerson(personKey: string, integrationIds: string[]): void {
    for (const key of Object.values(PROVIDER_HOST_KEYS)) this.removeHost(key)
    for (const integrationId of integrationIds) {
      this.deps.onMcpRemoved?.(integrationId, personKey)
      this.removeHost(mcpHostKey(integrationId, personKey))
      this.removeHost(envHostKey(integrationId, personKey))
    }
    this.forgetAll()
  }

  async upload(personKey: string, ref: McpCredentialRef | LinearRef, material: UploadMaterial, label: string | null): Promise<CloudCredentialUpload> {
    const cloud = await this.accountOf(personKey)
    if ('kind' in cloud) return cloud
    const answer = await cloud.createVaultCredential({ body: { ref: cloudRefOf(ref), material, label } })
    if (answer.kind === 'ok') {
      log.info('vault_credential_uploaded', { personKey, kind: ref.kind })
      return { kind: 'uploaded' }
    }
    if (answer.kind === 'problem' && answer.code === 'credential_held') return { kind: 'held' }
    if (answer.kind === 'problem' && answer.code === 'credential_refused') return { kind: 'refused' }
    log.warn('vault_credential_upload_failed', { personKey, kind: ref.kind, error: failureError(answer).message })
    return { kind: 'unreachable' }
  }


  markRefused(personKey: string, ref: McpCredentialRef): void {
    const key = cacheKey(personKey, ref)
    this.cache.delete(key)
    this.refusedDeliveries.add(key)
  }

  forget(personKey: string, ref: McpCredentialRef): void {
    this.cache.delete(cacheKey(personKey, ref))
  }


  saveEnvironment(personKey: string | null, ref: McpCredentialRef, values: IntegrationEnvValue[]): void {
    if (!hasMcpCredentials(personKey)) throw new Error('Only a person who is not a guest connects an MCP server.')
    this.saveHost(envHostKey(ref.integrationId, personKey), envValuesSchema.parse(values))
  }

  readEnvironment(personKey: string | null, ref: McpCredentialRef): IntegrationEnvValue[] | null {
    if (!hasMcpCredentials(personKey)) return null
    return this.loadHost(envHostKey(ref.integrationId, personKey), envValuesSchema)
  }

  removeEnvironment(personKey: string | null, ref: McpCredentialRef): boolean {
    if (!hasMcpCredentials(personKey)) return false
    const key = envHostKey(ref.integrationId, personKey)
    const held = this.loadHost(key, envValuesSchema) !== null
    this.removeHost(key)
    return held
  }

  forgetAll(): void {
    this.cache.clear()
  }


  private async readLogin<T>(personKey: string | null, ref: ProviderRef, schema: z.ZodType<T>): Promise<T | null> {
    const location = credentialLocationOf(personKey)
    if (location.kind === 'none') return null
    if (location.kind === 'host') return this.loadHost(hostKeyOf(ref), schema)
    if (accountCredentialSource) {
      const delivery = await accountCredentialSource(location.accountId, ref)
      return delivery ? schema.parse(delivery) : null
    }
    const cloud = await this.reads().cloud(location.accountId, null)
    if ('refused' in cloud) throw new Error(cloud.message)
    const answer = await cloud.deliverVaultCredential({ path: { credentialKey: refKeyOf(ref) }, body: {} })
    if (answer.kind === 'ok') return schema.parse(answer.value)
    if (answer.kind === 'unreachable') throw new Error(`Solus Cloud is unreachable: ${answer.error.message}`)
    if (answer.kind === 'problem' && answer.status === 404) return null
    if (answer.kind === 'problem' && answer.status === 409) throw new Error('Your account connection needs you to sign in again. Open Connections on the account website.')
    throw new Error('Your account connection is unavailable. Open Connections on the account website.')
  }


  readHostMcp(integrationId: string, personKey: string): OAuthToken | null {
    if (!hasMcpCredentials(personKey) || credentialLocationOf(personKey).kind === 'none') return null
    return this.loadHost(mcpHostKey(integrationId, personKey), oauthTokenSchema)
  }

  private async readMcp(personKey: string | null, ref: McpCredentialRef): Promise<McpCredential | null> {
    if (!hasMcpCredentials(personKey)) return null
    const location = credentialLocationOf(personKey)
    if (location.kind === 'none') return null
    const token = this.loadHost(mcpHostKey(ref.integrationId, personKey), oauthTokenSchema)
    if (token) return { location: 'host', token }
    if (location.kind === 'host') return null
    const read = await this.readAccountMcp(personKey, { kind: 'mcp', slug: ref.slug, serverUrl: ref.serverUrl })
    if (read.kind === 'unreachable') {
      const cached = this.cache.get(cacheKey(personKey, ref))
      if (cached && this.lifetimeOf(cached) > 0) return { location: 'account', read: { kind: 'cached', delivery: cached } }
    }
    return { location: 'account', read }
  }

  private readAccountMcp(personKey: string, ref: McpRef): Promise<CloudCredentialRead> {
    const key = cacheKey(personKey, ref)
    const cached = this.cache.get(key)
    if (cached && this.lifetimeOf(cached) > RENEWAL_MARGIN_MS) {
      return Promise.resolve({ kind: 'ok', delivery: cached })
    }
    const pending = this.reading.get(key)
    if (pending) return pending
    const read = this.fetchDelivery(personKey, ref).finally(() => this.reading.delete(key))
    this.reading.set(key, read)
    return read
  }

  private async fetchDelivery(personKey: string, ref: McpRef): Promise<CloudCredentialRead> {
    const key = cacheKey(personKey, ref)
    const refresh = this.refusedDeliveries.delete(key)
    const cloud = await this.accountOf(personKey)
    if ('kind' in cloud) {
      if (refresh) this.refusedDeliveries.add(key)
      return cloud
    }
    const answer = await cloud.deliverVaultCredential({ path: { credentialKey: refKeyOf(ref) }, body: { refresh } })
    if (answer.kind === 'ok') {
      const delivery = mcpDeliverySchema.safeParse(answer.value)
      if (delivery.success) {
        this.cache.set(key, delivery.data)
        return { kind: 'ok', delivery: delivery.data }
      }
      log.warn('integration_credential_unreadable', { personKey })
      return { kind: 'unreachable' }
    }
    if (answer.kind === 'problem' && (answer.status === 404 || answer.status === 409)) {
      this.cache.delete(key)
      return { kind: answer.status === 404 ? 'not-connected' : 'reconnect-required' }
    }
    if (refresh && answer.kind === 'unreachable') this.refusedDeliveries.add(key)
    log.warn('integration_credential_read_failed', { personKey, error: failureError(answer).message })
    return { kind: 'unreachable' }
  }

  private async accountOf(personKey: string): Promise<SolusCloudApi | { kind: 'no-executor' } | { kind: 'unreachable' }> {
    const location = credentialLocationOf(personKey)
    if (location.kind !== 'account') return { kind: 'no-executor' }
    const cloud = await this.reads().cloud(location.accountId, null)
    if (!('refused' in cloud)) return cloud
    if (cloud.refused !== 'UNREACHABLE') return { kind: 'no-executor' }
    log.warn('vault_cloud_unreachable', { error: cloud.message })
    return { kind: 'unreachable' }
  }

  private lifetimeOf({ expiresAt }: McpDelivery): number {
    return expiresAt === null ? Number.POSITIVE_INFINITY : Date.parse(expiresAt) - this.now()
  }


  private secrets(): SecretStore {
    return this.deps.secrets ?? secretStore()
  }

  private reads(): Pick<AccountReads, 'cloud'> {
    return this.deps.reads ?? accountReads()
  }

  private now(): number {
    return (this.deps.now ?? Date.now)()
  }

  private loadHost<T>(key: string, schema: z.ZodType<T>): T | null {
    return this.secrets().loadJson(key, join(dataDir(), `${key}.bin`), schema)
  }

  private loadHostToChange<T>(key: string, schema: z.ZodType<T>): T | null {
    return this.secrets().loadJsonToChange(key, join(dataDir(), `${key}.bin`), schema)
  }

  private saveHost<T>(key: string, value: T): void {
    const store = this.secrets()
    if (!store.canSave()) throw new EncryptionUnavailableError()
    store.saveJson(key, join(dataDir(), `${key}.bin`), value)
  }

  private removeHost(key: string): void {
    try {
      this.secrets().remove(key, join(dataDir(), `${key}.bin`))
    } catch (error) {
      log.warn('vault_secret_remove_failed', { error: error instanceof Error ? error.message : String(error) })
    }
  }
}

function hasMcpCredentials(personKey: string | null): personKey is string {
  return personKey !== null && parseUserKey(personKey).kind !== 'guest'
}

function cacheKey(personKey: string, ref: Pick<McpRef, 'slug'>): string {
  return `${personKey}\u0000${ref.slug}`
}


let installed: ConnectionCredentials | null = null

export function useConnectionCredentials(next: ConnectionCredentials | null): void {
  installed = next
}

export function connectionCredentials(): ConnectionCredentials {
  installed ??= new ConnectionCredentials()
  return installed
}
