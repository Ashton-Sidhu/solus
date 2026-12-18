import { z } from 'zod'
import { apiDatetimeSchema, apiPageSchema } from './api-fields'
import { organizationInsightsTurnDetailSchema } from './organization-insights'
import { repositoryKeyFromRemoteUrl } from './repository-key'
import { outputSchemaProblem, runOutputJsonSchema } from './run-output-schema'
import { googleApiKeySchema } from './seats'
import { serviceIdSchema, serviceInstallationIdSchema } from './services'
import { permissionModeSchema, reasoningEffortSchema } from './settings'
import { projectRepositorySchema } from './shared-projects'
import { pageCursorSchema, pageLimitSchema } from './solus-api/queries'
import { agentIdSchema } from './types'
import { hostIdSchema } from './uplink'

export const OPEN_RUN_STATUSES = ['waiting_for_host', 'starting', 'queued', 'running', 'waiting_for_input', 'rate_limited'] as const
export const ENDED_RUN_STATUSES = ['completed', 'failed', 'cancelled', 'expired'] as const
export const runStatusSchema = z.enum([...OPEN_RUN_STATUSES, ...ENDED_RUN_STATUSES])
export type RunStatus = z.infer<typeof runStatusSchema>

export function isEndedRun(status: RunStatus): boolean {
  return ENDED_RUN_STATUSES.some((ended) => ended === status)
}

export const RUN_STATUS_LABELS = {
  waiting_for_host: 'Waiting for a host',
  starting: 'Starting',
  queued: 'In the queue of the session',
  running: 'Running',
  waiting_for_input: 'Waiting for an answer',
  rate_limited: 'Waiting for the agent provider',
  completed: 'Completed',
  failed: 'Failed',
  cancelled: 'Cancelled',
  expired: 'No host took it',
} as const satisfies Record<RunStatus, string>

export const runErrorCodeSchema = z.enum([
  'host_lost', 'host_restarted', 'machine_failed', 'admission_refused', 'agent_sign_in_required', 'agent_not_available', 'tools_not_available', 'policy_refused',
  'repository_not_available', 'ref_not_found', 'workspace_dirty', 'session_busy', 'session_ended', 'session_moved', 'input_requested',
  'input_not_answered', 'time_limit', 'output_not_valid', 'output_check_timed_out', 'output_check_failed', 'agent_error', 'not_started_in_time',
])
export type RunErrorCode = z.infer<typeof runErrorCodeSchema>

export const runIdSchema = z.string().regex(/^run_[0-9a-f]{32}$/)

export const RUN_ISOLATIONS = ['worktree', 'shared'] as const
export const runIsolationSchema = z.enum(RUN_ISOLATIONS)
export type RunIsolation = z.infer<typeof runIsolationSchema>
export const DEFAULT_RUN_ISOLATION: RunIsolation = 'worktree'

export const runWorkspaceKindSchema = z.enum(['none', 'project', 'repository'])
export type RunWorkspaceKind = z.infer<typeof runWorkspaceKindSchema>

export const DEFAULT_RUN_START_SECONDS = 900
export const RUN_PROMPT_MAX = 200_000
export const RUN_INSTRUCTIONS_MAX = 32 * 1024
export const RUN_ATTACHMENTS_MAX = 10
export const RUN_ATTACHMENT_BYTES_MAX = 8 * 1024 * 1024
export const RUN_MCP_SERVERS_MAX = 8
export const RUN_METADATA_KEYS_MAX = 32
export const RUN_RESULT_TEXT_MAX = 64 * 1024
export const RUN_STRUCTURED_MAX = 256 * 1024
export const RUN_EVENTS_MAX = 2_000
export const RUN_EVENT_BYTES_MAX = 2 * 1024 * 1024
export const RUN_TRACES_MAX = 100
export const RUN_REQUEST_BYTES_MAX = 12 * 1024 * 1024

const fileNameSchema = z.string().min(1).max(255)
  .refine((name) => !/[/\\]/.test(name) && name !== '.' && name !== '..' && !name.includes('\0'), { message: 'A file name has no path.' })

