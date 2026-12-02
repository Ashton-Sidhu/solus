import { z } from 'zod'
import { createLogger } from '../../../logger'
import type { AgentTool } from './agent-tool'
import { basename } from 'node:path'
import { resolveHomePath } from '../../../platform/paths'
import { listProjectRoots } from '../../../db/session-indexer'
import { searchSessionIndex } from '../../../db/session-search'
import { formatPendingInputReport } from '../../sessions/pending-input'
import { plainSnippet } from '@solus/contracts/search-snippet'
import { MODEL_PROFILES, isLegacyModel } from '@solus/contracts/types'
import { formatExchangeTag, formatOrchestrationItem, ORCHESTRATION_LIMITS, type OrchestrationItem } from '@solus/contracts/session-exchange'
import type { AgentId, AgentTarget, NormalizedEvent, PlanDescriptor, PermissionMode, QuestionRequest, SessionMeta, SessionStatus } from '@solus/contracts/types'
import type { SessionLoadMessage } from '@solus/contracts/session-history'
import { taskIdForSession } from '../../../data/tasks/task-sessions'
import { loadTask } from '../../../data/tasks/task-store'
import { ANY_ORGANIZATION, type Principal } from '../../../admission/principal'
import { assertToolMay, toolMayRead, workspaceToolAuthority, type ToolCommand } from '../../../admission/workspace-tool-authority'
import type { AgentVia } from '../../../admission/actor'
import type { Exchange } from '../../orchestration/exchange'
import { MAX_WAIT_MS, type ModelChoice, type RateLimitHold, type SendOrder, type SentMessage, type SpawnOrder } from '../../orchestration/session-orchestrator'
import { resolveSessionLineageById } from '../../../data/sessions/session-lineage'
import { chooseRunner } from './agent-runner'
import type { SessionQueueMutation, SessionQueueSnapshot } from '@solus/contracts/session-queue'
import type { SessionForkHost } from './session-fork-tool'
import type { ProviderUsageReaders } from '../../sessions/provider-usage'
import type { ListedRemoteHost, ReachRequest, RemoteHost, RemoteHosts } from '../../orchestration/remote-hosts'
import { agentTargetFromMetadata } from '../agent-targets'
import { checkAttachments } from '../../orchestration/prompt-attachments'
import { findRemoteSession, type OrganizationApi, type RemoteSession } from '../../orchestration/remote-session-read'
import type { AwaitedTasksResult } from '../../sessions/background-work'
import { messageItemId, readTimeline, type TimelineRequest } from './session-timeline'

const log = createLogger('sessions', 'session-tools.ts')

/**
 * The agent-facing session tools. Three act — `start_sessions` (its own
 * file), `send_session` and `stop_session` — and each is a thin adapter over
 * the session orchestrator, which owns the message from dispatch to result. The rest only read. A tool
 * says what it does; when to use it is in the parent's instructions. Tools
 * return error text rather than throwing so a bad call remains recoverable.
 */

export const REASONING_VALUES = ['none', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'ultracode'] as const
// Providers that can start a session. 'opencode' is excluded — same constraint
// the automation runner applies (no headless runner yet).
const AGENT_PROVIDER_VALUES = ['claude-code', 'codex'] as const

// ─── Injected orchestrator and controller (wired in server/index.ts) ───

/** The orchestration commands the acting tools call. A sender is the calling
 *  session, or an outside app's requester key (`client:<grantId>`, plans/035 §8). */
export interface SessionOrchestration {
  spawn(
    sender: string | undefined,
    order: SpawnOrder,
    waitMs?: number,
    requestId?: string,
    remoteHost?: RemoteHost,
    batchId?: string,
  ): Promise<{ exchangeId: string; sessionId: string; starting?: boolean; waited?: OrchestrationItem | null }>
  send(
    sender: string,
    targetSessionId: string,
    message: SendOrder,
    remoteHost?: RemoteHost,
  ): Promise<SentMessage>
  readExchange?(sender: string, exchangeId: string): Exchange | undefined
  releaseRateLimit(sender: string, targetSessionId: string): boolean | Promise<boolean>
  stop(sender: string | undefined, targetSessionId: string): boolean | Promise<boolean>
  /** The host a session the sender started runs on, when it is not this host. */
  remoteHostOf?(senderSessionId: string, targetSessionId: string): string | undefined
  /** The questions a session on another host waits on, for the sender that sent it work, and that host. */
  remoteQuestionsOf?(senderSessionId: string, targetSessionId: string): { host: RemoteHost; questions: QuestionRequest[] } | undefined
}

let sessionOrchestration: SessionOrchestration | null = null
export function setSessionOrchestration(orchestration: SessionOrchestration): void {
  sessionOrchestration = orchestration
}
export function getSessionOrchestration(): SessionOrchestration | null {
  return sessionOrchestration
}

/** The other hosts a turn's person reaches from this host (docs/plans/host-reach.md). */
let remoteHosts: RemoteHosts | null = null
export function setRemoteHosts(hosts: RemoteHosts | null): void {
  remoteHosts = hosts
}

export interface SessionController {
  listAgentTargets?(): Promise<AgentTarget[]>
  permissionModeFor?(sessionId: string): PermissionMode | undefined
  /** The codebase of a session, which a session it starts gets too (docs/plans/codebases.md decision 5). */
  codebaseIdFor?(sessionId: string): Promise<string | null>
  /** What the caller's person may reach on other hosts; null when they reach none from here (a guest). */
  reachRequestFor?(caller: ReachCaller): ReachRequest | null
  /** The Solus APIs of the organizations the caller's person may read. */
  organizationApisFor?(caller: ReachCaller): OrganizationApi[]
  getSessionInfo(sessionId: string): Promise<SessionMeta | null>
  /** The last `limit` messages; without a limit, the whole transcript. */
  loadSessionTail(provider: AgentId, sessionId: string, projectPath: string | undefined, limit?: number): Promise<SessionLoadMessage[]>
  liveStatus(sessionId: string): SessionStatus | null
  /** The model the provider last reported running for the session, when it can differ from the requested one. */
  executedModel?(sessionId: string): string | undefined
  pendingInputEvents(sessionId: string): NormalizedEvent[]
  answerPendingQuestion?(sessionId: string, questionId: string, answers: Record<string, string>, agent: AgentVia): Promise<boolean>
  loadPlanContent(provider: AgentId, sessionId: string, projectPath: string, planToolUseId: string): Promise<string | null>
  listPlans(provider: AgentId, projectPath: string | undefined, allProjects: boolean): Promise<PlanDescriptor[]>
  invalidatePlanCaches(sessionId: string): void
  /** Mark the background tasks a live session's agent waits on; null when the session is not live. */
  awaitBackgroundTasks?(sessionId: string, taskIds: readonly string[], waiting: boolean): AwaitedTasksResult | null
  /** What fork_session needs from the host: the runtime, reads and access checks for one person, and the fork announcement. */
  fork?: SessionForkHost
  /** What start_sessions reads to tell whether a provider is out of usage, for its fallback model. */
  providerUsage?: ProviderUsageReaders
  /** Names a session for the person the calling session works for; a blank title clears the name. */
  renameSession?(callerSessionId: string, sessionId: string, title: string): Promise<void>
  /** The queued messages of a session on this host. */
  sessionQueue?(sessionId: string): SessionQueueSnapshot
  /** A change to that queue, for the person the calling session works for. */
  changeSessionQueue?(callerSessionId: string, sessionId: string, mutation: SessionQueueMutation): Promise<SessionQueueSnapshot>
}

