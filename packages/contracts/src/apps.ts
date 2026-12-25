import { z } from 'zod'
import { APP_DESKTOP_OPERATIONS, type AppDesktopOperation } from './app-desktop'
import { signalNotificationProblems } from './app-signal-notification'
import { MCP_APP_MAX_DATA_BYTES } from './mcp-apps'
import type { AgentId, SessionRecordStatus } from './types'
import type { Attribution } from './user'
import { webhookVerificationSchema, type WebhookReach } from './webhooks'



export const appSlugSchema = z.string().min(1).max(48).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)

export const declaredNameSchema = z.string().min(1).max(64).regex(/^[A-Za-z][A-Za-z0-9_]*$/)

export const appSignalNameSchema = z.string().min(1).max(64).regex(/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*$/)

export const APP_PROTOCOLS = [2, 3, 4] as const
export type AppProtocol = (typeof APP_PROTOCOLS)[number]
export const APP_PROTOCOL: AppProtocol = 4

export function appSlugOf(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48).replace(/-+$/, '')
  return slug || 'app'
}

const APP_STORAGE_CALL_PREFIX = '@storage/'
const APP_OPERATION_CALL_PREFIX = '@app/'
const APP_FILES_CALL_PREFIX = '@files/'
const APP_CLIENT_CALL_PREFIX = '@client/'
const APP_CONFIG_CALL_PREFIX = '@config/'
const APP_MODELS_CALL_PREFIX = '@models/'
const APP_DESKTOP_CALL_PREFIX = '@desktop/'

export const appCallNameSchema = z.string().min(3).max(512).regex(/^[^/\s]+\/[^\s]+$/)

export const APP_STORAGE_OPERATIONS = ['get', 'set', 'delete', 'keys'] as const
export type AppStorageOperation = (typeof APP_STORAGE_OPERATIONS)[number]

export const APP_FILE_OPERATIONS = ['begin', 'chunk', 'commit', 'list', 'read', 'remove'] as const
export type AppFileOperation = (typeof APP_FILE_OPERATIONS)[number]

export const APP_CLIENT_OPERATIONS = ['save'] as const
export type AppClientOperation = (typeof APP_CLIENT_OPERATIONS)[number]

export const APP_CONFIG_OPERATIONS = ['get'] as const
export type AppConfigOperation = (typeof APP_CONFIG_OPERATIONS)[number]

export const APP_MODEL_OPERATIONS = ['get', 'cancel'] as const
export type AppModelOperation = (typeof APP_MODEL_OPERATIONS)[number]

export const APP_FILE_CHUNK_BYTES = 384 * 1024
export const APP_FILE_MAX_BYTES = 64 * 1024 * 1024
export const APP_MAX_FILES = 10_000
export const APP_CLIENT_SAVE_MAX_BYTES = 16 * 1024 * 1024

export type AppCallTarget =
  | { kind: 'tool'; slug: string; tool: string }
  | { kind: 'storage'; operation: AppStorageOperation }
  | { kind: 'files'; operation: AppFileOperation }
  | { kind: 'client'; operation: AppClientOperation }
  | { kind: 'config'; operation: AppConfigOperation }
  | { kind: 'models'; operation: AppModelOperation }
  | { kind: 'desktop'; operation: AppDesktopOperation }
  | { kind: 'operation'; name: string }

export function appStorageCallName(operation: AppStorageOperation): string {
  return `${APP_STORAGE_CALL_PREFIX}${operation}`
}

export function appOperationCallName(name: string): string {
  return `${APP_OPERATION_CALL_PREFIX}${name}`
}

export function appFileCallName(operation: AppFileOperation): string {
  return `${APP_FILES_CALL_PREFIX}${operation}`
}

export function appClientCallName(operation: AppClientOperation): string {
  return `${APP_CLIENT_CALL_PREFIX}${operation}`
}

export function appConfigCallName(operation: AppConfigOperation): string {
  return `${APP_CONFIG_CALL_PREFIX}${operation}`
}

export function appModelCallName(operation: AppModelOperation): string {
  return `${APP_MODELS_CALL_PREFIX}${operation}`
}

