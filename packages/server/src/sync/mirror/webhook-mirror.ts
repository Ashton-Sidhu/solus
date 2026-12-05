import { basename } from 'node:path'
import type { WebhookAction, WebhookDelivery, WebhookReach } from '@solus/contracts/webhooks'
import type { WebhookAdminDeliverySummary, WebhookAdminMirrorPayload, WebhookAdminRecord } from '@solus/contracts/webhook-admin'
import { LOCAL_ORGANIZATION_ID } from '../../host/machine-kind'
import { cloudAccountOf } from '../../host/host-user'
import { createLogger } from '../../logger'
import { appendDelivery, deliveryActorOf, kindSupported } from '../delivery-queue'

const log = createLogger('webhooks', 'webhook-mirror.ts')


export interface MirroredWebhook {
  id: string
  organizationId: string
  ownerKey: string
  name: string
  project: string | null
  reach: WebhookReach
  enabled: boolean
  actions: Pick<WebhookAction, 'type'>[]
  updatedAt: number
}

function queue(webhook: MirroredWebhook, key: string, payload: WebhookAdminMirrorPayload, registered: boolean): void {
  if (!registered || webhook.organizationId === LOCAL_ORGANIZATION_ID) return
  if (!kindSupported(webhook.organizationId, 'webhooks')) return
  appendDelivery({ organizationId: webhook.organizationId, actorUserId: deliveryActorOf(webhook.ownerKey) }, 'webhooks', [{ key, payload }])
}

export function mirrorWebhook(webhook: MirroredWebhook, options: { deleted?: boolean; registered: boolean; now?: number }): void {
  const ownerUserId = cloudAccountOf(webhook.ownerKey)
  if (!ownerUserId) {
    if (webhook.organizationId !== LOCAL_ORGANIZATION_ID) log.warn('webhook_mirror_owner_unknown', { webhookId: webhook.id })
    return
  }
  const record: WebhookAdminRecord = {
    webhookId: webhook.id,
    name: webhook.name.slice(0, 200),
    ownerUserId,
    projectName: webhook.project ? basename(webhook.project).slice(0, 200) : null,
    reach: webhook.reach,
    state: webhook.enabled ? 'active' : 'paused',
    actionTypes: webhook.actions.map((action) => action.type).slice(0, 10),
    changedAt: options.deleted ? Math.max(options.now ?? Date.now(), webhook.updatedAt) : webhook.updatedAt,
  }
  if (options.deleted) record.deleted = true
  queue(webhook, `webhook:${webhook.id}`, { webhooks: [record] }, options.registered)
}

export function mirrorWebhookDelivery(webhook: MirroredWebhook, delivery: WebhookDelivery, options: { registered: boolean }): void {
  const summary: WebhookAdminDeliverySummary = {
    webhookId: webhook.id,
    deliveryId: delivery.id,
    receivedAt: delivery.receivedAt,
    outcome: delivery.outcome,
    actionStatuses: delivery.actions.map((action) => action.status).slice(0, 10),
  }
  queue(webhook, `delivery:${delivery.id}`, { deliveries: [summary] }, options.registered)
}