let sessionController: SessionController | null = null
export function setSessionController(controller: SessionController): void {
  sessionController = controller
}

/** The same controller the comment and linked-content tools read through — one
 *  wiring point in `server/index.ts` serves them all. */
export function getSessionController(): SessionController | null {
  return sessionController
}

// ─── Side-effect callback + per-call context ───

export interface SessionToolCtx {
  agentProvider: AgentId
  cwd: string
  /** The calling session; every row the tool writes names it. */
  sessionId: string | undefined
  /** An outside app's requester key (`client:<grantId>`), when no session calls (plans/035 §8). */
  requesterKey?: string
}

/** What a tool that acts on a session says to an outside app that names none (plans/035 §8). */
export const APP_NEEDS_SESSION_ID = 'Pass session_id: this app is not running inside a Solus session.'

/**
 * Who reaches the person's other hosts: the calling session, whose current turn
 * names the person, or an outside app, with the person it acts for (plans/035 §0.6).
 */
export type ReachCaller = { sessionId: string } | { principal: Principal }

/** The caller that reaches other hosts; null before a session is initialized and for a call that has no person. */
export function reachCallerOf(call: { sessionId?: string; requesterKey?: string } | undefined): ReachCaller | null {
  if (call?.sessionId) return { sessionId: call.sessionId }
  // An outside app's call runs with its person's authority, set where it was admitted, never from its arguments.
  const principal = call?.requesterKey ? workspaceToolAuthority() : undefined
  return principal ? { principal } : null
}

/** Who sends a message: the calling session, else the outside app's requester key. */
function senderOf(deps: SessionToolDeps): string | undefined {
  return deps.ctx?.sessionId ?? deps.ctx?.requesterKey
}

/** An outside app gets no report or notice: it reads the result itself. Empty
 *  for a session, and when the report came while the call waited. */
export function clientReadNote(readsItself: boolean, exchangeId: string, waited: OrchestrationItem | null | undefined): string {
  if (!readsItself || waited?.type === 'report') return ''
  return ` read_session_exchange with exchange_id=${exchangeId} reads its result, and read_session reads the session.`
}

export interface SessionToolDeps {
  ctx?: SessionToolCtx
}

// ─── Schema ───

// A page size the agent asks for above this reads this many. Codex drops
// `maximum` from the tool declaration, so an agent cannot see the bound; a
// refused call only costs it a retry.
const MAX_READ_PAGE = 50

export const WAIT_FIELD = z
  .number()
  .int()
  .min(0)
  .max(MAX_WAIT_MS / 1000)
  .default(0)
  .describe(`Wait up to ${MAX_WAIT_MS / 1000} seconds for a report or notice. 0 (default) returns at once. Timeout does not cancel work; the result still comes back later.`)

export const REQUEST_ID_FIELD = z.string().trim().min(1).max(200).optional()
  .describe('Retry key: reuse only to retry the same request. A new key for each follow-up.')

export const HOST_FIELD = z.string().trim().min(1).optional()

const MAX_SESSION_TOOL_ATTACHMENTS = 8

export const ATTACHMENTS_FIELD = z
  .array(z.string().min(1))
  .max(MAX_SESSION_TOOL_ATTACHMENTS)
  .optional()
  .describe(`Up to ${MAX_SESSION_TOOL_ATTACHMENTS} files on this host, 10 MB each, as absolute or cwd-relative paths. Copied now to the target host. PNG, JPEG, GIF and WebP arrive as images; other files arrive as readable paths.`)

const listAgentTargetsFields = {
  host: HOST_FIELD.describe('Optional. List what another of your hosts offers, by its id or name, with its projects to use as start_sessions cwd. Omit for this host.'),
}

// T3 Code's thread read bounds; a larger value reads the bound.
const MAX_READ_ITEMS = 100
const MAX_ITEM_CHARS = 50_000

const readSessionFields = {
  session_id: z.string().describe('The session id to read.'),
  view: z.enum(['messages', 'activity']).optional().describe("'messages' (default): user and assistant messages and plans. 'activity': every item, with tool calls and their output, reasoning, subagents and notices."),
  after_position: z.number().int().min(0).optional().describe('Read after this position; pass nextPosition to read on.'),
  limit: z.number().int().min(1).optional().describe(`Default 50, at most ${MAX_READ_ITEMS}.`),
  max_chars_per_item: z.number().int().min(1).optional().describe(`Default 20000, at most ${MAX_ITEM_CHARS}.`),
  item_id: z.string().optional().describe('Read one item, such as a search_sessions hit.'),
  text_offset: z.number().int().min(0).optional().describe('With item_id: pass nextTextOffset to read the rest of a cut item.'),
}

const searchSessionsFields = {
  query: z.string().min(1).describe('Full-text query to search for in session messages. Use double quotes around the query to find an exact phrase.'),
  project: z.string().optional().describe("Only sessions that ran in this project (name or path), not ones that mention it. Omit to search everything, the reliable way."),
  role: z.enum(['user', 'assistant', 'any']).default('any').describe("Default 'any'."),
  after: z
    .string()
    .optional()
    .describe("ISO 8601 date or time. Required to search further back than 2 weeks."),
  before: z
    .string()
    .optional()
    .describe("ISO 8601; a date covers that whole day. With neither after nor before, only the last 2 weeks are searched."),
  limit: z.number().int().min(1).optional().describe(`Default 10, at most ${MAX_READ_PAGE}.`),
}