export function parseAppCallName(name: string): AppCallTarget | null {
  if (name.startsWith(APP_STORAGE_CALL_PREFIX)) {
    const operation = APP_STORAGE_OPERATIONS.find((known) => known === name.slice(APP_STORAGE_CALL_PREFIX.length))
    return operation ? { kind: 'storage', operation } : null
  }
  if (name.startsWith(APP_FILES_CALL_PREFIX)) {
    const operation = APP_FILE_OPERATIONS.find((known) => known === name.slice(APP_FILES_CALL_PREFIX.length))
    return operation ? { kind: 'files', operation } : null
  }
  if (name.startsWith(APP_CLIENT_CALL_PREFIX)) {
    const operation = APP_CLIENT_OPERATIONS.find((known) => known === name.slice(APP_CLIENT_CALL_PREFIX.length))
    return operation ? { kind: 'client', operation } : null
  }
  if (name.startsWith(APP_CONFIG_CALL_PREFIX)) {
    const operation = APP_CONFIG_OPERATIONS.find((known) => known === name.slice(APP_CONFIG_CALL_PREFIX.length))
    return operation ? { kind: 'config', operation } : null
  }
  if (name.startsWith(APP_MODELS_CALL_PREFIX)) {
    const operation = APP_MODEL_OPERATIONS.find((known) => known === name.slice(APP_MODELS_CALL_PREFIX.length))
    return operation ? { kind: 'models', operation } : null
  }
  if (name.startsWith(APP_DESKTOP_CALL_PREFIX)) {
    const operation = APP_DESKTOP_OPERATIONS.find((known) => known === name.slice(APP_DESKTOP_CALL_PREFIX.length))
    return operation ? { kind: 'desktop', operation } : null
  }
  if (name.startsWith(APP_OPERATION_CALL_PREFIX)) {
    const operation = declaredNameSchema.safeParse(name.slice(APP_OPERATION_CALL_PREFIX.length))
    return operation.success ? { kind: 'operation', name: operation.data } : null
  }
  const at = name.indexOf('/')
  if (name.startsWith('@') || at <= 0 || at === name.length - 1) return null
  return { kind: 'tool', slug: name.slice(0, at), tool: name.slice(at + 1) }
}


const appNetworkHostSchema = z.string().max(256).regex(/^(?:\*|(?:\*\.)?[a-z0-9.-]+(?::\d{1,5})?)$/i)

const appFilePathSchema = z.string().max(1024).regex(/^(?:\*|~(?:[\\/].*)?|\/.*|[A-Za-z]:[\\/].*)$/)
const appFilePathsSchema = z.array(appFilePathSchema).max(32)

export const appPermissionsSchema = z.object({
  network: z.array(appNetworkHostSchema).max(32).default([]),
  files: z.object({ read: appFilePathsSchema.default([]), write: appFilePathsSchema.default([]) }).default({ read: [], write: [] }),
})
export type AppPermissions = z.infer<typeof appPermissionsSchema>

export const appJsonSchemaSchema = z.record(z.string(), z.json())
export type AppJsonSchema = z.infer<typeof appJsonSchemaSchema>

export const appOperationSchema = z.object({
  name: declaredNameSchema,
  kind: z.enum(['query', 'mutation']),
  description: z.string().max(1000).default(''),
  input: appJsonSchemaSchema,
  output: appJsonSchemaSchema.optional(),
  timeoutSeconds: z.number().int().min(1).max(900).optional(),
  requiresApproval: z.boolean().optional(),
})
export type AppOperation = z.infer<typeof appOperationSchema>

export const appOperationAgentSettingSchema = z.enum(['ask', 'run', 'off'])
export type AppOperationAgentSetting = z.infer<typeof appOperationAgentSettingSchema>

export type AppOperationAgentSettings = { [operation: string]: AppOperationAgentSetting }

export function appOperationAgentDefault(operation: Pick<AppOperation, 'requiresApproval'>): AppOperationAgentSetting {
  return operation.requiresApproval ? 'ask' : 'run'
}

export function appOperationAgentSetting(operation: Pick<AppOperation, 'name' | 'requiresApproval'>, chosen: AppOperationAgentSettings): AppOperationAgentSetting {
  return chosen[operation.name] ?? appOperationAgentDefault(operation)
}

export const appWorkflowDeclarationSchema = z.object({
  name: declaredNameSchema,
  description: z.string().max(1000).default(''),
  input: appJsonSchemaSchema,
})
export type AppWorkflowDeclaration = z.infer<typeof appWorkflowDeclarationSchema>

const appInputSchema = z.record(z.string(), z.json())

export const APP_NOTIFICATION_ACTIONS_MAX = 3

const appSignalNotificationSchema = z.object({
  thread: z.string().min(1).max(200),
  title: z.string().min(1).max(300),
  text: z.string().max(500).default(''),
  route: z.string().max(1000).regex(/^#/, 'The route starts with #.').optional(),
  needsYou: z.boolean().default(false),
  resolves: z.boolean().default(false),
  actions: z.array(z.object({
    label: z.string().min(1).max(40),
    operation: declaredNameSchema,
    input: appInputSchema.default({}),
    resolves: z.boolean().default(false),
  })).max(APP_NOTIFICATION_ACTIONS_MAX, `A notification has at most ${APP_NOTIFICATION_ACTIONS_MAX} actions.`).default([]),
})
export type AppSignalNotification = z.infer<typeof appSignalNotificationSchema>

export const appSignalDeclarationSchema = z.object({
  name: appSignalNameSchema,
  description: z.string().max(1000).default(''),
  payload: appJsonSchemaSchema,
  notification: appSignalNotificationSchema.optional(),
})
export type AppSignalDeclaration = z.infer<typeof appSignalDeclarationSchema>

export const appScheduleTriggerSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('interval'), everyMinutes: z.number().int().min(1).max(525_600) }),
  z.object({ type: z.literal('cron'), expr: z.string().min(1).max(120), timezone: z.string().min(1).max(64).optional() }),
])
export type AppScheduleTrigger = z.infer<typeof appScheduleTriggerSchema>