const base64Schema = z.string().min(1)
  .refine((data) => data.length % 4 === 0 && !/[^A-Za-z0-9+/]/.test(data.replace(/={1,2}$/, '')), { message: 'The data is not base64.' })

export const runAttachmentSchema = z.object({
  name: fileNameSchema,
  mediaType: z.string().max(200).regex(/^[\w.+-]+\/[\w.+-]+$/),
  data: base64Schema.meta({ description: 'The content of the file in base64.' }),
}).strict()
export type RunAttachment = z.infer<typeof runAttachmentSchema>

const gitRefSchema = z.string().min(1).max(255).regex(/^(?!-)[^\s\\~^:?*[\0]+$/)
  .meta({ description: 'A branch, a tag, a full ref such as `refs/pull/12/head`, or a commit.' })

const isStorable = (text: string): boolean => !/[\0\p{Surrogate}]/u.test(text)
const storableMessage = { message: 'The text has a character that Solus cannot keep.' }

const onBusySchema = z.enum(['queue', 'steer', 'reject'])
const onInputRequestSchema = z.enum(['wait', 'deny', 'fail'])

const runSessionRequestSchema = z.object({
  id: z.string().min(1).max(200).optional().meta({ description: 'The Solus id of a session that this installation started. Continue it.' }),
  externalId: z.string().min(1).max(256).refine(isStorable, storableMessage).optional()
    .meta({ description: 'Your name of the session. Solus starts the session with the first run that has this name, and each later run continues it. Do not send `id` with it.' }),
  title: z.string().trim().min(1).max(200).refine(isStorable, storableMessage).optional().meta({ description: 'The title of a new session.' }),
  onBusy: onBusySchema.default('queue')
    .meta({ description: 'What to do when the session works. `queue`: after the present work. `steer`: give the prompt to the present work. `reject`: refuse the run.' }),
}).strict()

const runWorkspaceRequestSchema = z.object({
  kind: runWorkspaceKindSchema.optional(),
  ref: gitRefSchema.optional(),
  projectId: z.string().min(1).max(200).optional(),
  repository: z.string().min(1).max(512).optional().meta({ description: 'A repository, such as `github.com/acme/web`. Solus finds the project of the installation that has it.' }),
  checkouts: z.array(z.object({ repository: z.string().min(1).max(512), ref: gitRefSchema }).strict()).min(1).max(50).optional()
    .meta({ description: 'The ref of each repository. Omit it for the default branch. In a session that exists, a new ref moves the worktree.' }),
  isolation: runIsolationSchema.optional()
    .meta({ description: '`worktree`: the session has its own copy of the files. `shared`: it works in the folder of the host. The default is `worktree`.' }),
}).strict()

export const runAgentSchema = z.object({
  provider: agentIdSchema.optional().meta({ description: 'Omitted: the agent in the settings of the sponsor, for a new session.' }),
  modelId: z.string().trim().min(1).max(200).refine(isStorable, storableMessage).optional().meta({ description: 'Omitted: the model of the session, or the default model of the sponsor for this agent.' }),
  reasoningEffort: reasoningEffortSchema.optional().meta({ description: 'Omitted: the effort of the session, or the effort of the sponsor for this model.' }),
  permissionMode: permissionModeSchema.optional()
    .meta({ description: 'Not above the maximum of the installation. Omitted: the mode of the session, or the default mode of the sponsor, not above the maximum.' }),
})
export type RunAgent = z.infer<typeof runAgentSchema>

const runAgentRequestSchema = runAgentSchema.extend({
  instructions: z.string().max(RUN_INSTRUCTIONS_MAX).optional().meta({ description: 'Your standing instructions for the session. A new value replaces the old one.' }),
  onInputRequest: onInputRequestSchema.default('wait')
    .meta({ description: 'What to do when the agent asks for a permission or an answer. `wait`: the sponsor answers in Solus. `deny`: refuse and continue. `fail`: end the run.' }),
}).strict()

const reservedEnvironmentNames = new Set([
  'PATH', 'HOME', 'SHELL', 'BASH_ENV', 'ENV', 'SHELLOPTS', 'BASHOPTS', 'COMSPEC', 'PATHEXT', 'SYSTEMROOT',
  'NODE_OPTIONS', 'NODE_PATH', 'NODE_EXTRA_CA_CERTS', 'NODE_TLS_REJECT_UNAUTHORIZED', 'SSL_CERT_FILE', 'SSL_CERT_DIR',
  'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'GIT_SSH_COMMAND', 'GIT_EXEC_PATH', 'GIT_SSH', 'GIT_ASKPASS',
  'PYTHONPATH', 'PYTHONHOME', 'RUBYOPT', 'PERL5OPT',
])
const reservedEnvironmentPrefix = /^(SOLUS|CLAUDE|ANTIGRAVITY|ANTHROPIC|CODEX|OPENAI|AZURE|GEMINI|GOOGLE|AWS|CLOUD_ML|VERTEX|DYLD|LD|BASH_FUNC|GIT_CONFIG)_/i

const runEnvironmentSchema = z.record(
  z.string().max(128).regex(/^[A-Za-z_][A-Za-z0-9_]*$/).refine((name) => !reservedEnvironmentNames.has(name.toUpperCase()) && !reservedEnvironmentPrefix.test(name), { message: 'Reserved environment variable.' }),
  z.string().max(32 * 1024).refine(isStorable, storableMessage),
).refine((env) => Object.keys(env).length <= 32, { message: 'At most 32 environment variables.' })

const runMcpServerSchema = z.object({
  name: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/),
  url: z.string().max(2_048).refine((url) => URL.canParse(url) && new URL(url).protocol === 'https:', { message: 'The address is a public HTTPS address.' }),
  bearerToken: z.string().max(32 * 1024).regex(/^[\x21-\x7e]+$/).optional().meta({ description: 'Sent only to this MCP server.' }),
}).strict()
export type RunMcpServer = z.infer<typeof runMcpServerSchema>

