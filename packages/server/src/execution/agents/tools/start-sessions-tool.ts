import { reasoningEffortSchema } from '@solus/contracts/reasoning-effort'
import { z } from 'zod'
import { FORWARD_MESSAGE_FIELD, forwardSource, type ForwardSource } from './forward-message'
import type { AgentTool, AgentToolContext } from './agent-tool'
import {
  ATTACHMENTS_FIELD, HOST_FIELD, REPORT_FIELD, REQUEST_ID_FIELD, WAIT_FIELD,
  attachTo, clientReadNote, getSessionController, getSessionOrchestration, listAgentTargets, outcomeNote, reachCallerOf, refusalOf, remoteAgentTargets, connectRemoteHost, sessionLink, waitedBlock,
  type SessionToolDeps, type SessionToolResult,
} from './session-tools'
import { sessionSettings } from '../../sessions/session-settings'
import type { PersonalSettings } from '@solus/contracts/settings'
import { childPermissionMode, rootPermissionMode } from '../../sessions/child-permissions'
import { hostPolicies } from '../../../host/policy/host-policy-store'
import { LOCAL_ORGANIZATION_ID, organizationForNew } from '../../../admission/principal'
import { workspaceToolAuthority } from '../../../admission/workspace-tool-authority'
import { resolveHomePath } from '../../../platform/paths'
import { resolveRepoRoot } from '../../../git/git-helpers'
import { realPathOf } from '../../../paths'
import { planIsolatedWorkspace } from '../../sessions/isolated-workspace'
import { createLogger } from '../../../logger'
import { sameRepository } from '@solus/client-core/project-folders'
import { NEW_CHAT_DIRECTORY } from '@solus/contracts/chat'
import { isAbsoluteHostPath } from '@solus/contracts/host-path'
import { PERMISSION_MODES } from '@solus/contracts/types'
import type { AgentId, AgentTarget, PermissionMode, ReasoningEffort } from '@solus/contracts/types'
import { formatExchangeTag, ORCHESTRATION_LIMITS } from '@solus/contracts/session-exchange'
import { MAX_WAIT_MS, type SpawnedSession, type SpawnOrder } from '../../orchestration/session-orders'
import type { RemoteHost } from '../../orchestration/remote-hosts'
import { providerSpent, seatOf, type ProviderSpent } from '../../sessions/provider-usage'
import { chooseRunner, type Checked, type Runner } from './agent-runner'
import { repositoryKeyOf } from './project-catalog'

export { chooseRunner, type Checked, type Runner } from './agent-runner'

const log = createLogger('sessions', 'start-sessions-tool.ts')


const MAX_SESSIONS = 20

const sessionFields = {
  forward_message: FORWARD_MESSAGE_FIELD,
  prompt: z.string().default('').describe('The full brief, or just the optional assignment when forwarding a user message.'),
  title: z
    .string()
    .trim()
    .min(1)
    .max(ORCHESTRATION_LIMITS.title)
    .optional()
    .describe('The name of the session: one to three words that read as the subject of a sentence, such as "Mobile" or "API tests". The user sees "<name> finished the offline queue." Omit to name it from the prompt.'),
  top_level: z.boolean().optional().describe('Only on request, create a separate conversation with no parent or automatic report.'),
  independent: z
    .boolean()
    .default(false)
    .describe('false (default): a child that reports to you. true: a child that runs on its own: it stays under your session, but does not report or stop with you.'),
  report: REPORT_FIELD,
  agent_provider: z
    .string()
    .optional()
    .describe('Defaults to yours; list_agent_targets lists providers and models.'),
  model_id: z
    .string()
    .min(1)
    .optional()
    .describe('Model id. With no provider or model: the worker model if set, else yours; the fallback model while that provider is out of usage.'),
  reasoning_effort: reasoningEffortSchema
    .optional()
    .describe("Reasoning effort. Defaults to the model's default level."),
  permission_mode: z.enum(PERMISSION_MODES).optional(),
  host: HOST_FIELD.describe('Host id or name from solus_host_list. Omit for this host.'),
  cwd: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Working directory. Defaults to yours. On another host, a path there or a repository, such as github.com/owner/name: Solus finds its folder on that host.'),
  isolation: z
    .enum(['shared', 'worktree'])
    .default('shared')
    .describe('shared (default): work in cwd. worktree: its own checkout, or a task folder for a container with multiple repositories.'),
  worktree_base_branch: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('With worktree: the base branch or commit. Defaults to the commit in a Git checkout or to each repository’s default branch in a plain container.'),
  attachments: ATTACHMENTS_FIELD,
}