export const appScheduleDeclarationSchema = z.object({
  name: declaredNameSchema,
  trigger: appScheduleTriggerSchema,
  run: declaredNameSchema,
  input: appInputSchema.default({}),
})
export type AppScheduleDeclaration = z.infer<typeof appScheduleDeclarationSchema>

export const appSecretDeclarationSchema = z.object({
  name: declaredNameSchema,
  label: z.string().min(1).max(80),
  description: z.string().max(500).default(''),
})
export type AppSecretDeclaration = z.infer<typeof appSecretDeclarationSchema>

export type AppConfigValue = string | number | boolean

const configFieldBase = {
  name: declaredNameSchema,
  label: z.string().min(1).max(80),
  description: z.string().max(500).default(''),
}

export const appConfigFieldSchema = z.discriminatedUnion('type', [
  z.object({ ...configFieldBase, type: z.literal('text'), default: z.string().max(2000), multiline: z.boolean().default(false) }),
  z.object({ ...configFieldBase, type: z.literal('number'), default: z.number(), min: z.number().optional(), max: z.number().optional(), integer: z.boolean().default(false) }),
  z.object({ ...configFieldBase, type: z.literal('boolean'), default: z.boolean() }),
  z.object({
    ...configFieldBase,
    type: z.literal('choice'),
    default: z.string().max(200),
    options: z.array(z.object({ value: z.string().min(1).max(200), label: z.string().min(1).max(80) })).min(1).max(50),
  }),
  z.object({ ...configFieldBase, type: z.literal('model'), default: z.string().max(200).default('') }),
])
export type AppConfigField = z.infer<typeof appConfigFieldSchema>

const configTextSchema = z.string().max(2000)
const configNumberSchema = z.number().finite()

export function appConfigValueProblem(field: AppConfigField, value: AppConfigValue): string | null {
  switch (field.type) {
    case 'text':
      return configTextSchema.safeParse(value).success ? null : `${field.label} takes text of at most 2000 characters.`
    case 'number': {
      const number = configNumberSchema.safeParse(value)
      if (!number.success) return `${field.label} takes a number.`
      if (field.integer && !Number.isInteger(number.data)) return `${field.label} takes a whole number.`
      if (field.min !== undefined && number.data < field.min) return `${field.label} is at least ${field.min}.`
      if (field.max !== undefined && number.data > field.max) return `${field.label} is at most ${field.max}.`
      return null
    }
    case 'boolean':
      return z.boolean().safeParse(value).success ? null : `${field.label} is on or off.`
    case 'choice':
      return field.options.some((option) => option.value === value) ? null : `${field.label} takes one of ${field.options.map((option) => option.label).join(', ')}.`
    case 'model':
      return z.string().max(200).safeParse(value).success ? null : `${field.label} takes a model id.`
  }
}

export function resolveAppConfig(fields: readonly AppConfigField[], stored: { readonly [name: string]: AppConfigValue }): { [name: string]: AppConfigValue } {
  return Object.fromEntries(fields.map((field) => {
    const value = stored[field.name]
    return [field.name, value !== undefined && appConfigValueProblem(field, value) === null ? value : field.default]
  }))
}

export const appWebhookDeclarationSchema = z.object({
  name: declaredNameSchema,
  verify: webhookVerificationSchema,
  replayKey: z.string().min(1).max(200).optional(),
  run: declaredNameSchema,
})
export type AppWebhookDeclaration = z.infer<typeof appWebhookDeclarationSchema>

interface Named { name: string }

function repeatedName(entries: readonly Named[]): string | null {
  const seen = new Set<string>()
  for (const entry of entries) {
    if (seen.has(entry.name)) return entry.name
    seen.add(entry.name)
  }
  return null
}