const runMetadataSchema = z.record(z.string().min(1).max(64).refine(isStorable, storableMessage), z.string().max(512).refine(isStorable, storableMessage))
  .refine((metadata) => Object.keys(metadata).length <= RUN_METADATA_KEYS_MAX, { message: `At most ${RUN_METADATA_KEYS_MAX} keys.` })

const runDurationSchema = z.number().int().min(60).max(86_400)

export const startRunRequestSchema = z.object({
  session: runSessionRequestSchema.prefault({}),
  input: z.object({
    prompt: z.string().min(1).max(RUN_PROMPT_MAX),
    attachments: z.array(runAttachmentSchema).max(RUN_ATTACHMENTS_MAX).default([]),
  }).strict(),
  workspace: runWorkspaceRequestSchema.optional().meta({ description: 'Where a new session works. Omitted: in no project.' }),
  agent: runAgentRequestSchema.prefault({}),
  hostId: hostIdSchema.optional().meta({ description: 'A new session without a host ID needs a new cloud machine. A continuation stays on its host.' }),
  startWithinSeconds: z.number().int().min(0).max(86_400).default(DEFAULT_RUN_START_SECONDS),
  tools: z.object({ mcpServers: z.array(runMcpServerSchema).max(RUN_MCP_SERVERS_MAX).default([]) }).strict().prefault({}),
  env: runEnvironmentSchema.default({}).meta({ description: 'Environment variables for this run only. Commands can print their values.' }),
  output: z.object({ schema: runOutputJsonSchema }).strict().optional().meta({ description: 'A JSON Schema of an object. `result.structured` then has an object that fits it. At most 64 KiB, with no reference to another document, no recursion, and no `pattern`.' }),
  limits: z.object({ maxDurationSeconds: runDurationSchema.optional() }).strict().prefault({}),
  metadata: runMetadataSchema.default({}).meta({ description: 'Solus gives it back with the run and does not use it.' }),
}).strict()
export type StartRunRequest = z.output<typeof startRunRequestSchema>
export type StartRunInput = z.input<typeof startRunRequestSchema>