const startSessionsFields = {
  sessions: z
    .array(z.object(sessionFields).strict())
    .min(1)
    .max(MAX_SESSIONS)
    .describe(`1 to ${MAX_SESSIONS} sessions, each with its own settings. All start at once.`),
  wait_seconds: WAIT_FIELD,
  request_id: REQUEST_ID_FIELD,
}

const startSessionsSchema = z.object(startSessionsFields).strict()
type StartSessionsInput = z.output<typeof startSessionsSchema>
type SessionInput = StartSessionsInput['sessions'][number] & { source?: ForwardSource }

interface Choice {
  runner: Runner
  fallbackFrom?: { provider: AgentId; spent: ProviderSpent }
}

interface Launch extends Choice {
  order: SpawnOrder
  host?: RemoteHost
  reportsAlone: boolean
}

export async function startSessions(input: StartSessionsInput, deps: SessionToolDeps): Promise<SessionToolResult> {
  const orchestration = getSessionOrchestration()
  if (!orchestration) return { ok: false, text: 'Session launch is unavailable — it requires an active control plane.' }
  const empty = input.sessions.findIndex((session) => !session.forward_message && !session.prompt.trim())
  if (empty >= 0) return { ok: false, text: `sessions[${empty}] needs a prompt or forward_message. No session was started.` }
  if (input.sessions.some(session => session.top_level && session.independent)) {
    return { ok: false, text: 'Choose top_level for a separate conversation or independent for a child that runs on its own.' }
  }
  const sources = new Map<string, Promise<ForwardSource>>()
  const sessions = await Promise.all(input.sessions.map(async (session) => {
    const id = session.forward_message
    if (id && !sources.has(id)) sources.set(id, forwardSource(getSessionController(), deps.ctx?.sessionId, id))
    return { ...session, source: id ? await sources.get(id) : undefined }
  }))
  const refused = input.sessions.some((session) => !session.host) ? await refusalOf(['createHeadlessSession'], '') : null
  if (refused) return { ok: false, text: `${refused}. No session was started.` }
  const launches = await checkedLaunches(sessions, deps)
  if ('error' in launches) return { ok: false, text: launches.error }

  const callerSessionId = deps.ctx?.sessionId
  const sender = callerSessionId ?? deps.ctx?.requesterKey
  const waitMs = input.wait_seconds * 1000
  const outcomes = await Promise.all(launches.map(async (launch, item): Promise<Checked<SpawnedSession>> => {
    try {
      return await orchestration.spawn(sender, launch.order, waitMs, input.request_id && `${input.request_id}#${item}`, launch.host, launch.reportsAlone)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      log.warn('session_start_failed', { sessionId: callerSessionId, item, error: message })
      return { error: message }
    }
  }))
  return {
    ok: outcomes.some((outcome) => !('error' in outcome)),
    text: formatReceipt(launches, outcomes, waitMs, !callerSessionId),
  }
}

interface Caller {
  sessionId: string | undefined
  provider: AgentId
  model: string | undefined
  reasoningEffort: ReasoningEffort | undefined
  permissionMode: PermissionMode | undefined
  workerModel: PersonalSettings['workerModel']
  fallbackModel: PersonalSettings['fallbackModel']
  projectId: string | null
}

async function projectOfCaller(sessionId: string | undefined): Promise<string | null> {
  if (!sessionId) return null
  return await getSessionController()?.projectIdFor?.(sessionId) ?? null
}

async function callerOf(deps: SessionToolDeps): Promise<Caller> {
  const sessionId = deps.ctx?.sessionId
  const controller = getSessionController()
  const info = sessionId ? await controller?.getSessionInfo(sessionId) : null
  const provider = deps.ctx?.agentProvider ?? 'claude-code'
  const runsOnProvider = info?.provider === provider
  return {
    sessionId,
    provider,
    model: runsOnProvider ? info?.model : undefined,
    reasoningEffort: runsOnProvider ? info?.reasoningEffort : undefined,
    workerModel: sessionSettings(sessionId)?.preferences?.workerModel ?? null,
    fallbackModel: sessionSettings(sessionId)?.preferences?.fallbackModel ?? null,
    permissionMode: sessionId ? controller?.permissionModeFor?.(sessionId) : undefined,
    projectId: await projectOfCaller(sessionId),
  }
}