export const appDescriptorSchema = z.object({
  solusApp: z.union([z.literal(2), z.literal(3), z.literal(4)]),
  name: z.string().trim().min(1).max(80),
  description: z.string().max(500).default(''),
  instructions: z.string().max(8000).default(''),
  permissions: appPermissionsSchema.default({ network: [], files: { read: [], write: [] } }),
  integrations: z.array(appSlugSchema).max(64).default([]),
  appIntegrations: z.array(appSlugSchema).max(64).default([]),
  secrets: z.array(appSecretDeclarationSchema).max(32).default([]),
  config: z.array(appConfigFieldSchema).max(32).default([]),
  operations: z.array(appOperationSchema).max(128).default([]),
  schedules: z.array(appScheduleDeclarationSchema).max(32).default([]),
  webhooks: z.array(appWebhookDeclarationSchema).max(16).default([]),
  workflows: z.array(appWorkflowDeclarationSchema).max(32).default([]),
  signals: z.array(appSignalDeclarationSchema).max(32).default([]),
}).superRefine((descriptor, context) => {
  for (const [field, entries] of [['operations', descriptor.operations], ['schedules', descriptor.schedules], ['secrets', descriptor.secrets], ['config', descriptor.config], ['webhooks', descriptor.webhooks], ['workflows', descriptor.workflows], ['signals', descriptor.signals]] as const) {
    const repeated = repeatedName(entries)
    if (repeated) context.addIssue({ code: 'custom', path: [field], message: `The name ${repeated} is used twice.` })
  }
  const roles = new Set(descriptor.integrations)
  if (roles.size !== descriptor.integrations.length) context.addIssue({ code: 'custom', path: ['integrations'], message: 'An integration is named twice. A name is used one time across `integrations` and `appIntegrations`.' })
  const strayRole = descriptor.appIntegrations.find((slug) => !roles.has(slug))
  if (strayRole) context.addIssue({ code: 'custom', path: ['appIntegrations'], message: `The app connection ${strayRole} is not one of the app's integrations.` })
  for (const field of descriptor.config) {
    const problem = appConfigValueProblem(field, field.default)
    if (problem) context.addIssue({ code: 'custom', path: ['config', field.name], message: `The default of ${field.name} is not one of its values: ${problem}` })
  }
  const mutations = new Set(descriptor.operations.filter((operation) => operation.kind === 'mutation').map((operation) => operation.name))
  for (const schedule of descriptor.schedules) {
    if (!mutations.has(schedule.run)) context.addIssue({ code: 'custom', path: ['schedules', schedule.name], message: `The schedule ${schedule.name} runs ${schedule.run}, which is not a mutation of this app.` })
  }
  for (const webhook of descriptor.webhooks) {
    if (!mutations.has(webhook.run)) context.addIssue({ code: 'custom', path: ['webhooks', webhook.name], message: `The webhook ${webhook.name} runs ${webhook.run}, which is not a mutation of this app.` })
  }
  for (const signal of descriptor.signals) {
    for (const { path, message } of signalNotificationProblems(signal, descriptor.operations)) {
      context.addIssue({ code: 'custom', path: ['signals', signal.name, 'notification', ...path], message })
    }
  }
})
export type AppDescriptor = z.infer<typeof appDescriptorSchema>

function listed(entries: readonly string[], every: string): string {
  return entries.includes('*') ? every : entries.join(', ')
}

export function describeAppPermissions(permissions: AppPermissions, hasBackend: boolean): string | null {
  const clauses: string[] = []
  if (hasBackend) {
    clauses.push('runs its own code on this host')
    if (permissions.files.read.length > 0) clauses.push(`reads ${listed(permissions.files.read, 'every file')}`)
    if (permissions.files.write.length > 0) clauses.push(`writes ${listed(permissions.files.write, 'every file')}`)
  }
  if (permissions.network.length > 0) clauses.push(`reaches ${listed(permissions.network, 'every network host')}`)
  if (clauses.length === 0) return null
  const sentence = clauses.length <= 2 ? clauses.join(' and ') : `${clauses.slice(0, -1).join(', ')}, and ${clauses.at(-1)}`
  return `This app ${sentence}.`
}


export type AppVersionState = 'building' | 'active' | 'superseded' | 'failed'

export interface AppAttention {
  kind: 'version-failed' | 'secret-missing' | 'schedule-failed' | 'workflow-failed' | 'workflow-stale' | 'stopped'
  detail: string
  runId?: string
}

export interface AppSummary {
  id: string
  slug: string
  name: string
  description: string
  manifestName: string
  manifestDescription: string
  colorHue: number | null
  iconHash: string | null
  organizationId: string
  activeVersion: number | null
  latestVersion: number | null
  latestRevision: string | null
  hasUndeployedRevision: boolean
  buildingVersion: number | null
  stopped: boolean
  agentAccess: boolean
  hasUi: boolean
  operationCount: number
  project: string | null
  createdBy: Attribution
  createdAt: number
  updatedAt: number
  lastCallAt: number | null
  calls24h: number
  failed24h: number
  attention: AppAttention[]
}

export interface AppRoleState {
  slug: string
  scope: 'app' | 'user'
  name: string | null
  connected: boolean
}

export interface AppSecretState {
  name: string
  label: string
  description: string
  isSet: boolean
  /** Bound to a vault item: its name and kind, never a value. Null for a typed value or none. */
  item: { id: string; name: string; kind: 'saved' | 'linked'; field: string } | null
}

export type AppConfigState = AppConfigField & {
  value: AppConfigValue
  isDefault: boolean
}

