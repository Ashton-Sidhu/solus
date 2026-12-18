import { reasoningEffortSchema } from './reasoning-effort'
import { z } from 'zod'
import type { Attribution } from './user'
import { HOST_ADDRESS_SOURCES, hostAddressSourceSchema, type HostAddressReach, type HostAddressSource } from './host-addresses'


export const WEBHOOK_OUTCOME_HEADER = 'x-solus-hook-outcome'
export const WEBHOOK_DELIVERY_ID_HEADER = 'x-solus-hook-delivery-id'
export const WEBHOOK_RECEIVED_AT_HEADER = 'x-solus-hook-received-at'
export const WEBHOOK_PROOF_HEADER = 'x-solus-hook-proof'
export const WEBHOOK_RECEIVER_PREFIX = '/hooks/'

export const WEBHOOK_ID_PATTERN = /^[A-Za-z0-9._~-]{1,128}$/
export const WEBHOOK_TOKEN_PATTERN = /^[A-Za-z0-9._~-]{1,256}$/

export const WEBHOOK_MAX_BODY_BYTES = 1024 * 1024
export const WEBHOOK_MAX_ACTIONS = 10
export const WEBHOOK_MAX_FILTERS = 16
export const WEBHOOK_DELIVERIES_PER_MINUTE = 60
export const WEBHOOK_DELIVERY_ID_TTL_MS = 25 * 60 * 60 * 1000
export const WEBHOOK_REPLAY_KEY_TTL_MS = 7 * 24 * 60 * 60 * 1000

export const webhookAnswerOutcomeSchema = z.enum([
  'accepted',
  'duplicate',
  'not_found',
  'method_not_allowed',
  'too_large',
  'rate_limited',
  'unverified',
  'not_allowed',
  'paused',
])
export type WebhookAnswerOutcome = z.infer<typeof webhookAnswerOutcomeSchema>


export const webhookFilterSchema = z.discriminatedUnion('op', [
  z.object({ path: z.string().min(1), op: z.literal('equals'), value: z.string() }),
  z.object({ path: z.string().min(1), op: z.literal('notEquals'), value: z.string() }),
  z.object({ path: z.string().min(1), op: z.literal('in'), values: z.array(z.string()).min(1) }),
  z.object({ path: z.string().min(1), op: z.literal('exists') }),
])
export type WebhookFilter = z.infer<typeof webhookFilterSchema>


export const webhookValueSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('header'), name: z.string().min(1) }),
  z.object({ kind: z.literal('header_part'), name: z.string().min(1), key: z.string().min(1), separator: z.enum([',', ';']) }),
  z.object({ kind: z.literal('bearer') }),
])
export type WebhookValueSource = z.infer<typeof webhookValueSourceSchema>

export const webhookSignatureFormatSchema = z.object({
  encoding: z.enum(['hex', 'base64']),
  prefix: z.string().optional(),
  listSeparator: z.string().min(1).optional(),
})
export type WebhookSignatureFormat = z.infer<typeof webhookSignatureFormatSchema>

export const webhookTimestampCheckSchema = z.object({
  source: webhookValueSourceSchema,
  toleranceSeconds: z.number().int().min(1).max(86_400),
})
export type WebhookTimestampCheck = z.infer<typeof webhookTimestampCheckSchema>

const signedCheckFields = {
  signedText: z.string().min(1),
  signature: z.object({ source: webhookValueSourceSchema, format: webhookSignatureFormatSchema }),
  timestamp: webhookTimestampCheckSchema.optional(),
}

export const webhookVerificationSchema = z.discriminatedUnion('scheme', [
  z.object({ scheme: z.literal('hmac'), algorithm: z.enum(['sha256', 'sha1', 'sha512']), ...signedCheckFields }),
  z.object({ scheme: z.literal('public_key'), algorithm: z.enum(['ed25519', 'ecdsa-p256']), publicKey: z.string().min(1), ...signedCheckFields }),
  z.object({ scheme: z.literal('token'), source: webhookValueSourceSchema }),
  z.object({ scheme: z.literal('jwt'), source: webhookValueSourceSchema, issuer: z.string().min(1), audience: z.string().min(1), jwksUrl: z.url() }),
  z.object({ scheme: z.literal('standard_webhooks') }),
  z.object({ scheme: z.literal('none'), reason: z.string().trim().min(10).max(500) }),
])
export type WebhookVerification = z.infer<typeof webhookVerificationSchema>
export type WebhookVerificationScheme = WebhookVerification['scheme']

