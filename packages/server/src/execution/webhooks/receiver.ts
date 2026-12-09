import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import {
  WEBHOOK_DELIVERIES_PER_MINUTE,
  WEBHOOK_ID_PATTERN,
  WEBHOOK_TOKEN_PATTERN,
  WEBHOOK_MAX_BODY_BYTES,
  type WebhookAnswerOutcome,
  type WebhookDeliveryOutcome,
  type WebhookVerificationFailure,
} from '@solus/contracts/webhooks'
import type { HostAddressSource } from '@solus/contracts/host-addresses'
import { createLogger } from '../../logger'
import { LOCAL_ORGANIZATION_ID } from '../../host/machine-kind'
import type { FetchLike } from '../../admission/access-tokens'
import { afterDatabaseCommit, getDatabase } from '../../db/database'
import { claimWebhookKey } from '../../data/receipts/operation-receipts'
import { insertDelivery, loadWebhook, type NewDelivery, type WebhookRecord } from '../../data/webhooks/webhook-store'
import { readWebhookSecrets, verificationSecretOf } from '../../data/webhooks/webhook-secrets'
import { readDeliveryProof, type ProvenDelivery } from './delivery-proof'
import { renderKey, requestData, storedRequest, type WebhookRequestData } from './request-data'
import { verifyRequest } from './verification'
import { emitWebhookDelivery } from './webhook-events'

const log = createLogger('webhooks', 'receiver.ts')


export interface ReceiverRequest {
  method: string
  via: HostAddressSource | 'self'
  webhookId: string
  token: string
  headers: Iterable<[string, string]>
  query: Iterable<[string, string]>
  body: Buffer
}

export interface ReceiverAnswer {
  status: 202 | 401 | 403 | 404 | 405 | 409 | 413 | 429
  outcome: WebhookAnswerOutcome
  body: { deliveryId?: string; error?: string }
}

export interface AcceptedDelivery {
  webhook: WebhookRecord
  deliveryId: string
  data: WebhookRequestData
}

export interface WebhookReceiverDeps {
  hostId(): string | null
  forwarderSecret(): Buffer | null
  isPausedByAdmin(webhookId: string): boolean
  organizationRefusal(organizationId: string, work: { unverified: boolean }): string | null
  freshStanding?(): Promise<void>
  runDelivery(delivery: AcceptedDelivery): Promise<void>
  now?: () => number
  fetchImpl?: FetchLike
}

const ALLOWED_METHODS = new Set(['POST', 'PUT', 'PATCH'])

export function takesRequestVia(addresses: readonly HostAddressSource[], via: HostAddressSource | 'self'): boolean {
  if (via === 'self') return true
  return addresses.includes(via) || (via === 'tailscale-serve' && addresses.includes('tailscale-funnel'))
}

function answer(status: ReceiverAnswer['status'], outcome: WebhookAnswerOutcome, body: ReceiverAnswer['body'] = {}): ReceiverAnswer {
  return { status, outcome, body }
}

function tokenMatches(presented: string, stored: string): boolean {
  const a = createHash('sha256').update(presented).digest()
  const b = createHash('sha256').update(stored).digest()
  return timingSafeEqual(a, b)
}