export interface AppRuntimeView {
  running: boolean
  startedAt: number | null
  inFlight: number
  rssBytes: number | null
}

export interface AppState {
  app: AppSummary
  descriptor: AppDescriptor | null
  operationAgentSettings: AppOperationAgentSettings
  roles: AppRoleState[]
  secrets: AppSecretState[]
  config: AppConfigState[]
  network: string[]
  permissionsNotice: string | null
  runtime: AppRuntimeView
  repositoryPath: string
}

export interface AppUi {
  version: number
  html: string
  menuBarPage: AppMenuBarPage | null
}

export const APP_UI_PAGES = ['main', 'menubar'] as const
export type AppUiPage = (typeof APP_UI_PAGES)[number]

export const APP_MENU_BAR_FILE = 'menubar.html'

export interface AppMenuBarPage {
  width: number
  height: number
}

const MENU_BAR_DEFAULT: AppMenuBarPage = { width: 320, height: 400 }
const clampSize = (value: number, minimum: number, maximum: number) => Math.min(Math.max(value, minimum), maximum)

export function appMenuBarPageSize(html: string): AppMenuBarPage {
  const meta = /<meta\b[^>]*\bname\s*=\s*["']solus:menubar["'][^>]*>/i.exec(html)?.[0] ?? ''
  const content = /\bcontent\s*=\s*["']([^"']*)["']/i.exec(meta)?.[1] ?? ''
  const part = (name: string, fallback: number) => Number(new RegExp(`(?:^|[\\s,])${name}\\s*=\\s*(\\d{1,4})`).exec(content)?.[1] ?? fallback)
  return {
    width: clampSize(part('width', MENU_BAR_DEFAULT.width), 200, 640),
    height: clampSize(part('height', MENU_BAR_DEFAULT.height), 120, 720),
  }
}

export const APP_ICON_FILE = 'icon.svg'
export const MAX_APP_ICON_BYTES = 64 * 1024

export interface AppIcon {
  hash: string
  svg: string
}

export interface AppVersionView {
  number: number
  state: AppVersionState
  error: string | null
  message: string
  createdAt: number
  createdBy: Attribution
  permissionsNotice: string | null
  operationCount: number
  hasUi: boolean
  revision: string
  protocol: number
  buildMs: number | null
  activations: AppVersionActivation[]
}

export interface AppVersionActivation {
  at: number
  by: Attribution
  previous: number | null
}

export interface AppRevisionStats {
  files: number
  additions: number
  deletions: number
}

export interface AppRevisionView {
  commit: string
  message: string
  savedAt: number
  versions: number[]
  stats: AppRevisionStats
}

export interface AppBuildLog {
  version: number
  log: string
  buildMs: number | null
}

export interface AppDeployReceipt {
  app: AppSummary
  version: number
  active: boolean
  error: string | null
}

export interface AppScheduleView {
  name: string
  trigger: AppScheduleTrigger
  run: string
  enabled: boolean
  nextRunAt: number | null
  lastRunAt: number | null
  lastOutcome: 'ok' | 'failed' | null
  lastError: string | null
}

export interface AppScheduleCalendar {
  edges: number[]
  keptSince: number | null
  lanes: AppScheduleLane[]
}

export interface AppScheduleLane {
  name: string
  spans: AppScheduleSpan[]
  upcoming: number[]
}

export interface AppScheduleSpan {
  ok: number
  failed: number
  running: number
  planned: number
  lastRunAt: number | null
  lastOutcome: AppCallOutcome | null
}

export interface AppNameChanges {
  added: string[]
  removed: string[]
}

export interface AppDeployPreflight {
  commit: string
  against: number | null
  buildError: string | null
  network: AppNameChanges
  readPaths: AppNameChanges
  writePaths: AppNameChanges
  models: AppNameChanges
  integrations: AppNameChanges
  operations: AppNameChanges
  workflows: AppNameChanges
  schedules: AppNameChanges
  webhooks: AppNameChanges
  signals: AppNameChanges
  secretsMissing: { name: string; label: string }[]
}

export interface AppWebhookView {
  name: string
  run: string
  webhookId: string | null
  enabled: boolean
  reach: WebhookReach
  url: string | null
  secret: string | null
  problem: string | null
}

export const appCallerRoleSchema = z.enum(['owner', 'editor', 'viewer'])
export type AppCallerRole = z.infer<typeof appCallerRoleSchema>

export const appCallerUserSchema = z.object({ id: z.string().min(1), name: z.string() })
export type AppCallerUser = z.infer<typeof appCallerUserSchema>

export const appCallerSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('ui'), user: appCallerUserSchema.optional(), role: appCallerRoleSchema.optional() }),
  z.object({ kind: z.literal('agent'), sessionId: z.string().nullable() }),
  z.object({ kind: z.literal('schedule'), name: z.string() }),
  z.object({ kind: z.literal('webhook'), webhookId: z.string() }),
  z.object({ kind: z.literal('workflow'), runId: z.string(), workflow: z.string(), step: z.string() }),
  z.object({ kind: z.literal('model'), callId: z.string() }),
])
export type AppCaller = z.infer<typeof appCallerSchema>
export type AppCallerKind = AppCaller['kind']
export const APP_CALLER_KINDS = ['ui', 'agent', 'schedule', 'webhook', 'workflow', 'model'] as const satisfies readonly AppCallerKind[]

