
import { z } from 'zod'
import { APP_MODEL_OPERATIONS, APP_PROTOCOLS, appCallerRoleSchema, appCallerSchema, appCallerUserSchema, appDescriptorSchema } from './apps'
import { shareNamedSubjectSchema } from './sharing'


export const APP_MANAGEMENT_PATHS = {
  health: '/_solus/v1/health',
  status: '/_solus/v1/status',
  versions: '/_solus/v1/versions',
  operations: '/_solus/v1/operations',
} as const

export const appRuntimeHealthSchema = z.object({ ok: z.literal(true), nextWakeAt: z.number().nullable().default(null) })
export type AppRuntimeHealth = z.infer<typeof appRuntimeHealthSchema>

export const appManagementOperationSchema = z.object({ operation: z.string().min(1).max(200), input: z.json(), caller: appCallerSchema })
export type AppManagementOperation = z.infer<typeof appManagementOperationSchema>

export const APP_MANAGEMENT_SIGNATURE_HEADER = 'solus-signature'

export const appKeySchema = z.string().regex(/^sak_[A-Za-z0-9_-]{43}$/)

export const appAccessModeSchema = z.enum(['link', 'public', 'people'])
export type AppAccessMode = z.infer<typeof appAccessModeSchema>

export const appVisitorRoleSchema = z.enum(['viewer', 'editor'])
export type AppVisitorRole = z.infer<typeof appVisitorRoleSchema>

export const appLinkSecretSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/)

export const appAccessSubjectSchema = z.object({ subject: shareNamedSubjectSchema, role: appVisitorRoleSchema })
export type AppAccessSubject = z.infer<typeof appAccessSubjectSchema>

export const appSignInSchema = z.object({ origin: z.string().url(), app: z.string().min(1).max(100) })
export type AppSignIn = z.infer<typeof appSignInSchema>

export const appAccessSchema = z.object({
  mode: appAccessModeSchema,
  role: appVisitorRoleSchema,
  linkSecret: appLinkSecretSchema,
  signIn: appSignInSchema.optional(),
})
export type AppAccess = z.infer<typeof appAccessSchema>

const appMigrationSchema = z.object({ name: z.string().min(1).max(200), sql: z.string() })
const appConfigValuesSchema = z.record(z.string(), z.union([z.string(), z.number(), z.boolean()]))

export const appBuildSchema = z.object({
  descriptor: appDescriptorSchema,
  backend: z.string().nullable(),
  ui: z.string().nullable(),
  migrations: z.array(appMigrationSchema).max(1000),
})
export type AppBuildPayload = z.infer<typeof appBuildSchema>

export const appVersionPushSchema = z.object({
  app: z.object({
    id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
    slug: z.string().min(1).max(80),
  }),
  number: z.number().int().positive(),
  sourceCommit: z.string().regex(/^[a-f0-9]{40}$/),
  message: z.string().max(2000),
  build: appBuildSchema,
  config: appConfigValuesSchema.default({}),
  access: appAccessSchema.optional(),
})
export type AppVersionPush = z.infer<typeof appVersionPushSchema>

export const appVersionPushReceiptSchema = z.object({
  version: z.number(),
  active: z.boolean(),
  error: z.string().nullable(),
})
export type AppVersionPushReceipt = z.infer<typeof appVersionPushReceiptSchema>

export const appDeploymentStatusSchema = z.object({
  runtime: z.object({
    release: z.string(),
    protocols: z.array(z.number()),
  }),
  activeVersion: z.number().nullable(),
  calls24h: z.number(),
  failed24h: z.number(),
  access: appAccessModeSchema.nullable(),
})
export type AppDeploymentStatus = z.infer<typeof appDeploymentStatusSchema>
export const APP_RUNTIME_PROTOCOLS: readonly number[] = APP_PROTOCOLS

export const appUiIdentitySchema = z.object({ user: appCallerUserSchema.optional(), role: appCallerRoleSchema.optional() })
export type AppUiIdentity = z.infer<typeof appUiIdentitySchema>