export function createWebhookReceiver(deps: WebhookReceiverDeps) {
  const windows = new Map<string, { count: number; resetAt: number }>()
  const allow = (webhookId: string, at: number): boolean => {
    const window = windows.get(webhookId)
    if (!window || window.resetAt <= at) {
      windows.set(webhookId, { count: 1, resetAt: at + 60_000 })
      return true
    }
    window.count += 1
    return window.count <= WEBHOOK_DELIVERIES_PER_MINUTE
  }
  const now = deps.now ?? Date.now

  async function logRefused(webhook: WebhookRecord, proven: ProvenDelivery, arrivedAt: number, data: WebhookRequestData, outcome: WebhookDeliveryOutcome, reason: string, failure: WebhookVerificationFailure | null = null): Promise<string> {
    const delivery: NewDelivery = {
      id: randomUUID(),
      webhookId: webhook.id,
      receivedAt: proven.receivedAt,
      arrivedAt,
      source: proven.source,
      outcome,
      reason,
      replayOf: null,
      request: storedRequest(data),
      verificationFailure: failure,
      actions: [],
    }
    await insertDelivery(delivery)
    await afterDatabaseCommit(async () => {
      emitWebhookDelivery({ id: delivery.id, webhookId: webhook.id, receivedAt: delivery.receivedAt, arrivedAt, source: delivery.source, outcome, reason, replayOf: null })
      log.info('webhook_delivery_refused', { webhookId: webhook.id, deliveryId: delivery.id, outcome, step: failure?.step ?? null })
    })
    return delivery.id
  }

  async function receive(request: ReceiverRequest): Promise<ReceiverAnswer> {
    const arrivedAt = now()
    if (!ALLOWED_METHODS.has(request.method)) return answer(405, 'method_not_allowed', { error: 'Use POST, PUT, or PATCH.' })
    if (request.body.length > WEBHOOK_MAX_BODY_BYTES) return answer(413, 'too_large', { error: 'The body is larger than 1 MiB.' })

    if (!WEBHOOK_ID_PATTERN.test(request.webhookId) || !WEBHOOK_TOKEN_PATTERN.test(request.token)) return answer(404, 'not_found', { error: 'not found' })
    const webhook = await loadWebhook(request.webhookId)
    const stored = webhook ? readWebhookSecrets(webhook.id) : null
    if (!webhook || !stored || !tokenMatches(request.token, stored.token)) return answer(404, 'not_found', { error: 'not found' })

    if (!allow(webhook.id, arrivedAt)) return answer(429, 'rate_limited', { error: 'Too many deliveries. Try again in a minute.' })

    const data = requestData(request.method, request.headers, request.query, request.body)
    const proven = readDeliveryProof({ headers: data.headers, hostId: deps.hostId(), webhookId: webhook.id, arrivedAt, forwarderSecret: deps.forwarderSecret() })
    const via = proven.source === 'direct' ? request.via : 'solus'
    if (!takesRequestVia(webhook.addresses, via)) {
      log.info('webhook_address_refused', { webhookId: webhook.id, via })
      return answer(404, 'not_found', { error: 'not found' })
    }
    const verified = await verifyRequest(webhook.verification, data, { secret: verificationSecretOf(stored), now: proven.receivedAt, fetchImpl: deps.fetchImpl })
    if (!verified.ok) {
      await logRefused(webhook, proven, arrivedAt, data, 'unverified', 'Verification failed.', verified.failure)
      return answer(401, 'unverified', { error: 'Verification failed.' })
    }

    if (webhook.organizationId !== LOCAL_ORGANIZATION_ID) await deps.freshStanding?.()
    const refusal = deps.organizationRefusal(webhook.organizationId, { unverified: webhook.verification.scheme === 'none' })
    if (refusal) {
      await logRefused(webhook, proven, arrivedAt, data, 'not_allowed', refusal)
      return answer(403, 'not_allowed', { error: refusal })
    }
    const pausedByAdmin = deps.isPausedByAdmin(webhook.id)
    if (!webhook.enabled || pausedByAdmin) {
      await logRefused(webhook, proven, arrivedAt, data, 'paused', pausedByAdmin ? 'Paused by an organization admin.' : 'Paused.')
      return answer(409, 'paused', { error: 'This webhook is paused.' })
    }

    const replayKey = webhook.replayKey ? renderKey(webhook.replayKey, data) : null
    const decision = await getDatabase().transaction(async (tx) => {
      if (proven.deliveryId && !(await claimWebhookKey(tx, webhook.id, 'delivery', proven.deliveryId, arrivedAt))) {
        return { outcome: 'duplicate' as const, deliveryId: await logRefused(webhook, proven, arrivedAt, data, 'duplicate', 'This delivery ID came before.') }
      }
      if (replayKey !== null && !(await claimWebhookKey(tx, webhook.id, 'replay', replayKey, arrivedAt))) {
        return { outcome: 'duplicate' as const, deliveryId: await logRefused(webhook, proven, arrivedAt, data, 'duplicate', 'This replay key came before.') }
      }

      const deliveryId = randomUUID()
      await insertDelivery({
        id: deliveryId,
        webhookId: webhook.id,
        receivedAt: proven.receivedAt,
        arrivedAt,
        source: proven.source,
        outcome: 'pending',
        reason: null,
        replayOf: null,
        request: storedRequest(data),
        verificationFailure: null,
        actions: [],
      }, tx)
      await afterDatabaseCommit(async () => {
        emitWebhookDelivery({ id: deliveryId, webhookId: webhook.id, receivedAt: proven.receivedAt, arrivedAt, source: proven.source, outcome: 'pending', reason: null, replayOf: null })
        log.info('webhook_delivery_accepted', { webhookId: webhook.id, deliveryId, source: proven.source })
        setImmediate(() => void deps.runDelivery({ webhook, deliveryId, data }))
      })
      return { outcome: 'accepted' as const, deliveryId }
    })
    return answer(202, decision.outcome, { deliveryId: decision.deliveryId })
  }

  return { receive }
}

export type WebhookReceiver = ReturnType<typeof createWebhookReceiver>