export type AppCallOutcome = 'running' | 'ok' | 'failed'

export type AppCallKind = 'operation' | 'model'

export interface AppCallView {
  id: string
  version: number
  kind: AppCallKind
  operation: string
  caller: AppCaller
  startedAt: number
  finishedAt: number | null
  outcome: AppCallOutcome
  error: string | null
  durationMs: number | null
  logCount: number
  spanCount: number
  traceId: string | null
  spanId: string | null
}

export const appLogLineSchema = z.object({
  atMs: z.number(),
  level: z.enum(['debug', 'log', 'info', 'warn', 'error']),
  text: z.string(),
})
export type AppLogLine = z.infer<typeof appLogLineSchema>

export const appSpanSchema = z.object({
  kind: z.enum(['fetch', 'tool', 'sql', 'file', 'signal', 'workflow', 'step', 'model']),
  name: z.string(),
  startMs: z.number(),
  durationMs: z.number(),
  ok: z.boolean(),
  detail: z.string().optional(),
  attributes: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
})
export type AppSpan = z.infer<typeof appSpanSchema>

export interface AppCallDetail extends AppCallView {
  input: string | null
  inputTruncated: boolean
  resultBytes: number | null
  errorStack: string | null
  logs: AppLogLine[]
  logsTruncated: boolean
  spans: AppSpan[]
  runId: string | null
}

export interface AppOperationMetrics {
  operation: string
  calls: number
  failed: number
  p50Ms: number | null
  p95Ms: number | null
  lastAt: number | null
}

export interface AppMetrics {
  since: number
  calls: number
  failed: number
  p50Ms: number | null
  p95Ms: number | null
  hours: { start: number; calls: number; failed: number }[]
  operations: AppOperationMetrics[]
}

export interface AppCallStats {
  since: number
  until: number
  bucketMs: number
  calls: number
  failed: number
  p50Ms: number | null
  p95Ms: number | null
  buckets: { start: number; calls: number; failed: number }[]
}


export interface AppFileView {
  id: string
  name: string
  type: string
  size: number
  createdAt: number
  createdBy: AppCallerKind
}


export type AppRunState = 'running' | 'sleeping' | 'succeeded' | 'failed' | 'terminated'
export const APP_RUN_STATES = ['running', 'sleeping', 'succeeded', 'failed', 'terminated'] as const satisfies readonly AppRunState[]

export interface AppRunView {
  id: string
  workflow: string
  state: AppRunState
  startedAt: number
  updatedAt: number
  finishedAt: number | null
  wakeAt: number | null
  error: string | null
  startedBy: AppCaller
  stepCount: number
  version: number | null
  dismissedAt: number | null
}

export const APP_STEP_KINDS = ['do', 'sleep', 'query', 'mutation', 'model'] as const
export type AppStepKind = (typeof APP_STEP_KINDS)[number]
export type AppStepState = 'running' | 'done' | 'failed' | 'sleeping'

export interface AppStepView {
  name: string
  kind: AppStepKind
  state: AppStepState
  attempts: number
  startedAt: number
  finishedAt: number | null
  wakeAt: number | null
  error: string | null
  result: string | null
  resultTruncated: boolean
  tries?: AppStepTry[]
  retryPolicy?: AppStepRetryPolicy | null
}

export interface AppStepTry {
  attempt: number
  startedAt: number
  durationMs: number
  ok: boolean
  error: string | null
}

export interface AppStepRetryPolicy {
  limit: number
  delayMs: number
  backoff: 'constant' | 'linear' | 'exponential'
  timeoutMs: number
}

export interface AppRunDetail extends AppRunView {
  input: string
  result: string | null
  key: string | null
  steps: AppStepView[]
}


const signalTemplateSchema = z.string().max(8000).default('')

export const appSignalActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('notify') }),
  z.object({ type: z.literal('send_to_session'), template: signalTemplateSchema, sessionId: z.string().min(1) }),
  z.object({ type: z.literal('run_automation'), template: signalTemplateSchema, automationId: z.string().min(1) }),
])
export type AppSignalAction = z.infer<typeof appSignalActionSchema>
export type AppSignalActionType = AppSignalAction['type']

export interface AppSignalActionView {
  id: string
  signal: string
  enabled: boolean
  action: AppSignalAction
  delivered7d: number
  failed7d: number
}

export interface AppSignalEmitter {
  kind: 'operation' | 'workflow'
  name: string
}