async function checkedLaunches(sessions: readonly SessionInput[], deps: SessionToolDeps): Promise<Checked<Launch[]>> {
  const caller = await callerOf(deps)
  const places = new Map<string, Promise<Checked<Place>>>()
  const placeOf = (host: string | undefined) => {
    const key = host ?? ''
    if (!places.has(key)) places.set(key, host ? remotePlace(host, deps) : listAgentTargets().then((targets) => ({ targets })))
    return places.get(key)!
  }
  const launches = await Promise.all(sessions.map(async (session): Promise<Checked<Launch>> => {
    const place = await placeOf(session.host)
    if ('error' in place) return place
    return launchFor(session, caller, place, deps)
  }))
  const refused = launches.findIndex((launch) => 'error' in launch)
  const failure = launches[refused]
  if (failure && 'error' in failure) return { error: `sessions[${refused}]: ${failure.error} No session was started.` }
  return launches.filter((launch): launch is Launch => !('error' in launch))
}

interface Place {
  targets: readonly AgentTarget[]
  host?: RemoteHost
}

function runnerFor(session: SessionInput, caller: Caller, place: Place): Checked<Choice> {
  const runner = defaultRunnerFor(session, caller, place)
  if ('error' in runner) return runner
  return fallbackFor(session, caller, place, runner) ?? { runner }
}

function defaultRunnerFor(session: SessionInput, caller: Caller, place: Place): Checked<Runner> {
  const worker = !session.top_level && !session.independent && !session.agent_provider && !session.model_id ? caller.workerModel : null
  const provider = session.agent_provider ?? worker?.provider ?? caller.provider
  const inheritsModel = !worker && !session.model_id && provider === caller.provider
  const runner = chooseRunner(place.targets, provider,
    session.model_id ?? worker?.model ?? (inheritsModel ? caller.model : undefined),
    session.reasoning_effort ?? worker?.reasoningEffort ?? (inheritsModel ? caller.reasoningEffort : undefined))
  return 'error' in runner && place.host ? { error: `${runner.error} (on ${place.host.label})` } : runner
}

function fallbackFor(session: SessionInput, caller: Caller, place: Place, runner: Runner): Choice | null {
  const fallback = caller.fallbackModel
  const providerUsage = getSessionController()?.providerUsage
  if (session.agent_provider || session.model_id || place.host || !fallback || !providerUsage) return null
  if (fallback.provider === runner.provider) return null
  const seat = seatOf(providerUsage, caller.sessionId)
  const spent = providerSpent(providerUsage, runner.provider, seat)
  if (!spent || providerSpent(providerUsage, fallback.provider, seat)) return null
  const candidate = chooseRunner(place.targets, fallback.provider, fallback.model, session.reasoning_effort ?? fallback.reasoningEffort)
  if ('error' in candidate) return null
  log.info('session_fallback_model', { sessionId: caller.sessionId, fromProvider: runner.provider, provider: candidate.provider, modelId: candidate.modelId, resetsAt: spent.resetsAt })
  return { runner: candidate, fallbackFrom: { provider: runner.provider, spent } }
}

async function launchFor(session: SessionInput, caller: Caller, place: Place, deps: SessionToolDeps): Promise<Checked<Launch>> {
  const choice = runnerFor(session, caller, place)
  if ('error' in choice) return choice
  const { runner } = choice
  const permission = caller.sessionId || !place.host
    ? { mode: caller.permissionMode ? childPermissionMode(caller.permissionMode, session.permission_mode) : session.permission_mode }
    : appModeThere(session.permission_mode)
  if ('error' in permission) return permission
  const permissionMode = permission.mode
  if (place.host && !permissionMode) return { error: 'The caller’s permission policy is unavailable. Remote work was not started.' }
  const workspace = place.host ? await remoteWorkspace(session, place.host) : await localWorkspace(session, deps.ctx?.cwd)
  if ('error' in workspace) return workspace
  const order: SpawnOrder = {
    projectId: caller.projectId,
    ...workspace,
    prompt: session.prompt,
    independent: session.top_level || session.independent,
    ...(session.top_level && { topLevel: true }),
    permissionMode,
    title: session.title,
    provider: runner.provider,
    modelId: runner.modelId,
    reasoningEffort: runner.reasoningEffort,
    contextWindow: runner.contextWindow,
  }
  const attachError = await attachTo(order, session.attachments, deps, session.source)
  if (attachError) return { error: attachError }
  return { ...choice, order, host: place.host, reportsAlone: session.report === 'alone' }
}