export interface RunRequestProblem {
  code: 'run_request_invalid'
  detail: string
}

const invalidRun = (detail: string): RunRequestProblem => ({ code: 'run_request_invalid', detail })

export function workspaceKind(workspace: StartRunRequest['workspace']): RunWorkspaceKind {
  return workspace?.kind ?? (workspace?.repository ? 'repository' : workspace?.projectId ? 'project' : 'none')
}

function workspaceProblem({ workspace }: StartRunRequest): RunRequestProblem | null {
  if (!workspace) return null
  const { projectId, repository, checkouts, isolation } = workspace
  const kind = workspaceKind(workspace)
  if (kind === 'none' && (projectId || repository || checkouts || isolation)) return invalidRun('`workspace.kind: "none"` takes no other field.')
  if (kind === 'project' && !projectId) return invalidRun('`workspace.kind: "project"` needs `workspace.projectId`.')
  if (kind === 'project' && repository) return invalidRun('`workspace.repository` goes with `workspace.kind: "repository"`.')
  if (kind === 'repository' && !repository) return invalidRun('`workspace.kind: "repository"` needs `workspace.repository`.')
  if (repository && !runRepositoryKey(repository)) return invalidRun('`workspace.repository` does not name a repository.')
  return checkoutsProblem(workspace, kind)
}

function checkoutsProblem({ ref, checkouts, isolation }: NonNullable<StartRunRequest['workspace']>, kind: RunWorkspaceKind): RunRequestProblem | null {
  if (isolation === 'shared' && (ref || checkouts)) return invalidRun('A ref or checkout list needs a worktree.')
  if (ref && (kind !== 'repository' || checkouts)) return invalidRun('A ref needs one repository without a checkout list.')
  if (!checkouts) return null
  const keys = checkouts.map((checkout) => runRepositoryKey(checkout.repository))
  if (keys.includes(null)) return invalidRun('An entry of `workspace.checkouts` does not name a repository.')
  return new Set(keys).size === keys.length ? null : invalidRun('`workspace.checkouts` names a repository two times.')
}

export function runRequestProblem(request: StartRunRequest): RunRequestProblem | null {
  const { session, input, tools, output } = request
  if (session.id !== undefined && session.externalId !== undefined) return invalidRun('Send `session.id` or `session.externalId`, not both.')
  const attachmentBytes = input.attachments.reduce((total, { data }) => total + base64Bytes(data), 0)
  if (attachmentBytes > RUN_ATTACHMENT_BYTES_MAX) return invalidRun(`The attachments have more than ${RUN_ATTACHMENT_BYTES_MAX} bytes together.`)
  if (output && session.onBusy === 'steer') return invalidRun('`output.schema` does not go with `session.onBusy: "steer"`.')
  const schemaProblem = output && outputSchemaProblem(output.schema)
  if (schemaProblem) return invalidRun(schemaProblem)
  const { mcpServers } = tools
  if (new Set(mcpServers.map(({ name }) => name)).size !== mcpServers.length) return invalidRun('Each MCP server needs a unique name.')
  return workspaceProblem(request)
}

const base64Bytes = (data: string): number => (data.length / 4) * 3 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0)

export function runRepositoryKey(repository: string): string | null {
  return repositoryKeyFromRemoteUrl(/^[^\s/@:]+\.[^\s/@:]+\/\S+$/.test(repository) ? `https://${repository}` : repository)
}

export const runWorkspaceSchema = z.object({
  kind: runWorkspaceKindSchema,
  projectId: z.string().nullable(),
  repository: z.string().nullable().meta({ description: 'Null with `kind: "none"`. Also null for an administrator who is not the sponsor and cannot see the project.' }),
  isolation: runIsolationSchema.nullable().meta({ description: 'Null with `kind: "none"`.' }),
})
export type RunWorkspace = z.infer<typeof runWorkspaceSchema>