export interface AppSignalView {
  name: string
  description: string
  payload: AppJsonSchema
  actions: AppSignalActionView[]
  lastEmittedAt: number | null
  count24h: number
  count7d: number
  emittedBy: AppSignalEmitter | null
}

export const appSignalDeliverySchema = z.object({
  actionId: z.string(),
  type: z.enum(['notify', 'send_to_session', 'run_automation']),
  status: z.enum(['delivered', 'failed', 'throttled']),
  detail: z.string().nullable(),
  sessionId: z.string().optional(),
})
export type AppSignalDelivery = z.infer<typeof appSignalDeliverySchema>

export interface AppSignalOccurrence {
  id: string
  name: string
  payload: string
  emittedAt: number
  callId: string | null
  runId: string | null
  deliveries: AppSignalDelivery[]
}

export interface AppSignalOccurredEvent {
  appId: string
  occurrence: AppSignalOccurrence
}

export interface AppSessionLink {
  sessionId: string
  title: string | null
  linkedAt: number
  provider: AgentId | null
  status: SessionRecordStatus | null
  lastActivityAt: number | null
}

export interface AppVersionDiff {
  version: number
  base: number | null
  patch: string
  truncated: boolean
}

export interface AppRevisionDiff {
  commit: string
  base: string | null
  patch: string
  truncated: boolean
}

export interface AppStepSource {
  version: number
  path: string
  line: number
  column: number
  text: string
}

export type AppsChangedEvent =
  | { kind: 'saved'; app: AppSummary;  deployedBySessionId?: string }
  | { kind: 'deleted'; appId: string }

export const APP_ACTIVITY_KINDS = ['calls', 'runs', 'signals', 'files', 'models', 'deployment'] as const
export type AppActivityKind = (typeof APP_ACTIVITY_KINDS)[number]
export interface AppActivityEvent {
  appId: string
  kinds: AppActivityKind[]
}


export const appRequestSchema = z.object({ appId: z.string().min(1) })
export type AppRequest = z.infer<typeof appRequestSchema>

export const appUiRequestSchema = appRequestSchema.extend({ page: z.enum(APP_UI_PAGES).optional() })
export type AppUiRequest = z.infer<typeof appUiRequestSchema>

export const appCallRequestSchema = appRequestSchema.extend({
  name: appCallNameSchema,
  argumentsJson: z.string().max(MCP_APP_MAX_DATA_BYTES),
})
export type AppCallRequest = z.infer<typeof appCallRequestSchema>

export const appVersionRequestSchema = appRequestSchema.extend({ version: z.number().int().min(1) })
export type AppVersionRequest = z.infer<typeof appVersionRequestSchema>

const commitSchema = z.string().regex(/^[a-f0-9]{40}$/)

export const appRevisionRequestSchema = appRequestSchema.extend({
  commit: commitSchema,
  against: commitSchema.optional(),
})
export type AppRevisionRequest = z.infer<typeof appRevisionRequestSchema>

export const appStepSourceRequestSchema = appRequestSchema.extend({
  workflow: declaredNameSchema,
  step: z.string().min(1).max(200),
  version: z.number().int().min(1).optional(),
})
export type AppStepSourceRequest = z.infer<typeof appStepSourceRequestSchema>

export const appDeployRequestSchema = appRequestSchema.extend({ commit: commitSchema.optional() })
export type AppDeployRequest = z.infer<typeof appDeployRequestSchema>

export const appDeployPreflightRequestSchema = appRequestSchema.extend({ commit: commitSchema })
export type AppDeployPreflightRequest = z.infer<typeof appDeployPreflightRequestSchema>

export const appAgentAccessRequestSchema = appRequestSchema.extend({ enabled: z.boolean() })
export type AppAgentAccessRequest = z.infer<typeof appAgentAccessRequestSchema>

export const appOperationAgentSettingRequestSchema = appRequestSchema.extend({ operation: declaredNameSchema, setting: appOperationAgentSettingSchema.nullable() })
export type AppOperationAgentSettingRequest = z.infer<typeof appOperationAgentSettingRequestSchema>

export const appUpdateSchema = z.object({
  name: z.string().max(80).nullable().optional(),
  description: z.string().max(1000).nullable().optional(),
  colorHue: z.number().int().min(0).max(359).nullable().optional(),
}).strict()
export type AppUpdate = z.infer<typeof appUpdateSchema>
export const appUpdateRequestSchema = appRequestSchema.extend({ patch: appUpdateSchema })
export type AppUpdateRequest = z.infer<typeof appUpdateRequestSchema>

export const appScheduleRequestSchema = appRequestSchema.extend({ name: declaredNameSchema })
export type AppScheduleRequest = z.infer<typeof appScheduleRequestSchema>