const sendSessionFields = {
  session_id: z.string().describe('The target session id. Cannot be your own session.'),
  message: z.string().describe('The message to send into the target session. Empty with release_rate_limit only releases the hold.'),
  attachments: ATTACHMENTS_FIELD,
  delivery: z
    .enum(['queue', 'steer', 'restart'])
    .default('queue')
    .describe("When the target is busy: 'queue' (default) runs it after the current turn; 'steer' redirects the turn in progress (falls back to queue); 'restart' stops the turn, then runs this after the queued ones."),
  agent_provider: z.enum(AGENT_PROVIDER_VALUES).optional()
    .describe("Run this message on another provider; the session hands off with its context. Only when the user asks."),
  model_id: z.string().trim().min(1).optional().describe("Run this message on this model. Omit to keep the session's."),
  reasoning_effort: z.enum(REASONING_VALUES).optional().describe("Reasoning for this message. Omit to keep the session's."),
  release_rate_limit: z
    .boolean()
    .default(false)
    .describe("Release the target's rate-limit hold first, as Send now does. Only when the user says the limit is reset."),
  request_id: REQUEST_ID_FIELD,
  wait_seconds: WAIT_FIELD,
}

const stopSessionFields = {
  session_id: z.string().describe('The target session id. Cannot be your own session.'),
}

const LIST_AGENT_TARGETS_DESC =
  'List the agent providers and models currently configured on this Solus host for Solus sessions and delegated agents, including runtime availability and supported reasoning levels. Superseded model generations are left out (`legacyModelsOmitted` counts them); start_sessions still accepts their ids. This catalog does not establish native subagent model support; consult the built-in tool schema for that. With `host`, list what that host offers instead, and the projects on that host.'
const SEARCH_SESSIONS_DESC =
  "Full-text search over ALL your past Solus conversations (every project and its worktrees). Reach for it WHENEVER the user refers to a prior discussion — 'the X thread', 'when we talked about Y', 'like we decided before' — instead of answering from memory. Put the topic in `query` and leave `project` unset (topic and working directory routinely differ). Every result carries a clickable session link and a `session id`; call `read_session` with that id and the result's `item id` as `item_id` to read the passage, then page around its position, before you answer. When you cite one of these sessions, copy its link exactly as returned."
const READ_SESSION_DESC =
  "Read any Solus session by id: its status, task, pending input, and timeline (view messages or activity). Keep reads small. A session not on this host is looked up on your other hosts, then on your organizations' Solus APIs. Name it by its `link`."
const SEND_SESSION_DESC =
  "Send a message to another Solus session. `delivery` 'queue' (default) runs it after the session's current turn; 'steer' changes the turn in progress now, and falls back to queue if that turn cannot take it. Its outcome comes back to you like a start_sessions report. Cannot target your own session."
const STOP_SESSION_DESC =
  "Stop another running Solus session and clear its queued prompts. Cannot target your own session."

// ─── Helpers ───

function fallbackAgentTargets(): AgentTarget[] {
  return AGENT_PROVIDER_VALUES.map((agentProvider) => {
    const profiles = MODEL_PROFILES[agentProvider] ?? {}
    const models = Object.entries(profiles).map(([id, profile]) => ({
      id,
      label: profile.label,
      reasoningLevels: profile.reasoningLevels,
      defaultReasoningEffort: profile.defaultReasoningEffort,
      defaultContextWindow: profile.defaultContextWindow,
    }))
    return {
      provider: agentProvider,
      label: agentProvider === 'claude-code' ? 'Claude Code' : 'Codex',
      available: true,
      defaultModel: models.find((model) => profiles[model.id]?.isDefault)?.id ?? models[0]?.id ?? '',
      models,
    }
  })
}

export async function listAgentTargets(): Promise<AgentTarget[]> {
  return sessionController?.listAgentTargets
    ? await sessionController.listAgentTargets()
    : fallbackAgentTargets()
}

function truncate(text: string, max: number): string {
  const oneLine = text.replace(/\s+/g, ' ').trim()
  return oneLine.length > max ? `${oneLine.slice(0, Math.max(0, max - 1))}…` : oneLine
}

export function sessionLink(meta: Pick<SessionMeta, 'provider' | 'sessionId' | 'slug' | 'cwd' | 'serverId'>): string {
  const label = meta.slug || meta.sessionId.slice(0, 8)
  const serverId = meta.serverId ? `&serverId=${encodeURIComponent(meta.serverId)}` : ''
  const cwd = meta.cwd ? `&cwd=${encodeURIComponent(meta.cwd)}` : ''
  return `[${label}](session://open?provider=${meta.provider}&sessionId=${meta.sessionId}${serverId}${cwd})`
}

/** Match the agent's free-text `project` against the known git-roots. Simple by
 *  design: exact-ish name/path via case-insensitive substring, no fuzzy scoring.
 *  One hit → scope it; several partial hits → hand back candidates so the model
 *  re-picks; zero hits → 'none' so the caller searches all projects rather than
 *  dead-ending on a wall of every known root. */
function resolveProject(
  input: string,
):
  | { kind: 'one'; projectRoot: string; name: string }
  | { kind: 'candidates'; candidates: Array<{ projectRoot: string; name: string; count: number }> }
  | { kind: 'none' } {
  const roots = listProjectRoots()
  const q = input.trim().toLowerCase()
  const exact = roots.filter((r) => r.name.toLowerCase() === q || r.projectRoot.toLowerCase() === q)
  const hits = exact.length ? exact
    : roots.filter((r) => r.name.toLowerCase().includes(q) || r.projectRoot.toLowerCase().includes(q))
  if (hits.length === 1) return { kind: 'one', projectRoot: hits[0].projectRoot, name: hits[0].name }
  if (hits.length === 0) return { kind: 'none' }
  return { kind: 'candidates', candidates: hits }
}

async function taskSummaryForSession(sessionId: string): Promise<string | null> {
  const taskId = await taskIdForSession(ANY_ORGANIZATION, sessionId)
  if (!taskId) return null
  // A link needs no copy of the task: the key still names it.
  const task = await loadTask(taskId)
  return task ? `${task.id} [${task.category}] ${task.title}` : taskId
}

