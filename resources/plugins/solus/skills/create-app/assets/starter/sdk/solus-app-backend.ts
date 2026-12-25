




import { z } from 'zod'

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json }

export type SqlValue = string | number | bigint | null | Uint8Array

export interface SqlRows<Row> {
  all(): Row[]
  one(): Row | null
  readonly rowsWritten: number
}

export interface Sql {
  exec<Row = { [column: string]: SqlValue }>(text: string, ...values: SqlValue[]): SqlRows<Row>
  transaction<T>(run: () => T): T
}

export type Caller =
  | { kind: 'ui'; user?: { id: string; name: string }; role?: 'owner' | 'editor' | 'viewer' }
  | { kind: 'agent'; sessionId: string | null }
  | { kind: 'schedule'; name: string }
  | { kind: 'webhook'; webhookId: string }
  | { kind: 'workflow'; runId: string; workflow: string; step: string }
  | { kind: 'model'; callId: string }

export type IntegrationTool = <T = Json>(input?: object) => Promise<T>

export interface AppFile {
  id: string
  name: string
  type: string
  size: number
  createdAt: number
}

export interface Files {
  dir: string
  list(): Promise<AppFile[]>
  get(id: string): Promise<AppFile | null>
  path(id: string): string
  read(id: string): Promise<Uint8Array>
  text(id: string): Promise<string>
  write(name: string, data: string | Uint8Array, type?: string): Promise<AppFile>
  remove(id: string): Promise<void>
}

export interface WorkflowRun {
  id: string
  workflow: string
  state: 'running' | 'sleeping' | 'succeeded' | 'failed' | 'terminated'
  startedAt: number
  finishedAt: number | null
  error: string | null
  result: Json | null
}

export interface Workflows {
  start(name: string, input?: object, options?: { key?: string }): Promise<WorkflowRun>
  get(runId: string): Promise<WorkflowRun | null>
  list(options?: { workflow?: string; limit?: number }): Promise<WorkflowRun[]>
  terminate(runId: string): Promise<WorkflowRun>
}

export interface Signals {
  emit(name: string, payload: object): void
}

export interface ModelRequest<Output extends z.ZodType | undefined = undefined> {
  prompt: string
  input?: Json
  tools?: string[]
  output?: Output
  effort?: 'low' | 'medium' | 'high'
  timeoutSeconds?: number
}

export interface ModelCall {
  id: string
  setting: string
  provider: string | null
  model: string | null
  status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled'
  text: string
  steps: { tool: string; state: 'running' | 'done' | 'failed'; startedAt: number; endedAt: number | null; error: string | null }[]
  result: Json | null
  error: string | null
  usage: { inputTokens?: number; outputTokens?: number; costUsd?: number } | null
  createdAt: number
  startedAt: number | null
  endedAt: number | null
}

export interface Models {
  start(setting: string, request: ModelRequest<z.ZodType | undefined>): Promise<{ id: string }>
  get(id: string): Promise<ModelCall | null>
  list(options?: { status?: ModelCall['status']; limit?: number }): Promise<ModelCall[]>
  cancel(id: string): Promise<ModelCall>
}

export type ConfigValue = string | number | boolean

export type ConfigField =
  | { type: 'text'; label: string; description?: string; default: string; multiline?: boolean }
  | { type: 'number'; label: string; description?: string; default: number; min?: number; max?: number; integer?: boolean }
  | { type: 'boolean'; label: string; description?: string; default: boolean }
  | { type: 'choice'; label: string; description?: string; default: string; options: { value: string; label: string }[] }
  | { type: 'model'; label: string; description?: string; default?: string }

export interface Context {
  sql: Sql
  secrets: { readonly [name: string]: string | undefined }
  config: { readonly [name: string]: ConfigValue }
  tools: { readonly [slug: string]: { readonly [tool: string]: IntegrationTool } }
  files: Files
  signals: Signals
  workflows: Workflows
  models: Models
  caller: Caller
}

export interface AnyOperation {
  kind: 'query' | 'mutation'
  description: string
  input: z.ZodType
  output?: z.ZodType
  timeoutSeconds?: number
  requiresApproval?: boolean
  handler(ctx: Context, input: never): unknown
}

export interface Operation<Kind extends 'query' | 'mutation', Input, Output> extends AnyOperation {
  kind: Kind
  readonly inputType?: Input
  readonly outputType?: Output
}

interface OperationOptions<Schema extends z.ZodType, OutputSchema extends z.ZodType> {
  description?: string
  input?: Schema
  output?: OutputSchema
  timeoutSeconds?: number
  requiresApproval?: boolean
}

type EmptyInput = z.ZodObject<{}>