export const appScheduleSetRequestSchema = appScheduleRequestSchema.extend({ enabled: z.boolean() })
export type AppScheduleSetRequest = z.infer<typeof appScheduleSetRequestSchema>

export const APP_SCHEDULE_CALENDAR_MAX_MS = 35 * 24 * 60 * 60_000

export const appScheduleCalendarRequestSchema = appRequestSchema.extend({
  edges: z.array(z.number().int().min(0)).min(2).max(49),
}).refine(({ edges }) => edges.every((edge, index) => index === 0 || edge > edges[index - 1]), { message: 'The edges of the calendar go up.' })
  .refine(({ edges }) => edges[edges.length - 1] - edges[0] <= APP_SCHEDULE_CALENDAR_MAX_MS, { message: 'A calendar is at most five weeks long.' })
export type AppScheduleCalendarRequest = z.infer<typeof appScheduleCalendarRequestSchema>

export const appSecretSetRequestSchema = appRequestSchema.extend({
  name: declaredNameSchema,
  value: z.string().min(1).max(8192).nullable(),
  item: z.object({ id: z.string().min(1).max(64), field: z.string().min(1).max(64) }).strict().optional(),
})
export type AppSecretSetRequest = z.infer<typeof appSecretSetRequestSchema>

export const appConfigSetRequestSchema = appRequestSchema.extend({ name: declaredNameSchema, value: z.union([z.string().max(2000), z.number(), z.boolean()]).nullable() })
export type AppConfigSetRequest = z.infer<typeof appConfigSetRequestSchema>

export const APP_CALL_QUERY_FIELDS = ['operation', 'caller', 'outcome', 'version', 'run', 'error', 'text'] as const
export type AppCallQueryField = (typeof APP_CALL_QUERY_FIELDS)[number]
export const appCallTermSchema = z.object({ field: z.enum(APP_CALL_QUERY_FIELDS), value: z.string().trim().min(1).max(200), not: z.boolean().optional() })
export type AppCallTerm = z.infer<typeof appCallTermSchema>

const appCallFilterFields = {
  operation: z.string().min(1).max(64).optional(),
  outcome: z.enum(['running', 'ok', 'failed']).optional(),
  callerKind: z.enum(APP_CALLER_KINDS).optional(),
  runId: z.string().min(1).optional(),
  search: z.string().trim().min(1).max(200).optional(),
  kind: z.enum(['operation', 'model']).optional(),
  since: z.number().optional(),
  until: z.number().optional(),
  match: z.array(z.array(appCallTermSchema).min(1).max(16)).max(16).optional(),
}

export const appCallsRequestSchema = appRequestSchema.extend({
  limit: z.number().int().min(1).max(500).optional(),
  ...appCallFilterFields,
  before: z.number().optional(),
})
export type AppCallsRequest = z.infer<typeof appCallsRequestSchema>

export const appCallStatsRequestSchema = appRequestSchema.extend(appCallFilterFields)
export type AppCallStatsRequest = z.infer<typeof appCallStatsRequestSchema>

export const appCallReadRequestSchema = appRequestSchema.extend({ callId: z.string().min(1) })
export type AppCallReadRequest = z.infer<typeof appCallReadRequestSchema>

export const appRunsRequestSchema = appRequestSchema.extend({
  state: z.enum(APP_RUN_STATES).optional(),
  limit: z.number().int().min(1).max(200).optional(),
})
export type AppRunsRequest = z.infer<typeof appRunsRequestSchema>

export const appRunRequestSchema = appRequestSchema.extend({ runId: z.string().min(1) })
export type AppRunRequest = z.infer<typeof appRunRequestSchema>

export const appSignalOccurrencesRequestSchema = appRequestSchema.extend({
  signal: appSignalNameSchema.optional(),
  limit: z.number().int().min(1).max(200).optional(),
})
export type AppSignalOccurrencesRequest = z.infer<typeof appSignalOccurrencesRequestSchema>

export const appSignalActionSaveRequestSchema = appRequestSchema.extend({
  actionId: z.string().min(1).optional(),
  signal: appSignalNameSchema,
  enabled: z.boolean(),
  action: appSignalActionSchema,
})
export type AppSignalActionSaveRequest = z.infer<typeof appSignalActionSaveRequestSchema>

export const appSignalActionRequestSchema = appRequestSchema.extend({ actionId: z.string().min(1) })
export type AppSignalActionRequest = z.infer<typeof appSignalActionRequestSchema>

export const appWebhookRequestSchema = appRequestSchema.extend({ name: declaredNameSchema })
export type AppWebhookRequest = z.infer<typeof appWebhookRequestSchema>

export const appFileRequestSchema = appRequestSchema.extend({ fileId: z.string().min(1) })
export type AppFileRequest = z.infer<typeof appFileRequestSchema>

export const appSessionRequestSchema = appRequestSchema.extend({ sessionId: z.string().min(1) })
export type AppSessionRequest = z.infer<typeof appSessionRequestSchema>