function appModeThere(requested: PermissionMode | undefined): Checked<{ mode: PermissionMode }> {
  const principal = workspaceToolAuthority()
  const policy = hostPolicies().forWork(principal ? organizationForNew(principal) : LOCAL_ORGANIZATION_ID)
  const mode = rootPermissionMode(policy, requested, undefined)
  const refused = policy.modeDenial(mode)
  return refused ? { error: `${refused.message} Remote work was not started.` } : { mode }
}

async function remotePlace(hostRef: string, deps: SessionToolDeps): Promise<Checked<Place>> {
  const caller = reachCallerOf(deps.ctx)
  if (!caller) return { error: 'solus_session_start on another host is unavailable before the calling session is initialized.' }
  const host = await connectRemoteHost(hostRef, caller)
  if ('error' in host) return host
  const targets = await remoteAgentTargets(host)
  return 'error' in targets ? targets : { targets, host }
}

interface Workspace {
  cwd: string
  worktreeBaseBranch: string | null
  worktreeSiblingBaseBranch?: string | null
  projectId?: null
  isolation?: 'worktree'
}

async function localWorkspace(session: SessionInput, callerCwd: string | undefined): Promise<Checked<Workspace>> {
  const cwd = resolveHomePath(session.cwd || callerCwd || '~')
  if (session.isolation === 'shared') {
    return session.worktree_base_branch ? { error: 'worktree_base_branch requires isolation=worktree.' } : { cwd, worktreeBaseBranch: null }
  }
  const planned = await planIsolatedWorkspace(cwd, session.worktree_base_branch)
  if ('error' in planned) return planned
  const workspace: Workspace = planned
  const isRepository = await resolveRepoRoot(cwd)
  if (!isRepository && session.cwd && callerCwd && await realPathOf(planned.cwd) !== await realPathOf(resolveHomePath(callerCwd))) workspace.projectId = null
  return workspace
}

async function remoteWorkspace(session: SessionInput, host: RemoteHost): Promise<Checked<Workspace>> {
  if (session.isolation === 'shared' && session.worktree_base_branch) return { error: 'worktree_base_branch requires isolation=worktree.' }
  if (session.isolation === 'worktree' && !session.cwd) return { error: 'An isolated session on another host needs cwd on that host.' }
  const checkout = session.cwd ? await remoteCheckout(host, session.cwd) : null
  if (checkout && 'error' in checkout) return checkout
  // oxlint-disable-next-line solus/require-resolved-cwd -- a path on the other host is resolved there; here it would name this host's home.
  const workspace: Workspace = { cwd: checkout?.path || session.cwd || NEW_CHAT_DIRECTORY, worktreeBaseBranch: session.worktree_base_branch ?? null }
  if (session.isolation === 'worktree') workspace.isolation = 'worktree'
  return workspace
}