export const runInputRequestSchema = z.object({
  kind: z.enum(['permission', 'question', 'plan']),
  title: z.string().max(500),
})
export type RunInputRequest = z.infer<typeof runInputRequestSchema>

export const runOutputSchema = z.object({
  kind: z.enum(['pull_request', 'changed_files', 'document']),
  title: z.string().max(500),
  url: z.string().max(2_048).nullable(),
})
export type RunOutput = z.infer<typeof runOutputSchema>

export const runResultSchema = z.object({
  text: z.string().max(RUN_RESULT_TEXT_MAX).meta({ description: 'The last reply of the agent.' }),
  structured: z.object({}).loose().refine((value) => JSON.stringify(value).length <= RUN_STRUCTURED_MAX, { message: 'The object is too large.' }).nullable().meta({ description: 'The object that fits `output.schema`.' }),
  outputs: z.array(runOutputSchema).max(200),
})
export type RunResult = z.infer<typeof runResultSchema>

export const runErrorSchema = z.object({ code: runErrorCodeSchema, detail: z.string().max(2_000) })
export type RunError = z.infer<typeof runErrorSchema>

export const serviceRunSchema = z.object({
  id: runIdSchema,
  status: runStatusSchema,
  session: z.object({
    id: z.string().min(1),
    externalId: z.string().nullable().meta({ description: 'Null when the session has no name. An administrator who is not the sponsor gets null.' }),
    created: z.boolean().meta({ description: 'True when this run made the session.' }),
  }),
  hostId: hostIdSchema.nullable(),
  workspace: runWorkspaceSchema,
  agent: runAgentSchema.meta({ description: 'Requested agent settings. The host applies defaults for omitted fields.' }),
  limits: z.object({ maxDurationSeconds: z.number().int() }),
  metadata: z.record(z.string(), z.string()).nullable().meta({ description: 'An administrator who is not the sponsor gets null.' }),
  createdAt: apiDatetimeSchema,
  startBefore: apiDatetimeSchema,
  startedAt: apiDatetimeSchema.nullable(),
  endedAt: apiDatetimeSchema.nullable(),
  cancelRequested: z.boolean(),
  inputRequest: runInputRequestSchema.extend({ title: z.string().max(500).nullable().meta({ description: 'An administrator who is not the sponsor gets null.' }) }).nullable().meta({ description: 'What the agent asks for while the run waits.' }),
  result: runResultSchema.nullable().meta({ description: 'Null until the end. It is also null for an administrator who is not the sponsor.' }),
  error: runErrorSchema.extend({ detail: z.string().max(2_000).nullable().meta({ description: 'An administrator who is not the sponsor gets null.' }) }).nullable(),
})
export type ServiceRun = z.infer<typeof serviceRunSchema>

export const serviceRunPageSchema = apiPageSchema(serviceRunSchema)
export type ServiceRunPage = z.infer<typeof serviceRunPageSchema>

export const serviceRunQuerySchema = z.strictObject({
  installationId: serviceInstallationIdSchema.optional().meta({ description: 'Necessary for a person. A service reads only the installation of its token.' }),
  sessionId: z.string().min(1).max(200).optional().meta({ description: 'Only the runs of this session.' }),
  externalId: z.string().min(1).max(256).optional().meta({ description: 'Only the runs of the sessions with this name.' }),
  status: runStatusSchema.optional(),
  limit: pageLimitSchema,
  cursor: pageCursorSchema,
})
export type ServiceRunQuery = z.output<typeof serviceRunQuerySchema>

const runInputRepositorySchema = projectRepositorySchema.extend({
  ref: gitRefSchema.nullable().meta({ description: 'Null: the default branch.' }),
})