function operation<Kind extends 'query' | 'mutation', Schema extends z.ZodType, OutputSchema extends z.ZodType, Output>(
  kind: Kind,
  options: OperationOptions<Schema, OutputSchema>,
  handler: (ctx: Context, input: z.output<Schema>) => Output,
): Operation<Kind, z.input<Schema>, Awaited<Output>> {
  return {
    kind,
    description: options.description ?? '',
    input: options.input ?? z.object({}),
    ...(options.output ? { output: options.output } : {}),
    ...(options.timeoutSeconds ? { timeoutSeconds: options.timeoutSeconds } : {}),
    ...(options.requiresApproval !== undefined ? { requiresApproval: options.requiresApproval } : {}),
    handler: handler as (ctx: Context, input: never) => unknown,
  }
}

export function query<Schema extends z.ZodType = EmptyInput, OutputSchema extends z.ZodType = z.ZodType, Output = unknown>(
  options: OperationOptions<Schema, OutputSchema>,
  handler: (ctx: Context, input: z.output<Schema>) => Output,
): Operation<'query', z.input<Schema>, Awaited<Output>> {
  return operation('query', options, handler)
}

export function mutation<Schema extends z.ZodType = EmptyInput, OutputSchema extends z.ZodType = z.ZodType, Output = unknown>(
  options: OperationOptions<Schema, OutputSchema>,
  handler: (ctx: Context, input: z.output<Schema>) => Output,
): Operation<'mutation', z.input<Schema>, Awaited<Output>> {
  return operation('mutation', options, handler)
}

export interface OperationMap {
  [name: string]: AnyOperation
}


export type Duration = number | `${number} ${'second' | 'seconds' | 'minute' | 'minutes' | 'hour' | 'hours' | 'day' | 'days'}`

export interface StepOptions {
  retries?: { limit: number; delay?: Duration; backoff?: 'constant' | 'linear' | 'exponential' }
  timeout?: Duration
}

export interface StepContext {
  signal: AbortSignal
  attempt: number
  idempotencyKey: string
  secrets: Context['secrets']
  config: Context['config']
  tools: Context['tools']
  files: Files
  signals: Signals
}

export interface Step {
  do<T>(name: string, fn: (step: StepContext) => T | Promise<T>): Promise<T>
  do<T>(name: string, options: StepOptions, fn: (step: StepContext) => T | Promise<T>): Promise<T>
  sleep(name: string, duration: Duration): Promise<void>
  sleepUntil(name: string, time: number | Date): Promise<void>
  runQuery<T = Json>(name: string, operation: string, input?: object): Promise<T>
  runMutation<T = Json>(name: string, operation: string, input?: object): Promise<T>
  model<Output extends z.ZodType | undefined = undefined>(name: string, setting: string, request: ModelRequest<Output>): Promise<Output extends z.ZodType ? z.output<Output> : string>
}

export interface WorkflowContext {
  runId: string
  step: Step
}

export interface AnyWorkflow {
  description: string
  input: z.ZodType
  handler(ctx: WorkflowContext, input: never): unknown
}

export function workflow<Schema extends z.ZodType = EmptyInput>(
  options: { description?: string; input?: Schema },
  handler: (ctx: WorkflowContext, input: z.output<Schema>) => unknown,
): AnyWorkflow {
  return { description: options.description ?? '', input: options.input ?? z.object({}), handler: handler as (ctx: WorkflowContext, input: never) => unknown }
}

export class NonRetryableError extends Error {
  override name = 'NonRetryableError'
}


export interface SignalNotification {
  thread: string
  title: string
  text?: string
  route?: string
  needsYou?: boolean
  resolves?: boolean
  actions?: { label: string; operation: string; input?: { [key: string]: Json }; resolves?: boolean }[]
}

export interface AnySignal {
  description: string
  payload: z.ZodType
  notification?: SignalNotification
}

export function signal<Schema extends z.ZodType>(options: { description?: string; payload: Schema; notification?: SignalNotification }): AnySignal {
  return { description: options.description ?? '', payload: options.payload, notification: options.notification }
}

type MutationName<Operations extends OperationMap> = { [Name in keyof Operations]: Operations[Name] extends { kind: 'mutation' } ? Name : never }[keyof Operations] & string

export type ScheduleDeclaration<Operations extends OperationMap> =
  | { every: { minutes: number }; run: MutationName<Operations>; input?: { [key: string]: Json } }
  | { cron: string; timezone?: string; run: MutationName<Operations>; input?: { [key: string]: Json } }

export type WebhookValueSource =
  | { kind: 'header'; name: string }
  | { kind: 'header_part'; name: string; key: string; separator: ',' | ';' }
  | { kind: 'bearer' }

interface WebhookSignedCheck {
  signedText: string
  signature: { source: WebhookValueSource; format: { encoding: 'hex' | 'base64'; prefix?: string; listSeparator?: string } }
  timestamp?: { source: WebhookValueSource; toleranceSeconds: number }
}

