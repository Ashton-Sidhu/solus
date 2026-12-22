import {
  hostWebhookSettingsPatchSchema,
  webhookDryRunRequestSchema,
  type HostWebhookSettings,
  type WebhookDryRunResult,
} from '@solus/contracts/webhooks'
import { pastedSecretValueSchema } from '@solus/contracts/pasted-secrets'
import type { RpcMethod } from '@solus/contracts/rpc'
import type { HandlerCtx, SolusServer } from '../server'
import { organizationForNew } from '../../admission/principal'
import { attributionOf, ownerKeyOf } from '../../admission/actor'
import { roleOf } from '../../admission/access'
import { RpcAccessError } from '../../admission/access-policy'
import { listDeliveries, loadWebhook, readDelivery, visibleWebhook } from '../../data/webhooks/webhook-store'
import { readWebhookSecrets, verificationSecretOf } from '../../data/webhooks/webhook-secrets'
import { requestData } from '../../execution/webhooks/request-data'
import { verifyRequest } from '../../execution/webhooks/verification'
import type { WebhookActionRunner } from '../../execution/webhooks/action-runner'
import type { WebhookReceiver } from '../../execution/webhooks/receiver'
import { sendTestDelivery } from '../../execution/webhooks/test-delivery'
import type { WebhookService } from '../../execution/webhooks/webhook-service'
import { answerSecretRequest, savePastedSecret } from '../../execution/sessions/secret-requests'
import { assertMachineOwner } from './vault-handlers'

export interface WebhookLinkSettings {
  linked(): boolean
  holdWhileOffline(): boolean | null
  setHoldWhileOffline(hold: boolean): Promise<void>
}

export interface WebhookHandlerDeps {
  webhooks: WebhookService
  actions: WebhookActionRunner
  receiver: WebhookReceiver
  link: WebhookLinkSettings
}

export function registerWebhookHandlers(server: SolusServer, deps: WebhookHandlerDeps): void {
  const { webhooks, actions, receiver, link } = deps

  function hostSettings(): HostWebhookSettings {
    return { holdWhileOffline: link.holdWhileOffline(), linked: link.linked() }
  }

  server.register('webhookList', async (_args, ctx) =>
    webhooks.list(visibleWebhook(ctx.actor)))

  const hiddenWebhook = (method: RpcMethod, ctx: HandlerCtx) =>
    new RpcAccessError(method, ctx.principal.kind, 'This webhook is not shared with you')

  const assertReadable = async (method: RpcMethod, ctx: HandlerCtx, id: string): Promise<void> => {
    if (!await loadWebhook(id, undefined, visibleWebhook(ctx.actor))) throw hiddenWebhook(method, ctx)
  }

  server.register('webhookRead', async ([id], ctx) => {
    const webhook = await webhooks.read(ctx.actor, id)
    if (!webhook) throw hiddenWebhook('webhookRead', ctx)
    return ownerKeyOf(ctx.actor) === webhook.ownerKey ? webhooks.readWithUrl(id) : webhook
  })

  server.register('webhookCreate', async ([input], ctx) =>
    webhooks.create(input, attributionOf(ctx.actor), organizationForNew(ctx.principal)))

  server.register('webhookUpdate', async ([id, patch]) => webhooks.update(id, patch))

  server.register('webhookDelete', async ([id]) => webhooks.delete(id))

  server.register('webhookRotate', async ([id]) => webhooks.rotate(id))

  server.register('webhookListDeliveries', async ([id, query], ctx) => {
    const deliveries = await listDeliveries(ctx.actor, id, query ?? {})
    if (!deliveries.length) await assertReadable('webhookListDeliveries', ctx, id)
    return deliveries
  })

  server.register('webhookReadDelivery', async ([id, deliveryId], ctx) => {
    const delivery = await readDelivery(ctx.actor, deliveryId)
    if (delivery?.webhookId === id) return delivery
    await assertReadable('webhookReadDelivery', ctx, id)
    return null
  })

  server.register('webhookReplay', async ([id, deliveryId, actionId], ctx) => {
    const webhook = await loadWebhook(id)
    if (!webhook) throw new Error('That webhook does not exist.')
    return actions.replay(ctx.actor, webhook, deliveryId, actionId)
  })

  server.register('webhookSendTest', async ([id], ctx) => {
    const webhook = await loadWebhook(id)
    if (!webhook) throw new Error('That webhook does not exist.')
    return sendTestDelivery(ctx.actor, receiver, webhook)
  })

  server.register('webhookDryRun', async ([rawRequest], ctx): Promise<WebhookDryRunResult> => {
    const request = webhookDryRunRequestSchema.parse(rawRequest)
    const { sample } = request
    const data = requestData(sample.method, sample.headers, sample.query, Buffer.from(sample.body, 'utf8'))
    let verification: WebhookDryRunResult['verification'] = null
    if (request.webhookId && sample.verify) {
      const webhook = await loadWebhook(request.webhookId)
      const role = webhook ? roleOf(ctx.actor, { kind: 'webhook', id: webhook.id, ownerKey: webhook.ownerKey, organizationId: webhook.organizationId, acl: [] }) : 'none'
      if (!webhook || (role !== 'owner' && role !== 'editor')) throw new Error('That webhook does not exist.')
      verification = await verifyRequest(webhook.verification, data, { secret: verificationSecretOf(readWebhookSecrets(webhook.id)), now: Date.now() })
    }
    return { verification, actions: actions.dryRun(request.actions, data) }
  })

  server.register('secretRequestAnswer', async ([sessionId, questionId, values], ctx) => {
    let isMachineOwner = true
    try {
      assertMachineOwner(ctx)
    } catch {
      isMachineOwner = false
    }
    return answerSecretRequest(sessionId, questionId, values, isMachineOwner)
  })

  server.register('secretStorePasted', async ([ipcCtx, value], ctx) => {
    if (ctx.principal.kind === 'guest') throw new RpcAccessError('secretStorePasted', 'guest', 'A guest cannot save a pasted key on this host.')
    return { file: savePastedSecret(pastedSecretValueSchema.parse(value), ipcCtx.session.sessionId || null) }
  })

  server.register('hostWebhookSettingsRead', async () => hostSettings())

  server.register('hostWebhookSettingsUpdate', async ([rawPatch]) => {
    const patch = hostWebhookSettingsPatchSchema.parse(rawPatch)
    if (patch.holdWhileOffline !== undefined) {
      if (!link.linked()) throw new Error('Holding webhooks requires an organization cloud machine with an active cloud route.')
      await link.setHoldWhileOffline(patch.holdWhileOffline)
    }
    return hostSettings()
  })
}
