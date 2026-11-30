import { enforce, hostPolicies } from '../../host/policy/host-policy-store'
import { createHash, randomUUID } from 'node:crypto'
import {
  SECRET_SCHEMES,
  WEBHOOK_DEFAULT_ADDRESSES,
  WEBHOOK_RECEIVER_PREFIX,
  webhookCreateInputSchema,
  webhookUpdateInputSchema,
  type Webhook,
  type WebhookAction,
  type WebhookCreateInput,
  type WebhookReach,
  type WebhookUpdateInput,
  type WebhookUrl,
  type WebhookVerification,
  type WebhookVerificationInput,
  type WebhookWithUrl,
} from '@solus/contracts/webhooks'
import type { Attribution } from '@solus/contracts/user'
import { HOST_ADDRESS_REACH, HOST_ADDRESS_SOURCES, type HostAddress, type HostAddressSource } from '@solus/contracts/host-addresses'
import { createLogger } from '../../logger'
import { creatorKeyOf } from '../../data/automations/automations-store'
import {
  addLostRequests,
  deleteWebhook,
  deliveryStats,
  insertWebhook,
  listWebhooks,
  loadWebhook,
  saveWebhook,
  type WebhookRecord,
} from '../../data/webhooks/webhook-store'
import {
  newWebhookToken,
  readWebhookSecrets,
  removeWebhookSecrets,
  writeWebhookSecrets,
  type WebhookSecrets,
} from '../../data/webhooks/webhook-secrets'
import { hostUserKey } from '../../host/host-user'
import { decodeStandardWebhooksSecret, publicKeyOf } from './verification'
import { emitWebhookChanged } from './webhook-events'

const log = createLogger('webhooks', 'webhook-service.ts')

/**
 * The webhooks of one host as people and agents change them (docs/plans/webhooks.md
 * §2.2, §3.6, §3.7, §5): the store, the secret store, and the URL the host gives.
 * A list never gives the token; create, rotate, and the owner's read give it.
 */

/** The Solus Cloud forwarder: the origin the host is registered with, and the host's ID there. */
export interface CloudForwarder {
  origin: string
  hostId: string
}

/** What a webhook's URLs are made from (docs/webhooks.md): the host's addresses (`HostAddresses`), and the Solus Cloud forwarder. */
export interface WebhookAddressFacts {
  list(): Promise<HostAddress[]>
  /** Null while the host is not registered, or the forwarder does not serve it. */
  cloudForwarder(): CloudForwarder | null
}

export interface WebhookServiceDeps {
  addresses: WebhookAddressFacts
  isPausedByAdmin(webhookId: string): boolean
  /**
   * Why the webhook's actions may not start organization work from this host, or null
   * (plan §2.7, §3.7): `unattendedOrganizationRefusal` of `turn-organization.ts`.
   */
  organizationRefusal(organizationId: string, work: { unverified: boolean }): string | null
  /** A one-use `secretRef` from `request_secret` (plan §3.6), for the session that asked; null when it is not valid. */
  takeSecretRef?(secretRef: string, sessionId: string | null): string | null
  /** A webhook was deleted, with its last view: the organization mirror sends its removal (plan §2.7). */
  onDeleted?(webhook: Webhook): void
}

export class WebhookInputError extends Error {}

/** A URL for each host address, in `HOST_ADDRESS_SOURCES` order; null where the host does not have the address now. */
export function webhookUrls(webhookId: string, token: string, addresses: readonly HostAddress[], forwarder: CloudForwarder | null): WebhookUrl[] {
  const path = `${WEBHOOK_RECEIVER_PREFIX}${webhookId}/${token}`
  return HOST_ADDRESS_SOURCES.map((source): WebhookUrl => {
    const reach = HOST_ADDRESS_REACH[source]
    if (source === 'solus') {
      // The Cloud URL keeps the token in the query: Cloudflare's logs record the path and redact the query.
      // The forwarder still sends the token to the receiver in the path.
      const origin = forwarder?.origin.replace(/\/+$/, '')
      return { source, reach, url: forwarder ? `${origin}${WEBHOOK_RECEIVER_PREFIX}${forwarder.hostId}/${webhookId}?t=${encodeURIComponent(token)}` : null }
    }
    const address = addresses.find((candidate) => candidate.source === source)
    return { source, reach, url: address ? `${address.origin}${path}` : null }
  })
}