/** The time window of a search. */
interface SearchWindow {
  sinceTs: number | undefined
  untilTs: number | undefined
  rangeNote: string
}

/**
 * Absolute time bounds for a search. A date-only `before` covers through the
 * end of that day. With no bounds at all the search covers the last two weeks;
 * giving either bound leaves the other side open.
 */
function searchWindow(afterArg: string, beforeArg: string): SearchWindow | { error: string } {
  const parseBound = (value: string, endOfDay: boolean): number | null => {
    const base = new Date(value).getTime()
    if (!Number.isFinite(base)) return null
    return endOfDay && /^\d{4}-\d{2}-\d{2}$/.test(value) ? base + 86_399_999 : base
  }
  const sinceTs = afterArg ? parseBound(afterArg, false) : undefined
  if (sinceTs === null) return { error: `search_sessions: could not parse after="${afterArg}". Use an ISO date like 2026-06-01 or 2026-06-01T09:00:00Z.` }
  const untilTs = beforeArg ? parseBound(beforeArg, true) : undefined
  if (untilTs === null) return { error: `search_sessions: could not parse before="${beforeArg}". Use an ISO date like 2026-06-30 or 2026-06-30T23:59:59Z.` }
  if (sinceTs !== undefined && untilTs !== undefined && sinceTs > untilTs) {
    return { error: `search_sessions: after (${afterArg}) is later than before (${beforeArg}) — no messages can match.` }
  }
  if (sinceTs !== undefined || untilTs !== undefined) return { sinceTs, untilTs, rangeNote: '' }
  const now = Date.now()
  return {
    sinceTs: now - 14 * 24 * 60 * 60 * 1_000,
    untilTs: now,
    rangeNote: 'No time range given — searched the last 2 weeks. Pass after="YYYY-MM-DD" (optionally with before) to search a different window.\n\n',
  }
}

/** Where the outcome goes, in the call's first line. */
export function outcomeNote(report: boolean, waitMs: number, waited: OrchestrationItem | null | undefined): string {
  if (waited?.type === 'report') return ' It finished while you waited; its report follows.'
  if (waited?.type === 'notice') return ` It stopped while you waited; the notice follows. It is still open${report ? ', and its outcome comes back here' : ''}.`
  const still = waitMs > 0 ? ` Still running after ${Math.round(waitMs / 1000)} s.` : ''
  return `${still}${report ? ' Its outcome comes back here.' : ''}`
}

/** What arrived while the call waited. Last in the result, after the exchange
 *  tag, so a report's reply runs to the end of the text. */
export function waitedBlock(waited: OrchestrationItem | null | undefined): string {
  return waited ? `\n\n${formatOrchestrationItem(waited)}` : ''
}

/** The other host a session the caller (a session or an outside app) started runs on, if any. */
function remoteHostOf(deps: SessionToolDeps, sessionId: string): string | undefined {
  const sender = senderOf(deps)
  return sender ? sessionOrchestration?.remoteHostOf?.(sender, sessionId) : undefined
}

export async function findSession(sessionId: string): Promise<SessionMeta | null> {
  if (!sessionController) return null
  return sessionController.getSessionInfo(sessionId)
}

// ─── Executor (shared by Claude SDK tool + Codex handler) ───

export interface SessionToolResult {
  ok: boolean
  text: string
}

export async function executeSessionTool<Input>(
  name: string,
  args: Input,
  deps: SessionToolDeps = {},
): Promise<SessionToolResult> {
  const handler = SESSION_TOOL_HANDLERS.get(name)
  if (!handler) return { ok: false, text: `Unknown session tool: ${name}` }
  try {
    return await handler(args, deps)
  } catch (err: any) {
    log.error('session_tool_failed', { tool: name, error: err instanceof Error ? err.message : String(err) })
    return { ok: false, text: `Session tool error: ${String(err?.message ?? err)}` }
  }
}

type SessionToolHandler = <Input>(args: Input, deps: SessionToolDeps) => Promise<SessionToolResult>

/** Validate at dispatch so each handler receives only its schema's output. */
function validatedSessionTool<Args>(
  schema: z.ZodType<Args>,
  handler: (args: Args, deps: SessionToolDeps) => Promise<SessionToolResult>,
  invalidArguments: (error: z.ZodError) => string,
): SessionToolHandler {
  return async (args, deps) => {
    const parsed = schema.safeParse(args)
    if (!parsed.success) {
      return { ok: false, text: invalidArguments(parsed.error) }
    }
    return handler(parsed.data, deps)
  }
}

async function listAgentTargetsTool(args: z.infer<z.ZodObject<typeof listAgentTargetsFields>>, deps: SessionToolDeps): Promise<SessionToolResult> {
  if (args.host) {
    const remote = await connectRemoteHost(args.host, reachCallerOf(deps.ctx))
    if ('error' in remote) return { ok: false, text: remote.error }
    const targets = await remoteAgentTargets(remote)
    if ('error' in targets) return { ok: false, text: targets.error }
    const projects = await remoteProjects(remote)
    return { ok: true, text: JSON.stringify({ host: remote.label, targets: currentModelsOnly(targets), ...(projects && { projects }) }, null, 2) }
  }
  return { ok: true, text: JSON.stringify({ targets: currentModelsOnly(await listAgentTargets()) }, null, 2) }
}

/** A target as list_agent_targets prints it: the current models, and how many superseded ones it left out. */
type ListedTarget = AgentTarget & { legacyModelsOmitted?: number }

/** Keep the list short: a superseded model stays valid for start_sessions, but an agent reading
 *  every generation of every provider picks an old one as often as not. */
function currentModelsOnly(targets: readonly AgentTarget[]): ListedTarget[] {
  return targets.map((target) => {
    const models = target.models.filter((model) => !isLegacyModel(target.provider, model.id))
    const omitted = target.models.length - models.length
    return omitted > 0 ? { ...target, models, legacyModelsOmitted: omitted } : target
  })
}

const NO_HOST_REACH = 'Only a person with access to this host can reach their other hosts from it.'

async function listHostsTool(_args: Record<string, never>, deps: SessionToolDeps): Promise<SessionToolResult> {
  const caller = reachCallerOf(deps.ctx)
  const hosts = caller ? await listedRemoteHosts(caller) : null
  if (!hosts) return { ok: false, text: 'Only a person with host access can list their other hosts.' }
  return { ok: true, text: JSON.stringify({ hosts }, null, 2) }
}