async function remoteCheckout(host: RemoteHost, cwd: string): Promise<Checked<{ path: string }> | null> {
  if (cwd.startsWith('~') || isAbsoluteHostPath(cwd)) return null
  const repository = repositoryKeyOf(cwd)
  if (!repository) return null
  try {
    const folders = await host.call('its folder list', () => host.api.listFolders())
    const folder = folders.find(({ repositoryKey }) => repositoryKey && sameRepository(repositoryKey, repository))
    return folder ? { path: folder.path } : { error: `${host.label} has no folder of ${repository}. Use a host that has it, or add the folder to Solus there.` }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

function fallbackNote(runner: Runner, { provider, spent }: NonNullable<Choice['fallbackFrom']>): string {
  const until = spent.resetsAt === null ? '' : ` until ${new Date(spent.resetsAt * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z')}`
  return `Uses the fallback model ${runner.provider}/${runner.modelId}: ${provider} is out of usage${until}.`
}

function formatReceipt(launches: readonly Launch[], outcomes: readonly Checked<SpawnedSession>[], waitMs: number, readsItself: boolean): string {
  const head = `Started ${outcomes.filter((outcome) => !('error' in outcome)).length} of ${outcomes.length} sessions.`
  const lines = outcomes.map((outcome, item) => {
    const { order, runner, fallbackFrom } = launches[item]!
    const { host } = launches[item]!
    const name = order.title ? ` "${order.title}"` : ''
    if ('error' in outcome) return `${item + 1}.${name} Not started: ${outcome.error}`
    const { provider } = runner
    const session = host
      ? sessionLink({ provider, sessionId: outcome.sessionId, slug: null, cwd: '', serverId: host.hostId })
      : outcome.starting ? outcome.sessionId : sessionLink({ provider, sessionId: outcome.sessionId, slug: null, cwd: resolveHomePath(order.cwd) })
    const relationship = order.topLevel ? 'Top-level, ' : order.independent ? 'Independent, ' : ''
    const runs = `${relationship}${host ? `on ${host.label}, ` : ''}${provider}/${runner.modelId} (reasoning: ${runner.reasoningEffort}).${fallbackFrom ? ` ${fallbackNote(runner, fallbackFrom)}` : ''}`
    const startup = !outcome.starting ? ''
      : `${outcome.waited?.type === 'report' ? ' Provider startup ended.' : ' Startup continues in the background.'} read_session_exchange with exchange_id=${outcome.exchangeId} reads the startup state.`
    const task = readsItself || order.independent ? '' : ` Task ID (task_id): ${outcome.exchangeId}.`
    const tag = formatExchangeTag({ messageId: outcome.exchangeId, sessionId: outcome.sessionId, provider, serverId: host?.hostId, item })
    return `${item + 1}. Session ${session}${name}. ${runs}${task}${startup}${outcomeNote(!readsItself && !order.independent, waitMs, outcome.waited)}${clientReadNote(readsItself, outcome.exchangeId, outcome.waited)}\n${tag}`
  })
  const waited = outcomes.map((outcome) => ('error' in outcome ? '' : waitedBlock(outcome.waited))).join('')
  return `${head}\n${lines.join('\n')}${waited}`
}

export const startSessionsAgentTool: AgentTool<typeof startSessionsFields> = {
  name: 'solus_session_start',
  description: `Start 1 to ${MAX_SESSIONS} sessions together. Use for batches, a specific host or folder, extra attachments, permissions or independent work. Use top_level=true only for a requested new conversation. Reporting children return task and session IDs. End your turn for automatic reports. Use solus_session_send for follow-ups.`,
  outsideAppDescription: `Start 1 to ${MAX_SESSIONS} Solus sessions at once, on this or another provider or host. Each session is a new top-level conversation in the person's Solus session list. It is not your child: it does not report to you, nothing wakes you when it finishes, and \`independent\` changes nothing for you. It gets your brief and any forwarded user message. Give each session a \`cwd\`: with no cwd, a session on this host works in the home folder, not in a project. Keep each exchange ID. Read the result with read_session_exchange, or set wait_seconds to wait up to ${MAX_WAIT_MS / 1000} seconds for it. Follow up with solus_session_send, and stop with solus_session_stop. User questions and permissions show on each session's card in Solus.`,
  inputFields: startSessionsFields,
  strictInput: true,
  requiresApproval: false,
  execute: executeLaunch,
}

async function executeLaunch(input: z.input<typeof startSessionsSchema>, context: AgentToolContext) {
  try {
    return await startSessions(startSessionsSchema.parse(input), {
      ctx: { agentProvider: context.provider, cwd: resolveHomePath(context.cwd), sessionId: context.sessionId(), requesterKey: context.requesterKey?.() },
    })
  } catch (error) {
    return { ok: false, text: `Session launch failed: ${error instanceof Error ? error.message : String(error)}` }
  }
}

const delegationFields = {
  task: z.string().trim().min(1).optional().describe('Brief, or only the extra assignment when forwarding.'),
  forward_message: FORWARD_MESSAGE_FIELD,
  title: sessionFields.title.describe('Short child name.'),
  isolation: sessionFields.isolation.describe('Default shared. Choose worktree for a separate checkout.'),
  agent_provider: sessionFields.agent_provider.describe('Omit provider and model for the configured worker or your defaults.'),
  model_id: sessionFields.model_id.describe('Model from list_agent_targets.'),
  reasoning_effort: sessionFields.reasoning_effort.describe('Only when requested.'),
  request_id: REQUEST_ID_FIELD,
}

export const delegateTaskAgentTool: AgentTool<typeof delegationFields> = {
  name: 'delegate_task',
  description: 'Delegate one child. For a user request pass forward_message="current". For your own work pass task. Keep task_id for status or cancellation and session_id for follow-ups. End your turn. Use solus_session_start for batches or advanced settings.',
  inputFields: delegationFields,
  strictInput: true,
  requiresApproval: false,
  alwaysLoad: true,
  execute: async ({ task, request_id, ...options }, context) => {
    if (!context.sessionId()) return { ok: false, text: 'Delegation requires a parent session.' }
    if (!task && !options.forward_message) return { ok: false, text: 'Give task or forward_message.' }
    return executeLaunch({ sessions: [{ ...options, prompt: task }], request_id }, context)
  },
}