export const runInputSchema = z.object({
  geminiApiKey: googleApiKeySchema.nullish(),
  title: z.string().nullable(),
  onBusy: onBusySchema,
  prompt: z.string(),
  attachments: z.array(runAttachmentSchema),
  workspace: z.object({
    kind: runWorkspaceKindSchema,
    projectId: z.string().nullable(),
    repositories: z.array(runInputRepositorySchema),
    isolation: runIsolationSchema.nullable(),
  }),
  agent: runAgentSchema.extend({ instructions: z.string().nullable(), onInputRequest: onInputRequestSchema }),
  mcpServers: z.array(runMcpServerSchema),
  env: runEnvironmentSchema,
  outputSchema: runOutputJsonSchema.nullable(),
  maxDurationSeconds: runDurationSchema,
})
export type RunInput = z.infer<typeof runInputSchema>

const HOST_RUN_AUDIENCE_PREFIX = 'urn:solus:host-run:'

export function hostRunAudience(hostId: string): string {
  return `${HOST_RUN_AUDIENCE_PREFIX}${hostId}`
}

export const RUN_TOKEN_TTL_SECONDS = 5 * 60

export const runTokenClaimsSchema = z.object({
  iss: z.string().min(1),
  aud: z.string().startsWith(HOST_RUN_AUDIENCE_PREFIX),
  iat: z.number().int(),
  exp: z.number().int(),
  jti: z.string().regex(/^run_[0-9a-f]{32}\.[1-9]\d*$/),
  sub: z.string().min(1),
  organization_id: z.string().min(1),
  client_id: serviceIdSchema,
  installation_id: serviceInstallationIdSchema,
  service_name: z.string().min(1),
  session_id: z.string().min(1),
  new_session: z.boolean(),
  workspace: z.object({
    kind: runWorkspaceKindSchema,
    project_id: z.string().nullable(),
    repositories: z.array(z.string()),
    isolation: runIsolationSchema.nullable(),
  }),
  max_permission_mode: permissionModeSchema,
  max_duration_seconds: z.number().int(),
  input_sha256: z.string().regex(/^[0-9a-f]{64}$/),
})
export type RunTokenClaims = z.infer<typeof runTokenClaimsSchema>

export interface RunClaim {
  runId: string
  claim: number
}

export function runClaimOf({ jti }: Pick<RunTokenClaims, 'jti'>): RunClaim {
  const separator = jti.lastIndexOf('.')
  return { runId: jti.slice(0, separator), claim: Number(jti.slice(separator + 1)) }
}

export const claimRunsRequestSchema = z.object({
  known: z.array(runIdSchema).max(1_000).meta({ description: 'Each run that the host has and that did not end there.' }),
  capacity: z.number().int().min(0).max(100).meta({ description: 'How many more runs the host can take.' }),
}).strict()
export type ClaimRunsRequest = z.infer<typeof claimRunsRequestSchema>

export const claimedRunSchema = z.object({
  runToken: z.string().min(1).meta({ description: 'A signed token for this host, this run, and this claim. It lives for five minutes.' }),
  nextSequence: z.number().int().min(1).meta({ description: 'The number of the first event that the host reports.' }),
  input: z.string().meta({ description: 'The input of the run as JSON text, with its attachments and environment. The token has the SHA-256 digest of this text.' }),
})
export type ClaimedRun = z.infer<typeof claimedRunSchema>

export const claimRunsResponseSchema = z.object({
  runs: z.array(claimedRunSchema).meta({ description: 'The host starts no work on a run before its acceptance is confirmed. Claim again until this list is empty.' }),
  stop: z.array(runIdSchema).meta({ description: 'The runs of `known` that the host must stop.' }),
})
export type ClaimRunsResponse = z.infer<typeof claimRunsResponseSchema>

export const runSequenceSchema = z.number().int().min(1)

const reportedEvent = { sequence: z.number().int().min(1), at: apiDatetimeSchema }

export const runToolEventSchema = z.object({ id: z.string().min(1).max(200), name: z.string().min(1).max(200), state: z.enum(['started', 'finished', 'failed']) })
export type RunToolEvent = z.infer<typeof runToolEventSchema>