export const SECRET_SCHEMES: readonly WebhookVerificationScheme[] = ['hmac', 'token', 'standard_webhooks']

export const webhookSecretInputSchema = z.object({
  secret: z.string().min(1).optional(),
  secretRef: z.string().min(1).optional(),
  secretEncoding: z.enum(['text', 'base64']).optional(),
})
export type WebhookSecretInput = z.infer<typeof webhookSecretInputSchema>

export const webhookVerificationInputSchema = z.intersection(webhookVerificationSchema, webhookSecretInputSchema)
export type WebhookVerificationInput = z.infer<typeof webhookVerificationInputSchema>

export const webhookVerificationFailureSchema = z.object({
  step: z.enum(['value_missing', 'timestamp_outside_tolerance', 'signature_mismatch', 'jwt_invalid', 'keys_unavailable', 'secret_missing']),
  detail: z.string().optional(),
})
export type WebhookVerificationFailure = z.infer<typeof webhookVerificationFailureSchema>


const actionBase = {
  id: z.string().min(1),
  enabled: z.boolean(),
  filters: z.array(webhookFilterSchema).max(WEBHOOK_MAX_FILTERS),
  template: z.string(),
}

export const webhookActionSchema = z.discriminatedUnion('type', [
  z.object({
    ...actionBase,
    type: z.literal('start_session'),
    agentProvider: z.enum(['claude-code', 'codex', 'antigravity']),
    modelId: z.string().nullable(),
    reasoningEffort: reasoningEffortSchema,
    cwd: z.string().min(1),
    useWorktree: z.boolean().optional(),
  }),
  z.object({ ...actionBase, type: z.literal('send_to_session'), sessionId: z.string().min(1) }),
  z.object({ ...actionBase, type: z.literal('run_automation'), automationId: z.string().min(1) }),
  z.object({ ...actionBase, type: z.literal('call_app'), appId: z.string().min(1), operation: z.string().min(1).max(64) }),
])
export type WebhookAction = z.infer<typeof webhookActionSchema>
export type WebhookActionType = WebhookAction['type']


export type WebhookReach = HostAddressReach | 'none'
export const WEBHOOK_REACHES = ['internet', 'tailnet', 'lan', 'local', 'none'] as const satisfies readonly WebhookReach[]

export interface WebhookUrl {
  source: HostAddressSource
  reach: HostAddressReach
  url: string | null
}

export const WEBHOOK_DEFAULT_ADDRESSES: readonly HostAddressSource[] = HOST_ADDRESS_SOURCES

export const webhookAddressesSchema = z.array(hostAddressSourceSchema).max(HOST_ADDRESS_SOURCES.length)
  .transform((sources) => HOST_ADDRESS_SOURCES.filter((source) => sources.includes(source)))

export interface WebhookLastDelivery {
  at: number
  outcome: WebhookDeliveryOutcome
}

export interface Webhook {
  id: string
  organizationId: string
  name: string
  enabled: boolean
  pausedByAdmin: boolean
  project: string | null
  verification: WebhookVerification
  replayKey: string | null
  actions: WebhookAction[]
  addresses: HostAddressSource[]
  reach: WebhookReach
  urlChanged: boolean
  lostCount: number
  lostAt: number | null
  lastDelivery: WebhookLastDelivery | null
  deliveries24h: number
  createdBy: Attribution
  ownerKey: string
  createdAt: number
  updatedAt: number
}

export interface WebhookWithUrl extends Webhook {
  urls: WebhookUrl[]
}