export const APP_DEPLOYMENT_ENV = {
  appKey: 'SOLUS_APP_KEY',
  solusUrl: 'SOLUS_URL',
  port: 'PORT',
  dataDir: 'SOLUS_DATA_DIR',
  secretPrefix: 'SOLUS_APP_SECRET_',
  webhookSecretPrefix: 'SOLUS_APP_WEBHOOK_SECRET_',
  versionFile: 'SOLUS_APP_VERSION_FILE',
  access: 'SOLUS_APP_ACCESS',
  role: 'SOLUS_APP_ROLE',
  linkSecret: 'SOLUS_APP_LINK_SECRET',
} as const

export function appSecretEnvName(secret: string): string {
  return `${APP_DEPLOYMENT_ENV.secretPrefix}${secret.replace(/[^A-Za-z0-9]/g, '_').toUpperCase()}`
}

export function appWebhookSecretEnvName(webhook: string): string {
  return `${APP_DEPLOYMENT_ENV.webhookSecretPrefix}${webhook.replace(/[^A-Za-z0-9]/g, '_').toUpperCase()}`
}


export const APP_VISITOR_PATHS = {
  call: '/_solus/app/call',
  events: '/_solus/app/events',
  enter: '/_solus/app/enter',
  signIn: '/_solus/app/sign-in',
  callback: '/_solus/app/callback',
  leave: '/_solus/app/leave',
} as const

export const APP_WEBHOOK_PATH_PREFIX = '/_solus/hooks/'


export const APP_SIGN_IN_ENTER_PATH = '/apps/enter'

export const appSignInEntryRequestSchema = z.strictObject({
  app: z.uuid().meta({ description: 'The `app` of the sign-in settings that Solus Cloud gave.' }),
  code: z.string().min(20).max(200).meta({ description: 'The code that Solus Cloud gave to the visitor. It works one time.' }),
  verifier: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/).meta({ description: 'The PKCE verifier of the challenge.' }),
})
export type AppSignInEntryRequest = z.infer<typeof appSignInEntryRequestSchema>

export const appSignInEntrySchema = z.object({ user: appCallerUserSchema, role: appCallerRoleSchema })
export type AppSignInEntry = z.infer<typeof appSignInEntrySchema>

export const APP_VISITOR_HEADER = 'x-solus-app'

export const appVisitorCallSchema = z.object({ name: z.string().min(1).max(400), argumentsJson: z.string().max(8 * 1024 * 1024) })
export const appVisitorEnterSchema = z.object({ secret: appLinkSecretSchema })


export const APP_SERVICE_PATHS = {
  tool: '/apps/service/v1/tool',
  signals: '/apps/service/v1/signals',
  models: '/apps/service/v1/models',
} as const
export const APP_SERVICE_PATH_PREFIX = '/apps/service/v1/'

export const appServiceToolSchema = z.object({
  slug: z.string().min(1).max(80),
  tool: z.string().min(1).max(200),
  input: z.record(z.string(), z.json()),
})
export type AppServiceTool = z.infer<typeof appServiceToolSchema>

export const appServiceSignalsSchema = z.object({
  signals: z.array(z.object({ name: z.string().min(1).max(200), payload: z.json(), id: z.string().max(200).optional() })).max(100),
  source: z.object({ callId: z.string().nullable(), runId: z.string().nullable() }),
})
export type AppServiceSignals = z.infer<typeof appServiceSignalsSchema>

export const appServiceModelsSchema = z.discriminatedUnion('from', [
  z.object({ from: z.literal('code'), method: z.enum(['models.start', 'models.get', 'models.list', 'models.cancel']), input: z.json(), config: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])), caller: appCallerSchema }),
  z.object({ from: z.literal('ui'), operation: z.enum(APP_MODEL_OPERATIONS), input: z.json() }),
])
export type AppServiceModels = z.infer<typeof appServiceModelsSchema>

export const appServiceAnswerSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), value: z.json() }),
  z.object({ ok: z.literal(false), error: z.string() }),
])
export type AppServiceAnswer = z.infer<typeof appServiceAnswerSchema>


export const appPlatformKindSchema = z.enum(['docker', 'solus-cloud'])
export type AppPlatformKind = z.infer<typeof appPlatformKindSchema>