export const runMessageEventSchema = z.object({ text: z.string().max(RUN_RESULT_TEXT_MAX) }).meta({ description: 'One complete message of the agent.' })

const runEventFields = {
  runId: runIdSchema,
  installationId: serviceInstallationIdSchema,
  sequence: runSequenceSchema.meta({ description: 'The number of the event in its run. A number can be absent: the run then has an event that Solus did not keep.' }),
  at: apiDatetimeSchema,
  session: z.object({ id: z.string().min(1), externalId: z.string().nullable() }),
  metadata: z.record(z.string(), z.string()).meta({ description: 'The metadata of the run.' }),
}

export const runEventSchema = z.discriminatedUnion('type', [
  z.object({ ...runEventFields, type: z.literal('run.status'), data: serviceRunSchema }),
  z.object({ ...runEventFields, type: z.literal('run.message'), data: runMessageEventSchema }),
  z.object({ ...runEventFields, type: z.literal('run.tool'), data: runToolEventSchema }),
  z.object({ ...runEventFields, type: z.literal('run.output'), data: runOutputSchema }),
]).meta({ description: 'A change of a run. A callback has the same form. More types can come: ignore a type that you do not know.' })
export type RunEvent = z.infer<typeof runEventSchema>

export const CALLBACK_STATUSES: readonly RunStatus[] = ['waiting_for_input', ...ENDED_RUN_STATUSES]

export const runTraceSchema = z.object({
  complete: z.boolean().meta({ description: 'True when the run ended and each of its turns is in `turns`.' }),
  turns: z.array(organizationInsightsTurnDetailSchema).max(RUN_TRACES_MAX),
}).meta({ description: 'The agent turns of a run. Each turn has its steps with their times, and a tool step has its input. No step has the output of a tool. The log events of the host, the name of the machine, and the person are left out.' })
export type RunTrace = z.infer<typeof runTraceSchema>

export const reportedRunEventSchema = z.discriminatedUnion('type', [
  z.object({ ...reportedEvent, type: z.literal('run.accepted') }).strict(),
  z.object({ ...reportedEvent, type: z.literal('run.status'), status: z.enum(['queued', 'running', 'rate_limited']) }).strict(),
  z.object({ ...reportedEvent, type: z.literal('run.input_requested'), inputRequest: runInputRequestSchema }).strict(),
  z.object({ ...reportedEvent, type: z.literal('run.completed'), result: runResultSchema }).strict(),
  z.object({ ...reportedEvent, type: z.literal('run.failed'), error: runErrorSchema, result: runResultSchema.nullable() }).strict(),
  z.object({ ...reportedEvent, type: z.literal('run.cancelled') }).strict(),
  z.object({ ...reportedEvent, type: z.literal('run.message'), text: z.string().max(RUN_RESULT_TEXT_MAX) }).strict(),
  z.object({ ...reportedEvent, type: z.literal('run.tool'), tool: runToolEventSchema }).strict(),
  z.object({ ...reportedEvent, type: z.literal('run.output'), output: runOutputSchema }).strict(),
])
export type ReportedRunEvent = z.infer<typeof reportedRunEventSchema>

export const reportRunEventsRequestSchema = z.object({
  claim: z.number().int().min(1).meta({ description: 'The claim number of the run token.' }),
  events: z.array(reportedRunEventSchema).min(1).max(200).meta({ description: 'In the order of `sequence`, with no gap.' }),
  traceIds: z.array(z.string().min(1).max(128)).max(RUN_TRACES_MAX).default([]).meta({ description: 'The trace of each turn of the run until now.' }),
}).strict()
export type ReportRunEventsRequest = z.output<typeof reportRunEventsRequestSchema>

export const reportRunEventsResponseSchema = z.object({
  acceptedThrough: z.number().int().min(0).meta({ description: 'The last event that Solus Cloud has. Send the events after it again.' }),
  stop: z.boolean().meta({ description: 'True when the host must stop the run, or must not start it.' }),
})
export type ReportRunEventsResponse = z.infer<typeof reportRunEventsResponseSchema>