export const webhookCreateInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  project: z.string().min(1).nullable().optional(),
  enabled: z.boolean().optional(),
  verification: webhookVerificationInputSchema,
  replayKey: z.string().min(1).nullable().optional(),
  actions: z.array(webhookActionSchema).min(1).max(WEBHOOK_MAX_ACTIONS),
  addresses: webhookAddressesSchema.optional(),
  organizationId: z.string().min(1).optional(),
})
export type WebhookCreateInput = z.infer<typeof webhookCreateInputSchema>

export const webhookUpdateInputSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  project: z.string().min(1).nullable().optional(),
  enabled: z.boolean().optional(),
  verification: webhookVerificationInputSchema.optional(),
  replayKey: z.string().min(1).nullable().optional(),
  actions: z.array(webhookActionSchema).min(1).max(WEBHOOK_MAX_ACTIONS).optional(),
  addresses: webhookAddressesSchema.optional(),
  copiedUrl: z.string().min(1).optional(),
})
export type WebhookUpdateInput = z.infer<typeof webhookUpdateInputSchema>


export type WebhookDeliverySource = 'direct' | 'forwarded' | 'held'

export type WebhookDeliveryOutcome = 'pending' | 'ran' | 'partial' | 'failed' | 'filtered' | 'duplicate' | 'unverified' | 'not_allowed' | 'paused'

export type WebhookActionStatus = 'skipped' | 'matched' | 'started' | 'queued' | 'busy' | 'failed'

export interface WebhookFilterResult {
  filter: WebhookFilter
  matched: boolean
}

export interface WebhookActionResult {
  actionId: string
  type: WebhookActionType
  status: WebhookActionStatus
  filters: WebhookFilterResult[]
  prompt?: string
  missing: string[]
  error?: string
  sessionId?: string
  automationRunId?: string
  durationMs?: number
}

export interface WebhookStoredRequest {
  method: string
  headers: [string, string][]
  query: [string, string][]
  body: string
  bodyIsBase64: boolean
}

export const WEBHOOK_TEST_HEADER = 'x-solus-hook-test'

export interface WebhookDeliverySummary {
  id: string
  webhookId: string
  receivedAt: number
  arrivedAt: number
  source: WebhookDeliverySource
  outcome: WebhookDeliveryOutcome
  reason: string | null
  replayOf: string | null
}

export interface WebhookDelivery extends WebhookDeliverySummary {
  request: WebhookStoredRequest
  verificationFailure: WebhookVerificationFailure | null
  actions: WebhookActionResult[]
}

export interface WebhookDryRunResult {
  verification: { ok: true } | { ok: false; failure: WebhookVerificationFailure } | null
  actions: WebhookActionResult[]
}

export const webhookSampleRequestSchema = z.object({
  method: z.enum(['POST', 'PUT', 'PATCH']).default('POST'),
  headers: z.array(z.tuple([z.string(), z.string()])).default([]),
  query: z.array(z.tuple([z.string(), z.string()])).default([]),
  body: z.string(),
  verify: z.boolean().optional(),
})
export type WebhookSampleRequest = z.input<typeof webhookSampleRequestSchema>

export interface WebhookDeliveryQuery {
  outcomes?: WebhookDeliveryOutcome[]
  before?: number
  beforeId?: string
  limit?: number
}

export const webhookDryRunRequestSchema = z.object({
  actions: z.array(webhookActionSchema).min(1).max(WEBHOOK_MAX_ACTIONS),
  sample: webhookSampleRequestSchema,
  webhookId: z.string().min(1).optional(),
})
export type WebhookDryRunRequest = z.input<typeof webhookDryRunRequestSchema>


export interface HostWebhookSettings {
  holdWhileOffline: boolean | null
  linked: boolean
}

export const hostWebhookSettingsPatchSchema = z.object({
  holdWhileOffline: z.boolean().optional(),
})
export type HostWebhookSettingsPatch = z.infer<typeof hostWebhookSettingsPatchSchema>


export type WebhookChangedEvent =
  | { kind: 'saved'; webhook: Webhook }
  | { kind: 'deleted'; webhookId: string }

export interface WebhookDeliveryEvent {
  delivery: WebhookDeliverySummary
}