export const appPublishRequestSchema = z.object({
  appId: z.string().min(1),
  platform: appPlatformKindSchema.optional(),
  tailscaleAddress: z.boolean().optional(),
  access: appAccessModeSchema.optional(),
  role: appVisitorRoleSchema.optional(),
  newLink: z.boolean().default(false),
  hostId: z.string().min(1).max(200).nullable().optional(),
  subjects: z.array(appAccessSubjectSchema).max(200).optional(),
  /** Push again by itself when a vault item that the app binds changes (docs/plans/password-vault.md §8.2). Absent, the setting stays; on for a new deployment. */
  updateOnSecretChange: z.boolean().optional(),
})
export type AppPublishRequest = z.input<typeof appPublishRequestSchema>

export const appDeploymentLogsRequestSchema = z.object({ appId: z.string().min(1), lines: z.number().int().min(1).max(2000).default(200) })
export type AppDeploymentLogsRequest = z.input<typeof appDeploymentLogsRequestSchema>

export interface AppDeploymentView {
  platform: AppPlatformKind
  host: { id: string; label: string; isReachable: boolean } | null
  tailscaleAddress: boolean
  access: AppAccessMode
  role: AppVisitorRole
  subjects: AppAccessSubject[]
  webhooks: { name: string; url: string }[]
  address: string | null
  link: string | null
  version: number
  publishedAt: number
  createdAt: number
  running: boolean
  status: AppDeploymentStatus | null
  /** Push again by itself when a bound vault item changes (docs/plans/password-vault.md §8.2). */
  updateOnSecretChange: boolean
  /**
   * A bound vault item changed since the last push: `pending` waits for the
   * owner ("A secret changed. Push again."); `failed` is an automatic push that
   * did not work, and the old container still runs. Null when the deployment
   * has the current values.
   */
  secretUpdate: { status: 'pending' } | { status: 'failed'; reason: string } | null
}

export interface AppPublishReceipt {
  deployment: AppDeploymentView
  active: boolean
  error: string | null
}


export interface AppPublishHost {
  id: string
  label: string
}

export interface AppPublishPlace {
  platform: AppPlatformKind
  host: AppPublishHost | null
  problem: string | null
}

export interface AppPublishPlaces {
  places: AppPublishPlace[]
  hasTailscaleKey: boolean
  canNamePeople: boolean
}

export const appTailscaleKeySetRequestSchema = z.object({ value: z.string().trim().min(1).max(500).nullable() })
export type AppTailscaleKeySetRequest = z.infer<typeof appTailscaleKeySetRequestSchema>

export const hostedAppIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/)

export const appContainerRunRequestSchema = z.object({
  appId: hostedAppIdSchema,
  slug: z.string().min(1).max(80),
  env: z.record(z.string().regex(/^[A-Z][A-Z0-9_]{0,127}$/), z.string().max(65536)),
  tailscaleAddress: z.boolean(),
})
export type AppContainerRunRequest = z.infer<typeof appContainerRunRequestSchema>

export const appContainerRequestSchema = z.object({ appId: hostedAppIdSchema })
export type AppContainerRequest = z.infer<typeof appContainerRequestSchema>

export const appContainerLogsRequestSchema = z.object({ appId: hostedAppIdSchema, lines: z.number().int().min(1).max(2000) })
export type AppContainerLogsRequest = z.infer<typeof appContainerLogsRequestSchema>

export const appContainerManageRequestSchema = z.object({
  appId: hostedAppIdSchema,
  method: z.enum(['GET', 'POST']),
  path: z.enum([APP_MANAGEMENT_PATHS.health, APP_MANAGEMENT_PATHS.status, APP_MANAGEMENT_PATHS.versions]),
  signature: z.string().max(400).nullable(),
  body: z.string().max(64 * 1024 * 1024).nullable(),
})
export type AppContainerManageRequest = z.infer<typeof appContainerManageRequestSchema>

export interface AppContainerAddress {
  address: string
}

export interface AppContainerState {
  exists: boolean
  running: boolean
}

export interface AppContainerManageAnswer {
  status: number
  body: string
}