/** The URLs that work now: at an address the webhook takes and the host has. */
function workingUrls(urls: readonly WebhookUrl[], taken: readonly HostAddressSource[]): (WebhookUrl & { url: string })[] {
  return urls.filter((url): url is WebhookUrl & { url: string } => url.url !== null && taken.includes(url.source))
}

/** The widest reach of the URLs that work now; `urls` is in reach order. */
export function webhookReach(urls: readonly WebhookUrl[], taken: readonly HostAddressSource[]): WebhookReach {
  return workingUrls(urls, taken)[0]?.reach ?? 'none'
}

function urlHash(url: string): string {
  return createHash('sha256').update(url).digest('hex')
}

/** The verification secret's bytes, as the secret store keeps them: base64. */
function secretBytes(verification: WebhookVerificationInput, secret: string): string {
  if (verification.scheme === 'standard_webhooks') return decodeStandardWebhooksSecret(secret).toString('base64')
  return Buffer.from(secret, verification.secretEncoding === 'base64' ? 'base64' : 'utf8').toString('base64')
}

/** The stored settings: the input without its secret fields. */
function storedVerification(input: WebhookVerificationInput): WebhookVerification {
  const { secret: _secret, secretRef: _secretRef, secretEncoding: _encoding, ...verification } = input
  return verification
}

function assertActions(actions: WebhookAction[]): void {
  const ids = new Set<string>()
  for (const action of actions) {
    if (ids.has(action.id)) throw new WebhookInputError(`Two actions have the ID "${action.id}". Give each action its own ID.`)
    ids.add(action.id)
    // An app call has no prompt: the request itself is the mutation's input.
    if (action.type !== 'call_app' && !action.template.trim()) throw new WebhookInputError(`Action "${action.id}" has no template.`)
  }
}

