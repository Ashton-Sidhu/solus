import { z } from 'zod'
import { WEBHOOK_REACHES } from './webhooks'


const id = z.string().min(1).max(128)
const label = z.string().max(200)

export const webhookAdminRecordSchema = z.object({
  webhookId: id,
  name: label,
  ownerUserId: id,
  projectName: label.nullable(),
  reach: z.enum(WEBHOOK_REACHES),
  state: z.enum(['active', 'paused']),
  actionTypes: z.array(z.string().min(1).max(64)).max(10),
  changedAt: z.number().int().nonnegative(),
  deleted: z.boolean().optional(),
})
export type WebhookAdminRecord = z.infer<typeof webhookAdminRecordSchema>

export const webhookAdminDeliverySummarySchema = z.object({
  webhookId: id,
  deliveryId: id,
  receivedAt: z.number().int().nonnegative(),
  outcome: z.string().min(1).max(64),
  actionStatuses: z.array(z.string().min(1).max(32)).max(10),
})
export type WebhookAdminDeliverySummary = z.infer<typeof webhookAdminDeliverySummarySchema>

export const webhookAdminMirrorPayloadSchema = z.object({
  webhooks: z.array(webhookAdminRecordSchema).max(500).default([]),
  deliveries: z.array(webhookAdminDeliverySummarySchema).max(500).default([]),
})
export type WebhookAdminMirrorPayload = z.input<typeof webhookAdminMirrorPayloadSchema>

export const webhookAdminIntakeSchema = webhookAdminMirrorPayloadSchema.extend({
  hostId: id,
  organizationId: id,
})
export type WebhookAdminIntake = z.input<typeof webhookAdminIntakeSchema>

export const webhookAdminRefSchema = z.object({
  organizationId: id,
  hostId: id,
  webhookId: id,
})
export type WebhookAdminRef = z.infer<typeof webhookAdminRefSchema>

export const webhookAdminEntrySchema = z.object({
  hostId: id,
  hostLabel: z.string(),
  webhookId: id,
  name: z.string(),
  ownerUserId: id,
  ownerName: z.string().nullable(),
  projectName: z.string().nullable(),
  reach: z.enum(WEBHOOK_REACHES),
  state: z.enum(['active', 'paused']),
  actionTypes: z.array(z.string()),
  adminPause: z.object({ pausedByUserId: z.string().nullable(), pausedAt: z.number().int() }).nullable(),
  lastDelivery: webhookAdminDeliverySummarySchema.omit({ webhookId: true }).nullable(),
  deliveriesLast24Hours: z.number().int().nonnegative(),
})
export type WebhookAdminEntry = z.infer<typeof webhookAdminEntrySchema>

export const webhookAdminListSchema = z.object({
  organizationId: id,
  webhooks: z.array(webhookAdminEntrySchema),
})
export type WebhookAdminList = z.infer<typeof webhookAdminListSchema>

export type WebhookAdminError = 'not_organization_admin' | 'host_not_of_organization'

export type WebhookAdminOutcome<A> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly error: WebhookAdminError }

export interface WebhookAdminPort {
  intake(input: WebhookAdminIntake): Promise<WebhookAdminOutcome<null>>
  list(input: { readonly userId: string; readonly organizationId: string }): Promise<WebhookAdminOutcome<WebhookAdminList>>
  pause(input: { readonly userId: string } & WebhookAdminRef): Promise<WebhookAdminOutcome<null>>
  resume(input: { readonly userId: string } & WebhookAdminRef): Promise<WebhookAdminOutcome<null>>
}