export type WebhookVerification =
  | ({ scheme: 'hmac'; algorithm: 'sha256' | 'sha1' | 'sha512' } & WebhookSignedCheck)
  | ({ scheme: 'public_key'; algorithm: 'ed25519' | 'ecdsa-p256'; publicKey: string } & WebhookSignedCheck)
  | { scheme: 'token'; source: WebhookValueSource }
  | { scheme: 'jwt'; source: WebhookValueSource; issuer: string; audience: string; jwksUrl: string }
  | { scheme: 'standard_webhooks' }
  | { scheme: 'none'; reason: string }

export interface WebhookDeclaration<Operations extends OperationMap> {
  verify: WebhookVerification
  replayKey?: string
  run: MutationName<Operations>
}

export const webhookRequest = z.object({
  headers: z.record(z.string(), z.string()),
  query: z.record(z.string(), z.string()),
  body: z.unknown(),
})

export interface AppPermissions {
  network?: string[]
  files?: { read?: string[]; write?: string[] }
}

export interface AppInput<Operations extends OperationMap, Config extends { [name: string]: ConfigField } = {}> {
  name: string
  description?: string
  instructions?: string
  ui?: boolean
  permissions?: AppPermissions
  integrations?: string[]
  appIntegrations?: string[]
  secrets?: { [name: string]: { label: string; description?: string } }
  config?: Config
  operations?: Operations
  schedules?: { [name: string]: ScheduleDeclaration<Operations> }
  webhooks?: { [name: string]: WebhookDeclaration<Operations> }
  workflows?: { [name: string]: AnyWorkflow }
  signals?: { [name: string]: AnySignal }
}

export interface AppDefinition<Operations extends OperationMap, Config extends { [name: string]: ConfigField } = {}> extends AppInput<Operations, Config> {
  operations: Operations
  descriptor(): { [key: string]: Json }
}

function triggerOf(schedule: { every: { minutes: number } } | { cron: string; timezone?: string }): { [key: string]: Json } {
  if ('every' in schedule) return { type: 'interval', everyMinutes: schedule.every.minutes }
  return schedule.timezone ? { type: 'cron', expr: schedule.cron, timezone: schedule.timezone } : { type: 'cron', expr: schedule.cron }
}

export function defineApp<Operations extends OperationMap = {}, Config extends { [name: string]: ConfigField } = {}>(definition: AppInput<Operations, Config>): AppDefinition<Operations, Config> {
  const operations = definition.operations ?? ({} as Operations)
  return {
    ...definition,
    operations,
    descriptor: () => ({
      solusApp: 4,
      name: definition.name,
      description: definition.description ?? '',
      instructions: definition.instructions ?? '',
      permissions: {
        network: definition.permissions?.network ?? [],
        files: { read: definition.permissions?.files?.read ?? [], write: definition.permissions?.files?.write ?? [] },
      },
      integrations: [...(definition.integrations ?? []), ...(definition.appIntegrations ?? [])],
      appIntegrations: definition.appIntegrations ?? [],
      secrets: Object.entries(definition.secrets ?? {}).map(([name, secret]) => ({ name, label: secret.label, description: secret.description ?? '' })),
      config: Object.entries(definition.config ?? {}).map(([name, field]) => JSON.parse(JSON.stringify({ name, ...field, description: field.description ?? '' })) as { [key: string]: Json }),
      operations: Object.entries(operations).map(([name, declared]) => ({
        name,
        kind: declared.kind,
        description: declared.description,
        input: z.toJSONSchema(declared.input, { target: 'draft-7', io: 'input' }) as { [key: string]: Json },
        ...(declared.output ? { output: z.toJSONSchema(declared.output, { target: 'draft-7', io: 'output' }) as { [key: string]: Json } } : {}),
        ...(declared.timeoutSeconds ? { timeoutSeconds: declared.timeoutSeconds } : {}),
        ...(declared.requiresApproval !== undefined ? { requiresApproval: declared.requiresApproval } : {}),
      })),
      schedules: Object.entries(definition.schedules ?? {}).map(([name, schedule]) => ({
        name,
        trigger: triggerOf(schedule),
        run: schedule.run,
        input: schedule.input ?? {},
      })),
      webhooks: Object.entries(definition.webhooks ?? {}).map(([name, webhook]) => ({
        name,
        verify: webhook.verify as unknown as { [key: string]: Json },
        ...(webhook.replayKey ? { replayKey: webhook.replayKey } : {}),
        run: webhook.run,
      })),
      workflows: Object.entries(definition.workflows ?? {}).map(([name, declared]) => ({
        name,
        description: declared.description,
        input: z.toJSONSchema(declared.input, { target: 'draft-7', io: 'input' }) as { [key: string]: Json },
      })),
      signals: Object.entries(definition.signals ?? {}).map(([name, declared]) => ({
        name,
        description: declared.description,
        payload: z.toJSONSchema(declared.payload, { target: 'draft-7', io: 'input' }) as { [key: string]: Json },
        ...(declared.notification ? { notification: JSON.parse(JSON.stringify(declared.notification)) as { [key: string]: Json } } : {}),
      })),
    }),
  }
}