/** The hosts `list_hosts` shows a caller, with their status; null when its person reaches none from here. */
export async function listedRemoteHosts(caller: ReachCaller): Promise<ListedRemoteHost[] | null> {
  const request = reachRequestOf(caller)
  if (!request) return null
  return remoteHosts ? remoteHosts.summaries(request) : []
}

/** The connection to one of the person's other hosts, by id or name. */
export async function connectRemoteHost(ref: string, caller: ReachCaller | null): Promise<RemoteHost | { error: string }> {
  if (!remoteHosts) return { error: 'This host cannot reach other hosts.' }
  const request = caller ? reachRequestOf(caller) : null
  if (!request) return { error: NO_HOST_REACH }
  return remoteHosts.connectTo(request, ref)
}

/** What the caller's person may reach; with no controller (tests, a bare host), the owner's own reach. */
function reachRequestOf(caller: ReachCaller): ReachRequest | null {
  return sessionController?.reachRequestFor ? sessionController.reachRequestFor(caller) : { account: null, isOwner: true }
}

/** What another host offers, read the way a client reads it. */
export async function remoteAgentTargets(remote: RemoteHost): Promise<AgentTarget[] | { error: string }> {
  try {
    const info = await remote.call('the agent list', () => remote.api.start())
    return info.agents.map(agentTargetFromMetadata)
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

/** The projects on another host, so a session there can start in one; null when that host does not answer. */
async function remoteProjects(remote: RemoteHost): Promise<{ name: string; path: string }[] | null> {
  try {
    const projects = await remote.call('the project list', () => remote.api.listProjects())
    return projects.map((project) => ({ name: project.folderName, path: project.path }))
  } catch (error) {
    log.warn('remote_projects_unavailable', { host: remote.label, error: error instanceof Error ? error.message : String(error) })
    return null
  }
}

async function readSessionTool(args: z.infer<z.ZodObject<typeof readSessionFields>>, deps: SessionToolDeps): Promise<SessionToolResult> {
  if (!sessionController) return { ok: false, text: 'read_session is unavailable — no session controller is wired.' }
  const controller = sessionController
  const request: TimelineRequest = {
    view: args.view ?? 'messages',
    afterPosition: args.after_position ?? -1,
    limit: Math.min(args.limit ?? 50, MAX_READ_ITEMS),
    maxCharsPerItem: Math.min(args.max_chars_per_item ?? 20_000, MAX_ITEM_CHARS),
    ...(args.item_id !== undefined && { itemId: args.item_id, textOffset: args.text_offset ?? 0 }),
  }
  const requestedId = args.session_id.trim()
  // A member's or guest's turn reads only a session the person may open.
  if (!(await toolMayRead({ kind: 'session', id: requestedId }))) return { ok: false, text: `No session ${requestedId} that this turn may read.` }
  const meta = await findSession(requestedId)
  if (!meta) {
    const remote = await findOffHost(requestedId, reachCallerOf(deps.ctx))
    // Its task and pending input stay on the host that holds it.
    if (remote) return readResult({ meta: remote.meta, status: remote.meta.status ?? 'idle', foundOn: remote.source }, await remote.load(), request)
    const remoteHost = remoteHostOf(deps, requestedId)
    if (remoteHost) return { ok: false, text: `Session ${requestedId} runs on ${remoteHost}, which did not answer. Its report comes back here, and read_session_exchange reads it.` }
    return { ok: false, text: `Session ${requestedId} not found on this host, your other hosts, or your organizations' Solus APIs.` }
  }
  // The session read may name a thread; everything below names the session.
  const sessionId = meta.sessionId
  const messages = await controller.loadSessionTail(meta.provider, sessionId, meta.projectPath || deps.ctx?.cwd)
  return readResult({
    meta,
    status: controller.liveStatus(sessionId) ?? meta.status ?? 'idle',
    executedModel: controller.executedModel?.(sessionId),
    task: await taskSummaryForSession(sessionId),
    pendingInput: formatPendingInputReport(controller.pendingInputEvents(sessionId)),
  }, messages, request)
}

/** What read_session says about a session beside its timeline. */
interface SessionReadContext {
  meta: SessionMeta
  status: SessionStatus
  /** The model the provider reported running; read_session names it beside the requested `model`. */
  executedModel?: string
  task?: string | null
  pendingInput?: string | null
  /** The other host or Solus API that answered, when this host does not hold it. */
  foundOn?: string
}

function readResult(context: SessionReadContext, messages: readonly SessionLoadMessage[], request: TimelineRequest): SessionToolResult {
  const page = readTimeline(messages, request)
  const { meta } = context
  if (request.itemId !== undefined && !page.items.length) return { ok: false, text: `Session ${meta.sessionId} has no item ${request.itemId}.` }
  const session = {
    sessionId: meta.sessionId,
    link: sessionLink(meta),
    title: meta.customTitle || meta.slug || null,
    status: context.status,
    provider: meta.provider,
    model: meta.model ?? null,
    ...(context.executedModel !== undefined && { executedModel: context.executedModel }),
    reasoningEffort: meta.reasoningEffort ?? null,
    workingDirectory: meta.cwd,
    branch: meta.branch ?? null,
    parentSessionId: meta.delegation?.parentSessionId ?? null,
    ...(context.foundOn !== undefined && { foundOn: context.foundOn }),
    ...(context.task !== undefined && { task: context.task }),
    ...(context.pendingInput && { pendingInput: context.pendingInput }),
    itemCount: page.itemCount,
    updatedAt: meta.lastTimestamp,
  }
  return { ok: true, text: JSON.stringify({ session, items: page.items, nextPosition: page.nextPosition, hasMore: page.hasMore }, null, 2) }
}

/** The session on one of the person's other hosts or organizations' Solus APIs; null when none has it. */
async function findOffHost(sessionId: string, caller: ReachCaller | null): Promise<RemoteSession | null> {
  if (!caller) return null
  const request = reachRequestOf(caller)
  const targets = remoteHosts && request ? await remoteHosts.list(request) : []
  const hosts = 'error' in targets ? [] : targets.flatMap((target) => {
    const connected = remoteHosts!.connect(target)
    return 'error' in connected ? [] : [connected]
  })
  const apis = sessionController?.organizationApisFor?.(caller) ?? []
  return findRemoteSession(sessionId, hosts, apis)
}

async function searchSessionsTool(args: z.infer<z.ZodObject<typeof searchSessionsFields>>): Promise<SessionToolResult> {
  const query = args.query.trim()
  if (!query) return { ok: false, text: 'search_sessions requires a non-empty query.' }

  const role = args.role
  const window = searchWindow(args.after?.trim() ?? '', args.before?.trim() ?? '')
  if ('error' in window) return { ok: false, text: window.error }
  const { sinceTs, untilTs, rangeNote } = window
  const limit = Math.min(args.limit ?? 10, MAX_READ_PAGE)

  // Resolve the optional project scope. No project → search all projects.
  let projectRoot: string | undefined
  let scopeNote = ''
  const projectArg = args.project?.trim() ?? ''
  if (projectArg) {
    const resolved = resolveProject(projectArg)
    if (resolved.kind === 'one') {
      projectRoot = resolved.projectRoot
      scopeNote = `Scoped to project ${resolved.name} (${resolved.projectRoot}).\n\n`
    } else if (resolved.kind === 'candidates') {
      const list = resolved.candidates
        .map((c) => `- ${c.name} (${c.projectRoot}) — ${c.count} session${c.count === 1 ? '' : 's'}`)
        .join('\n')
      return { ok: true, text: `"${projectArg}" matched more than one project. Re-call with an exact name from:\n${list}` }
    } else {
      // No known git-root matched — don't dead-end. Search all projects by
      // content (the reliable path anyway) and say so.
      scopeNote = `No project matched "${projectArg}" — searched all projects instead.\n\n`
    }
  }

  const found = searchSessionIndex(query, {
    projectRoot,
    role: role === 'any' ? undefined : role,
    sinceTs,
    untilTs,
    limit,
  }).results
  // A member's or guest's turn finds only sessions the person may open.
  const readable = await Promise.all(found.map((result) => toolMayRead({ kind: 'session', id: result.session.sessionId })))
  const results = found.filter((_, index) => readable[index])
  if (!results.length) return { ok: true, text: `${scopeNote}${rangeNote}No matching sessions.` }
  const lines = results.map(({ session, snippet, ts, target }) => {
    const project = session.projectRoot ? basename(session.projectRoot) : '(unknown)'
    const item = target ? `\nitem id: ${messageItemId(target.role, target.messageId, target.timestamp)}` : ''
    return `${sessionLink(session)}\nproject: ${project} (${session.projectRoot ?? session.cwd})\nprovider: ${session.provider}\nsession id: ${session.sessionId}${item}\ntimestamp: ${new Date(ts).toISOString()}\nsnippet: ${snippet ? truncate(plainSnippet(snippet), 500) : '(matched by its name)'}`
  })
  const nextStep = '→ To read a passage, call read_session with its session id and item_id. Its position tells you where to page from: after_position reads what follows it.'
  return { ok: true, text: `${scopeNote}${rangeNote}Search results:\n\n${lines.join('\n\n')}\n\n${nextStep}` }
}

async function sendSessionTool(args: z.infer<z.ZodObject<typeof sendSessionFields>>, deps: SessionToolDeps): Promise<SessionToolResult> {
  if (!sessionOrchestration) return { ok: false, text: 'send_session is unavailable — no session orchestrator is wired.' }
  const sessionId = args.session_id.trim()
  const callerSessionId = deps.ctx?.sessionId
  const sender = senderOf(deps)
  if (!sender) return { ok: false, text: 'send_session is unavailable before the calling session is initialized.' }
  if (sessionId === callerSessionId) return { ok: false, text: 'Cannot message your own session.' }
  const message = args.message
  if (!message.trim() && !args.release_rate_limit) return { ok: false, text: 'send_session requires a non-empty message.' }
  // An outside app has no session to report to: it reads the result itself.
  const reportsBack = !!callerSessionId
  const waitMs = args.wait_seconds * 1000
  const order = sendOrderFor(args, reportsBack)
  const recipient = await sendRecipient(sessionId, deps)
  if ('error' in recipient) return { ok: false, text: recipient.error }
  const model = await checkedSend(args, recipient)
  if ('error' in model) return { ok: false, text: model.error }
  order.model = model.choice
  if (!message.trim()) return releaseOnly(sessionOrchestration, sender, recipient, deps)
  const attachError = await attachTo(order, args.attachments, deps)
  if (attachError) return { ok: false, text: attachError }
  const sent = await sessionOrchestration.send(sender, recipient.sessionId, order, recipient.host)
  const dispatch = DISPATCH_VERBS[sent.disposition]
  const provider = recipient.meta?.provider ?? sessionOrchestration.readExchange?.(sender, sent.exchangeId)?.provider ?? deps.ctx!.agentProvider
  return {
    ok: true,
    text: `${dispatch} ${recipientLink(recipient, provider)}.${modelNote(model.choice, recipient)}${releaseNote(sent.rateLimitReleased)}${holdNote(sent.rateLimitHold)}${outcomeNote(reportsBack, waitMs, sent.waited)}${clientReadNote(!callerSessionId, sent.exchangeId, sent.waited)}\n${formatExchangeTag({ messageId: sent.exchangeId, sessionId: recipient.sessionId, provider, serverId: recipient.host?.installationId })}${waitedBlock(sent.waited)}`,
  }
}

/** Refuses a send this host cannot carry or its person may not make; else the model it chose. */
async function checkedSend(args: z.infer<z.ZodObject<typeof sendSessionFields>>, recipient: SendRecipient): Promise<{ choice?: ModelChoice } | { error: string }> {
  // Another host checks its own sessions; here the turn's person must be allowed what a client sends.
  const refused = recipient.meta ? await refusalOf(sendCommands(args), recipient.sessionId) : null
  return refused ? { error: refused } : modelChoiceFor(args, recipient)
}

/** The commands a send is, as a person's client would send them. */
function sendCommands(args: Pick<z.infer<z.ZodObject<typeof sendSessionFields>>, 'message' | 'delivery' | 'release_rate_limit'>): ToolCommand[] {
  const commands: ToolCommand[] = []
  if (args.message.trim()) commands.push('promptHeadlessSession')
  if (args.delivery === 'restart') commands.push('stopSession')
  if (args.release_rate_limit) commands.push('rateLimitDecision')
  return commands
}

/** Why the turn's person may not send these commands to the session, or null when they may. */
export async function refusalOf(commands: readonly ToolCommand[], sessionId: string): Promise<string | null> {
  try {
    for (const command of commands) await assertToolMay(command, sessionId)
    return null
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

const DISPATCH_VERBS = {
  queued: 'Queued for',
  steered: 'Steered the turn in progress in',
  started: 'Sent to',
} satisfies { [disposition in SentMessage['disposition']]: string }

function sendOrderFor(args: z.infer<z.ZodObject<typeof sendSessionFields>>, notify: boolean): SendOrder {
  // A restart is a queued message that stops the turn in progress first.
  const order: SendOrder = { prompt: args.message, delivery: args.delivery === 'restart' ? 'queue' : args.delivery, notify, waitMs: args.wait_seconds * 1000 }
  if (args.request_id) order.requestId = args.request_id
  if (args.release_rate_limit) order.releaseRateLimit = true
  if (args.delivery === 'restart') order.restart = true
  return order
}

/** An empty message with release_rate_limit: release the hold, and send nothing. */
async function releaseOnly(orchestration: SessionOrchestration, sender: string, recipient: SendRecipient, deps: SessionToolDeps): Promise<SessionToolResult> {
  const released = await orchestration.releaseRateLimit(sender, recipient.sessionId)
  const link = recipientLink(recipient, recipient.meta?.provider ?? deps.ctx!.agentProvider)
  return released
    ? { ok: true, text: `Released the rate-limit hold of ${link}. The messages it held run now, and their reports come back as before.` }
    : { ok: false, text: `No rate limit holds ${link}. Nothing was sent.` }
}

/** The provider and model the sender chose for the message, checked against the catalog of
 *  the host that runs the session, as start_sessions checks them; undefined when it chose
 *  none. A field it leaves out keeps the session's own value, unless the provider changes. */
async function modelChoiceFor(
  args: Pick<z.infer<z.ZodObject<typeof sendSessionFields>>, 'agent_provider' | 'model_id' | 'reasoning_effort'>,
  recipient: SendRecipient,
): Promise<{ choice?: ModelChoice } | { error: string }> {
  if (!args.agent_provider && !args.model_id && !args.reasoning_effort) return {}
  const place = await runsOn(recipient)
  if ('error' in place) return place
  const { meta, targets, current } = place
  const provider = args.agent_provider ?? current
  const keepsModel = provider === current
  const runner = chooseRunner(targets, provider,
    args.model_id ?? (keepsModel ? meta.model ?? undefined : undefined),
    args.reasoning_effort ?? (keepsModel && !args.model_id ? meta.reasoningEffort ?? undefined : undefined))
  if ('error' in runner) return runner
  return { choice: { provider: runner.provider, modelId: runner.modelId, reasoningEffort: runner.reasoningEffort } }
}

/** The session as its own host has it, the catalog of that host, and the provider that holds its thread now. */
async function runsOn(recipient: SendRecipient): Promise<{ meta: SessionMeta; targets: readonly AgentTarget[]; current: AgentId } | { error: string }> {
  const { host } = recipient
  if (!host) {
    const targets = await sessionController?.listAgentTargets?.()
    return targets ? { meta: recipient.meta, targets, current: threadProviderOf(recipient.meta) } : { error: 'The provider catalog of this host is unavailable.' }
  }
  const meta = await host.call('the session read', () => host.api.getSessionInfo(recipient.sessionId)).catch(() => null)
  if (!meta) return { error: `Session ${recipient.sessionId} was not found on ${host.label}.` }
  const targets = await remoteAgentTargets(host)
  // Another host hands a session off by its own lineage; from here its last provider is the one known.
  return 'error' in targets ? targets : { meta, targets, current: meta.provider }
}

/** The provider that holds the session's thread now: after a handoff, the lineage's. */
function threadProviderOf(meta: SessionMeta): AgentId {
  return resolveSessionLineageById(meta.sessionId)?.active.provider ?? meta.provider
}

function modelNote(model: ModelChoice | undefined, recipient: SendRecipient): string {
  if (!model) return ''
  // Another host tells a handoff by its own lineage; this host does not know it.
  const handoff = !!recipient.meta && model.provider !== threadProviderOf(recipient.meta)
  return ` It runs on ${model.provider} · ${model.modelId} (${model.reasoningEffort})${handoff ? ', and the session hands off to that provider with its context when it starts' : ''}.`
}

function releaseNote(released: boolean | undefined): string {
  if (released === undefined) return ''
  return released ? ' Released its rate-limit hold.' : ' No rate limit held it.'
}

/** Says that a queued message waits for the reset, so the sender does not read "Queued" as "runs next". */
function holdNote(hold: RateLimitHold | undefined): string {
  if (!hold) return ''
  const until = hold.resetsAt ? `until ${new Date(hold.resetsAt).toISOString()}` : 'until the limit resets (no reset time known)'
  const limit = hold.limitType ? ` (${hold.limitType})` : ''
  return ` A rate limit${limit} holds it ${until}. If the user says the limit is reset, call send_session with release_rate_limit=true and an empty message: this message is already queued.`
}

/** Who a message goes to: a session on this host, or one this session started on another. */
type SendRecipient =
  | { sessionId: string; meta: SessionMeta; host?: undefined }
  | { sessionId: string; meta?: undefined; host: RemoteHost }

async function sendRecipient(sessionId: string, deps: SessionToolDeps): Promise<SendRecipient | { error: string }> {
  const remoteHost = remoteHostOf(deps, sessionId)
  if (remoteHost) {
    // The other host is reached for the caller's person, as for start_sessions.
    const host = await connectRemoteHost(remoteHost, reachCallerOf(deps.ctx))
    return 'error' in host ? host : { sessionId, host }
  }
  const meta = await findSession(sessionId)
  if (!meta) return { error: `Session ${sessionId} not found.` }
  if (meta.sessionId === deps.ctx?.sessionId) return { error: 'Cannot message your own session.' }
  return { sessionId: meta.sessionId, meta }
}

/** A client opens a session on another host by that host's id. */
function recipientLink(recipient: SendRecipient, provider: AgentId): string {
  if (recipient.meta) return sessionLink(recipient.meta)
  const { host } = recipient
  return `${sessionLink({ provider, sessionId: recipient.sessionId, slug: null, cwd: '', serverId: host.installationId })} on ${host.label}`
}

/** Adds the files the agent attached to the order. Returns why one cannot be sent, or null. */
export async function attachTo(order: { attachments?: string[] }, paths: string[] | undefined, deps: SessionToolDeps): Promise<string | null> {
  if (!paths?.length) return null
  const checked = await checkAttachments(paths, deps.ctx?.cwd ?? resolveHomePath('~'))
  if ('error' in checked) return checked.error
  order.attachments = checked
  return null
}

const readExchangeFields = {
  exchange_id: z.string().min(1).describe('The exchange id returned by start_sessions or send_session.'),
  reply_offset: z.number().int().nonnegative().optional().describe('Read the full saved reply in bounded pages. Start at 0, then use the returned next_reply_offset until it is null. Offsets count UTF-16 code units.'),
}

async function readExchangeTool(args: z.infer<z.ZodObject<typeof readExchangeFields>>, deps: SessionToolDeps): Promise<SessionToolResult> {
  const sender = senderOf(deps)
  if (!sender) return { ok: false, text: 'read_session_exchange requires exchange_id and an initialized calling session.' }
  // An exchange is read only by who sent it: its session, or the app whose key it carries.
  const exchange = sessionOrchestration?.readExchange?.(sender, args.exchange_id)
  if (!exchange) return { ok: false, text: deps.ctx?.sessionId ? 'Exchange not found for this calling session.' : 'Exchange not found for this app.' }
  const lines = [`Exchange ${exchange.exchangeId}: ${exchange.state}. Session ${exchange.targetSessionId}.`]
  if (exchange.deliveryState) lines.push(`Report delivery: ${exchange.deliveryState}.`)
  if (exchange.report) {
    const offset = args.reply_offset
    if (offset === undefined) lines.push(formatOrchestrationItem({ type: 'report', report: exchange.report }))
    else {
      const reply = exchange.report.reply
      if (offset > reply.length) return { ok: false, text: `reply_offset exceeds the saved reply length (${reply.length}).` }
      const end = Math.min(reply.length, offset + ORCHESTRATION_LIMITS.replyPage)
      lines.push(`Reply characters ${offset}-${end} of ${reply.length}:\n${reply.slice(offset, end)}`, `next_reply_offset: ${end < reply.length ? end : 'null'}`)
    }
  }
  return { ok: true, text: lines.join('\n\n') }
}

async function stopSessionTool(args: z.infer<z.ZodObject<typeof stopSessionFields>>, deps: SessionToolDeps): Promise<SessionToolResult> {
  if (!sessionOrchestration) return { ok: false, text: 'stop_session is unavailable — no session orchestrator is wired.' }
  const sessionId = args.session_id.trim()
  if (sessionId === deps.ctx?.sessionId) return { ok: false, text: 'Cannot stop your own session.' }
  const sender = senderOf(deps)
  const remoteHost = remoteHostOf(deps, sessionId)
  if (remoteHost) {
    return await sessionOrchestration.stop(sender, sessionId)
      ? { ok: true, text: `Asked ${remoteHost} to stop session ${sessionId}. Its report says when it stopped.` }
      : { ok: true, text: `Session ${sessionId} on ${remoteHost} is not running a turn you sent.` }
  }
  const meta = await findSession(sessionId)
  if (!meta) return { ok: false, text: `Session ${sessionId} not found.` }
  const refused = await refusalOf(['stopSession'], meta.sessionId)
  if (refused) return { ok: false, text: refused }
  return await sessionOrchestration.stop(sender, meta.sessionId)
    ? { ok: true, text: `Stopped session ${sessionId}.` }
    : { ok: true, text: `Session ${sessionId} is not currently running.` }
}

const SESSION_TOOL_HANDLERS = new Map<string, SessionToolHandler>([
  ['list_hosts', validatedSessionTool(z.object({}), listHostsTool, () => 'list_hosts takes no arguments.')],
  ['list_agent_targets', validatedSessionTool(z.object(listAgentTargetsFields), listAgentTargetsTool, () => 'list_agent_targets received invalid arguments.')],
  ['read_session', validatedSessionTool(z.object(readSessionFields), readSessionTool,
    (error) => `read_session received invalid arguments: ${error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`)],
  ['read_session_exchange', validatedSessionTool(z.object(readExchangeFields), readExchangeTool, () => 'read_session_exchange requires exchange_id and an initialized calling session.')],
  ['search_sessions', validatedSessionTool(z.object(searchSessionsFields), searchSessionsTool, () => 'search_sessions requires a non-empty query.')],
  ['send_session', validatedSessionTool(z.object(sendSessionFields).strict(), sendSessionTool, () => 'send_session received invalid arguments.')],
  ['stop_session', validatedSessionTool(z.object(stopSessionFields), stopSessionTool, () => 'stop_session requires session_id.')],
])

function sessionAgentTool(
  name: string,
  description: string,
  inputFields: AgentTool['inputFields'],
  requiresApproval: boolean,
): AgentTool {
  return {
    name,
    description,
    inputFields,
    requiresApproval,
    execute: async (args, context) => executeSessionTool(name, args, {
      ctx: {
        agentProvider: context.provider,
        cwd: resolveHomePath(context.cwd),
        sessionId: context.sessionId(),
        requesterKey: context.requesterKey?.(),
      },
    }),
  }
}

export const searchSessionsAgentTool = sessionAgentTool('search_sessions', SEARCH_SESSIONS_DESC, searchSessionsFields, false)
export const listAgentTargetsAgentTool = sessionAgentTool('list_agent_targets', LIST_AGENT_TARGETS_DESC, listAgentTargetsFields, false)
export const readSessionExchangeAgentTool = sessionAgentTool('read_session_exchange', 'Read the stored state and result of a message this session (or this app) sent. Use when a result is needed mid-turn, or after a timeout or restart. This read does not consume or cancel a pending report. A completed provider turn can still be waiting_for_children; settled is the final exchange result.', readExchangeFields, false)
export const readSessionAgentTool = sessionAgentTool('read_session', READ_SESSION_DESC, readSessionFields, false)
// Strict, as start_sessions: a field the tool does not have, such as the old
// `report`, is refused, never ignored.
export const sendSessionAgentTool: AgentTool = { ...sessionAgentTool('send_session', SEND_SESSION_DESC, sendSessionFields, false), strictInput: true }
export const stopSessionAgentTool = sessionAgentTool('stop_session', STOP_SESSION_DESC, stopSessionFields, false)