export function createWebhookService(deps: WebhookServiceDeps) {
  /** The secret a create or an update gives: the value, or the value behind a one-use `secretRef`. */
  function givenSecret(input: WebhookVerificationInput, sessionId: string | null): string | null {
    if (input.secret) return input.secret
    if (!input.secretRef) return null
    const value = deps.takeSecretRef?.(input.secretRef, sessionId) ?? null
    if (value === null) throw new WebhookInputError('The secretRef is not valid. It works once, only in the session that asked, for 15 minutes. Ask for the secret again with request_secret.')
    return value
  }

  function assertVerification(input: WebhookVerificationInput, organizationId: string, hasSecret: boolean): void {
    if (SECRET_SCHEMES.includes(input.scheme) && !hasSecret) throw new WebhookInputError(`The ${input.scheme} scheme needs a secret.`)
    if (input.scheme === 'public_key') {
      try {
        publicKeyOf(input.algorithm, input.publicKey)
      } catch {
        throw new WebhookInputError('The public key is not valid. Give a PEM key, or the raw key in hex or base64.')
      }
    }
  }

  /** An enabled webhook of an organization must be work the organization lets start here. A paused one may be saved. */
  function assertAdmitted(record: Pick<WebhookRecord, 'organizationId' | 'enabled' | 'verification' | 'actions'>): void {
    if (!record.enabled) return
    const refusal = deps.organizationRefusal(record.organizationId, { unverified: record.verification.scheme === 'none' })
    if (refusal) throw new WebhookInputError(refusal)
    for (const action of record.actions) {
      if (action.type !== 'start_session') continue
      try {
        enforce(hostPolicies().forWork(record.organizationId).selectionDenial(action.agentProvider, action.modelId))
      } catch (error) {
        throw new WebhookInputError(error instanceof Error ? error.message : String(error))
      }
    }
  }

  async function view(record: WebhookRecord, now = Date.now()): Promise<Webhook> {
    return (await views([record], now))[0]
  }

  /** The URLs of one webhook at the host's addresses now. */
  async function urlsOf(webhookId: string, token: string): Promise<WebhookUrl[]> {
    return webhookUrls(webhookId, token, await deps.addresses.list(), deps.addresses.cloudForwarder())
  }

  async function views(records: WebhookRecord[], now = Date.now()): Promise<Webhook[]> {
    const [stats, addresses] = await Promise.all([deliveryStats(records.map((record) => record.id), now), deps.addresses.list()])
    const forwarder = deps.addresses.cloudForwarder()
    return records.map((record) => {
      const secrets = readWebhookSecrets(record.id)
      const urls = secrets ? webhookUrls(record.id, secrets.token, addresses, forwarder) : []
      const working = workingUrls(urls, record.addresses)
      const stat = stats.get(record.id)
      return {
        id: record.id,
        organizationId: record.organizationId,
        name: record.name,
        enabled: record.enabled,
        pausedByAdmin: deps.isPausedByAdmin(record.id),
        project: record.project,
        verification: record.verification,
        replayKey: record.replayKey,
        actions: record.actions,
        addresses: record.addresses,
        reach: webhookReach(urls, record.addresses),
        urlChanged: record.copiedUrlHash !== null && !working.some((url) => urlHash(url.url) === record.copiedUrlHash),
        lostCount: record.lostCount,
        lostAt: record.lostAt,
        lastDelivery: stat?.lastDelivery ?? null,
        deliveries24h: stat?.deliveries24h ?? 0,
        createdBy: record.createdBy,
        ownerKey: record.ownerKey,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
      }
    })
  }

  async function withUrls(webhook: Webhook, secrets: WebhookSecrets): Promise<WebhookWithUrl> {
    return { ...webhook, urls: await urlsOf(webhook.id, secrets.token) }
  }

  async function announce(record: WebhookRecord): Promise<Webhook> {
    const webhook = await view(record)
    emitWebhookChanged({ kind: 'saved', webhook })
    return webhook
  }

  return {
    views,

    async list(where?: Parameters<typeof listWebhooks>[0]): Promise<Webhook[]> {
      return views(await listWebhooks(where))
    },

    async read(id: string): Promise<Webhook | null> {
      const record = await loadWebhook(id)
      return record ? view(record) : null
    },

    /** The owner's read: with the URL and its token. */
    async readWithUrl(id: string): Promise<WebhookWithUrl | null> {
      const record = await loadWebhook(id)
      const secrets = record ? readWebhookSecrets(id) : null
      return record && secrets ? withUrls(await view(record), secrets) : null
    },

    async create(rawInput: WebhookCreateInput, createdBy: Attribution, organizationId: string, sessionId: string | null = null): Promise<WebhookWithUrl> {
      const input = webhookCreateInputSchema.parse(rawInput)
      assertActions(input.actions)
      const secret = givenSecret(input.verification, sessionId)
      const organization = input.organizationId ?? organizationId
      assertVerification(input.verification, organization, secret !== null)
      const now = Date.now()
      const record: WebhookRecord = {
        id: randomUUID(),
        organizationId: organization,
        ownerKey: await creatorKeyOf(createdBy) ?? hostUserKey(),
        name: input.name,
        enabled: input.enabled ?? true,
        project: input.project ?? null,
        verification: storedVerification(input.verification),
        replayKey: input.replayKey ?? null,
        actions: input.actions,
        addresses: input.addresses ?? [...WEBHOOK_DEFAULT_ADDRESSES],
        createdBy,
        copiedUrlHash: null,
        lostCount: 0,
        lostAt: null,
        createdAt: now,
        updatedAt: now,
      }
      assertAdmitted(record)
      const secrets: WebhookSecrets = { token: newWebhookToken() }
      if (secret) secrets.secret = secretBytes(input.verification, secret)
      writeWebhookSecrets(record.id, secrets)
      try {
        await insertWebhook(record)
      } catch (err) {
        removeWebhookSecrets(record.id)
        throw err
      }
      log.info('webhook_created', { webhookId: record.id, scheme: record.verification.scheme, actions: record.actions.length })
      return withUrls(await announce(record), secrets)
    },

    async update(id: string, rawPatch: WebhookUpdateInput, sessionId: string | null = null): Promise<Webhook | null> {
      const patch = webhookUpdateInputSchema.parse(rawPatch)
      const record = await loadWebhook(id)
      const secrets = record ? readWebhookSecrets(id) : null
      if (!record || !secrets) return null
      if (patch.actions) {
        assertActions(patch.actions)
        record.actions = patch.actions
      }
      let secretsChanged = false
      if (patch.verification) {
        const given = givenSecret(patch.verification, sessionId)
        // A verification without a secret keeps the stored one only for the same scheme.
        const keepsSecret = given === null && patch.verification.scheme === record.verification.scheme && !!secrets.secret
        assertVerification(patch.verification, record.organizationId, given !== null || keepsSecret)
        record.verification = storedVerification(patch.verification)
        if (given) secrets.secret = secretBytes(patch.verification, given)
        else if (!keepsSecret) delete secrets.secret
        secretsChanged = true
      }
      if (patch.name !== undefined) record.name = patch.name
      if (patch.project !== undefined) record.project = patch.project
      if (patch.enabled !== undefined) record.enabled = patch.enabled
      if (patch.addresses !== undefined) record.addresses = patch.addresses
      // Checked on the saved result, before anything is written.
      assertAdmitted(record)
      if (secretsChanged) writeWebhookSecrets(id, secrets)
      if (patch.replayKey !== undefined) record.replayKey = patch.replayKey
      if (patch.copiedUrl !== undefined) {
        const copied = workingUrls(await urlsOf(id, secrets.token), record.addresses).find((url) => url.url === patch.copiedUrl)
        if (copied) record.copiedUrlHash = urlHash(copied.url)
      }
      record.updatedAt = Date.now()
      await saveWebhook(record)
      log.info('webhook_updated', { webhookId: id, enabled: record.enabled })
      return announce(record)
    },

    /** A new token: the old URL stops working at once. */
    async rotate(id: string): Promise<WebhookWithUrl | null> {
      const record = await loadWebhook(id)
      const secrets = record ? readWebhookSecrets(id) : null
      if (!record || !secrets) return null
      secrets.token = newWebhookToken()
      writeWebhookSecrets(id, secrets)
      record.copiedUrlHash = null
      record.updatedAt = Date.now()
      await saveWebhook(record)
      log.info('webhook_rotated', { webhookId: id })
      return withUrls(await announce(record), secrets)
    },

    /** Tells clients that a webhook changed outside an edit: an admin pause, or lost requests. */
    async announce(id: string): Promise<void> {
      const record = await loadWebhook(id)
      if (record) await announce(record)
    },

    /** Adds the forwarder's lost counts from one drain (plan §2.3). */
    async recordLost(lost: { webhookId: string; count: number }[], at = Date.now()): Promise<void> {
      for (const entry of lost) {
        if (entry.count > 0 && await addLostRequests(entry.webhookId, entry.count, at)) {
          log.info('webhook_requests_lost', { webhookId: entry.webhookId, count: entry.count })
          await this.announce(entry.webhookId)
        }
      }
    },

    async delete(id: string): Promise<boolean> {
      const record = await loadWebhook(id)
      const last = record ? await view(record) : null
      const deleted = await deleteWebhook(id)
      removeWebhookSecrets(id)
      if (deleted) {
        if (last) deps.onDeleted?.(last)
        emitWebhookChanged({ kind: 'deleted', webhookId: id })
        log.info('webhook_deleted', { webhookId: id })
      }
      return deleted
    },
  }
}

export type WebhookService = ReturnType<typeof createWebhookService>
