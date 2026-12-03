import { prepareProviderRun } from './seats/provider-runtime'
import { SessionPermissionStore } from '../data/sessions/session-permission-store'
import { RunLedger } from '../data/sessions/run-ledger'
import { EventEmitter } from 'events'
import { join } from 'path'
import { createLogger } from '../logger'
import { CheckoutService } from '../git/checkout-service'
import { AgentRunner, type AgentRun, type AgentRunRequest, type AgentRunSessionState } from './agents/agent-runner'
import type { AgentTool } from './agents/tools/agent-tool'
import { runInputFromContext } from './agents/run-input'
import { actingPreferences } from './person-settings'
import { buildHandoff } from './agents/session-handoff'
import { isWindowClosed } from './rate-limits'
import { UsageLimitsStore } from '../usage/usage-store'
import { AttentionService } from '../attention/attention-service'
import { prepareSessionTask } from '../data/tasks/session-task'
import { recordSessionExecutionPreferences } from '../data/sessions/session-states'
import { ResponseTextBuffer } from './sessions/response-text-buffer'
import { SessionActivity } from './sessions/session-activity'
import { AppModelContexts } from './sessions/app-model-contexts'
import { inheritedOrganizationOf, parentSessionIdOf, recordSessionSettings } from './sessions/session-settings'
import { LOCAL_ORGANIZATION_ID } from '../admission/principal'
import { organizationOfSession } from '../data/sessions/session-records'
import { inheritSessionOrganization } from './sessions/turn-organization'
import { getIndexedSession } from '../db/session-indexer'
import { cancelProvisionalSessionHandoff, resolveSessionLineageById, sessionIdOfThread } from '../data/sessions/session-lineage'
import { type RunExchanges, type SessionOrchestrator } from './orchestration/session-orchestrator'
import type { SessionExchanges } from './orchestration/session-exchanges'
import type { SessionChildColumns } from '../data/sessions/session-delegations'
import type { RateLimitHold } from './orchestration/session-orders'
import { ClaudeGoalStore } from '../data/sessions/claude-goal-store'
import type { AgentBackend, RunHandle } from './agents/agent-backend'
import type { AgentId, AgentMetadata, BackendSession, NormalizedEvent, IpcContext, PromptOptions, SessionRunInput, SessionStarter, AcceptPlanRequest, AcceptPlanResult } from '@solus/contracts/types'
import { isSessionBusyStatus, isSteerableStatus, projectScopeOf } from '@solus/contracts/types'
import { activityLeases } from './activity-leases'
import { SessionEmitter } from './observability/session-emitter'
import { isSeatProvider, seatKey, type SeatStore, type TurnSeat } from './seats/seat-manager'
import { HOST_LOGIN_SEAT, type Seat } from '@solus/contracts/seats'
import { attributionOf, HOST_ACTOR, seatFor, type Actor, type AgentVia } from '../admission/actor'
import type { Activity, ActivityKind, ActivitySubject } from '@solus/contracts/activity'
import { appendActivity, newActivity } from '../data/activity/activity'
import { RunScheduler } from './sessions/run-scheduler'
import { RateLimitPark } from './sessions/rate-limit-park'
import { RestartRecovery } from './sessions/restart-recovery'
import { SessionStatuses } from './sessions/session-statuses'
import { ProviderEvents } from './sessions/provider-events'
import { InputRequests } from './sessions/input-requests'
import { RunLauncher } from './sessions/run-launcher'
import type { CodebaseCopyRun, RepositoryRun } from './sessions/dispatch-repository'
import { SessionWatchers } from './sessions/session-watchers'
import { SessionHistory } from './sessions/session-history'
import { ProviderHandoffs } from './sessions/provider-handoffs'
import { SessionCheckouts } from './sessions/session-checkouts'
import { SessionFolders } from './sessions/session-folders'
import { SessionTaskFolders } from './sessions/session-task-folders'
import { PromptDispatch } from './sessions/prompt-dispatch'
import { BackgroundTasks, hasOpenBackgroundQuery } from './sessions/background-work'
import { Turns } from './sessions/turns'
import type { SessionContinuations } from './sessions/session-continuations'
import type { SessionArchiveWriter } from '../sync/sessions/session-archive-writer'
import type { SessionSync } from './sessions/session-sync'

const log = createLogger('SessionRuntime', 'session-runtime.ts')

/** Cap on the in-flight turn's replay log. A turn this long is pathological; the
 *  bound keeps one runaway session from growing the process without limit. */
const TURN_LOG_MAX_EVENTS = 2000

/** The prompt that starts a turn; a steer joins the turn already running. */
function isTurnPrompt(event: NormalizedEvent): boolean {
  return event.type === 'user_message' && event.delivery !== 'steer'
}

/** What the control plane tells the orchestration layer: each fact about a run
 *  goes to the session role (`received`), each fact about a sender to the sender role. */
type OrchestrationHooks = Pick<SessionOrchestrator,
  | 'reportsAccepted' | 'reportsDisposed' | 'isWaitingForAgents' | 'cancelSentBy' | 'senderTurnEnded'
  | 'childrenAtWork' | 'stopChildren' | 'delegatedRequestOf' | 'standingOf'> & {
  received: Pick<SessionExchanges,
    | 'runQueued' | 'runStarted' | 'runRateLimited' | 'runSettled' | 'runCancelled' | 'sessionStarted'
    | 'inputRequested' | 'inputResolved' | 'runEvent' | 'targetStopped' | 'backgroundExchangeIds' | 'backgroundEnded'>
}

export interface SessionRunLifecycle {
  agentSessionId: Promise<{ agentSessionId: string; taskId?: string }>
  done: Promise<{ output?: string }>
  cancel: () => void
  disposition: 'started' | 'steered' | 'queued'
  queueId?: string
  rateLimitHold?: RateLimitHold
}

export type DispatchTarget =
  | { kind: 'new-session' }
  | { kind: 'session'; sessionId: string }

export interface SessionRunRequest {
  target: DispatchTarget
  input: SessionRunInput
  options: PromptOptions
  tools: AgentTool[]
  /** Solus's id for the conversation this run belongs to — the address every
   *  map in SessionRuntime is keyed by, and the only one a run has before the
   *  provider answers with a thread of its own. */
  sessionId: string
  /** The client that submitted. Unset for a run nobody is waiting on
   *  (automation, MCP, queue drain). Every client gets the user message, this one
   *  too (docs/plans/turn-request.md decision 5). */
  sourceClientId?: string
  /** Set when this run serves a drained queue entry, so a settle can resolve
   *  exactly the agent exchange that queued it. */
  servedQueueId?: string
  /** Dispatch timestamp of the drained queue entry. */
  servedEnqueuedAt?: number
  /** Names this logical prompt across the copies setup, queueing and retries
   *  make of it, so the orchestrator can tell a stale result from a current one. */
  runId?: string
  /** The orchestrator's exchanges this run answers. Opaque here: they arrive
   *  with the prompt, move with a queued retry or a steer, and are reported
   *  once when the run settles. Every copy of a run shares this one array. */
  exchangeIds?: string[]
  /** Stored report receipts accepted by this follow-up. */
  reportExchangeIds?: string[]
  /** The session that created this one and the message it sent: a delegated
   *  child reports to it. An independent child has none. */
  delegation?: { parentSessionId: string; messageId: string; createdAt: number }
  /** Where a new child sits in its parent's tree, recorded with the new thread's
   *  first index row so the child is never indexed without its parent. Set by the
   *  host of the parent, which can be another host. */
  place?: SessionChildColumns
  /** What started this session, recorded with the new thread's first index row
   *  and the session's record (docs/plans/session-starter.md). Set on a run that
   *  makes a session; a later run leaves it unset, and the record keeps its value. */
  startedBy?: SessionStarter
  /** The name the starter gave the new session: saved at its first init as is,
   *  never generated. Set only on a run that makes a session. */
  title?: string
  /** Who asked, and the authority the turn runs as (Step 2 plan §3.3;
   *  docs/plans/turn-request.md §1). Its `user` is the turn's author: the person
   *  whose turn it is, and the sender of a suggestion, whose guest is
   *  `options.suggestedBy`. Its principal decides the seat and the organization:
   *  a link guest's turn runs as the person who shared the link
   *  (`turn-organization.ts`, `seatFor`). Unset for the host's own work:
   *  automations, agent follow-ups, and local prompts. */
  actor?: Actor
  /** The repository to copy before the run starts: a Run on send to a host
   *  that has no checkout yet. Kept only in memory, as it can hold a credential. */
  repository?: RepositoryRun
  /** The paired device that sent the prompt. A sync that must clone the project
   *  writes the checkout for it, as a copy of `repository` does. */
  deviceId?: string
  /** The other members of the run's codebase to copy before the run starts.
   *  Kept only in memory, as it can hold a credential. */
  codebaseCopy?: CodebaseCopyRun
}

interface SessionRuntimeOptions {
  buildHandoff?: typeof buildHandoff
  prepareSessionTask?: typeof prepareSessionTask
  queueDirectory?: string
  /** The temporary directories of the system, which no automatic trigger attaches to a session. Default: those of this host. */
  temporaryPlaces?: readonly string[]
}

/**
 * SessionRuntime: the single backend authority for session lifecycle.
 *
 * One id, everywhere. Every map of the session owners is keyed by Solus's `sessionId`, and events
 * are published to the clients watching that session — a watch is just
 * `Map<sessionId, Set<clientId>>`, with no other fields, because with one id
 * space there is nothing else for it to carry. The main process has never heard
 * of a tab: how a client arranges a session on screen is its own business.
 *
 * The provider's own thread id (`agentSessionId`) is a field on BackendSession,
 * not an address. It is legal at exactly two seams — `ProviderEvents.wire`, where
 * backend events arrive tagged with it and are translated once through
 * `agentSessionToSession`, and the disk-backed readers (the session index, the
 * picker, the MCP session tools), whose rows only ever carry a provider id.
 * Anywhere else it is a bug.
 */
export class SessionRuntime extends EventEmitter {
  /** The live session records, keyed by Solus's `sessionId`. */
  activeSessions = new Map<string, BackendSession>()
  /** The one translation point. Backends emit events tagged with the provider's
   *  thread id and cannot know a Solus id, so every backend handler resolves
   *  through this map once, at its top.
   *
   *  It is an identity index, not run state, so it outlives the run: clearing it
   *  when a session exits would mint a *new* Solus id every time a conversation
   *  is resumed by provider id — from the picker, an automation, or an agent's
   *  session report — which is exactly the instability this design exists to
   *  remove. Cleared only at shutdown. A second one of these is a design
   *  regression, not a convenience. */
  agentSessionToSession = new Map<string, string>()
  activeRunRequests = new Map<string, SessionRunRequest>()
  /**
   * Whom each session's latest turn acted for (plans/019-acting-identity.md). An
   * agent's follow-up — a child it starts, a prompt it sends, a report it
   * receives — acts for the same person, on their seat.
   */
  private readonly sessionActors = new Map<string, Actor>()

  /** Remember whom a session's turn acts for. A turn for no person is the host's own work. */
  rememberSessionActor(sessionId: string, actor: Actor | undefined): void {
    if (actor) this.sessionActors.set(sessionId, actor)
    else this.sessionActors.delete(sessionId)
  }

  /** Whom a session acts for: its running turn's person, else its latest turn's. */
  actorOfSession(sessionId: string): Actor | undefined {
    return this.activeRunRequests.get(sessionId)?.actor ?? this.sessionActors.get(sessionId)
  }

  /**
   * Whether a prompt from `actor` may go into the provider process of the
   * session's latest turn: only when it runs on the same login. Another person's
   * prompt starts a turn on their own seat (docs/plans/provider-terms-compliance.md
   * decision 3). A turn for no person runs on the host login.
   */
  sharesRunSeat(sessionId: string, actor: Actor | undefined): boolean {
    const running = this.actorOfSession(sessionId)
    return seatKey(running ? seatFor(running) : HOST_LOGIN_SEAT) === seatKey(actor ? seatFor(actor) : HOST_LOGIN_SEAT)
  }
  /**
   * Every event the in-flight turn has broadcast, in order, per session, from
   * its prompt on. Replayed by the watch so a client that opens a running
   * session mid-turn is level with the clients that were already watching — the
   * same prompt and tool calls, not just the text. This is the one source of the
   * running turn: a provider's own history may hold some of its rows already
   * (Claude, Codex) or none (ACP), so a history read leaves the turn out
   * (`runningTurnStartedAt`, docs/plans/running-turn-open.md). Cleared when the
   * turn settles.
   */
  turnLog = new Map<string, NormalizedEvent[]>()
  private readonly turnEpochs = new WeakMap<NormalizedEvent[], string>()
  private readonly eventCursors = new WeakMap<NormalizedEvent, string>()
  /** When each prompt in a turn log was recorded. */
  private readonly promptTimes = new WeakMap<NormalizedEvent, number>()
  private nextEvent = 0

  /** A run holds the session: its provider turn, its request, or its setup. */
  hasRun(sessionId: string): boolean {
    return this.activeSessions.has(sessionId) || this.activeRunRequests.has(sessionId) || this.launcher.pendingSetupControllers.has(sessionId)
  }

  /** When the prompt of the session's running turn was recorded; undefined while
   *  no run holds the session or its prompt is not in the turn log yet. A history
   *  read leaves out the rows from then on: the turn log replays them. */
  runningTurnStartedAt(sessionId: string): number | undefined {
    if (!this.hasRun(sessionId)) return undefined
    const prompt = this.turnLog.get(sessionId)?.findLast(isTurnPrompt)
    return prompt && this.promptTimes.get(prompt)
  }

  /** When the newest prompt among replayed events was recorded. */
  promptTimeIn(events: readonly NormalizedEvent[]): number | undefined {
    const prompt = events.findLast(isTurnPrompt)
    return prompt && this.promptTimes.get(prompt)
  }

  eventCursor(event: NormalizedEvent): string | undefined {
    return this.eventCursors.get(event)
  }

  /** A restart, a settled turn, a trimmed prefix, or a prompt with a private
   * echo requires a fresh snapshot. Only an exact retained prefix can resume. */
  turnLogPosition(sessionId: string, afterEvent: string): number {
    const log = this.turnLog.get(sessionId)
    const epoch = log && this.turnEpochs.get(log)
    if (!log || !epoch || typeof afterEvent !== 'string' || !afterEvent.startsWith(epoch + '.')) return -1
    return log.findIndex(event => this.eventCursors.get(event) === afterEvent)
  }
  missingRunCounts = new Map<string, number>()

  /** The session owners. Each one keeps its own state and reads the maps above. */
  readonly scheduler: RunScheduler
  readonly rateLimitPark = new RateLimitPark(this)
  readonly restarts: RestartRecovery
  readonly statuses = new SessionStatuses(this)
  readonly providerEvents = new ProviderEvents(this)
  readonly backgroundTasks = new BackgroundTasks((sessionId, event) => this.publish(sessionId, event))
  readonly inputRequests = new InputRequests(this)
  readonly launcher = new RunLauncher(this)
  /** The turn of each session and of each run (plans/037-turn-owned-session-status.md).
   *  Each turn's first event tells every watcher it began (docs/plans/turn-request.md decision 8). */
  readonly turns = new Turns((sessionId, turn) => this.publish(sessionId, { type: 'turn_started', turnId: turn.id, startedAt: Date.now() }))
  readonly watchers = new SessionWatchers(this)
  readonly history = new SessionHistory(this)
  readonly handoffs: ProviderHandoffs
  readonly sessionCheckouts: SessionCheckouts
  /** The folders of each session besides its working directory (docs/plans/codebases.md §6). */
  readonly sessionFolders: SessionFolders
  /** The task folder of each worktree session of several repositories (docs/plans/codebases.md §7). */
  readonly taskFolders: SessionTaskFolders
  readonly dispatch = new PromptDispatch(this)
  /** What the session's open MCP Apps report to the agent; each turn carries it. */
  readonly appModelContexts = new AppModelContexts()

  readonly sessionPermissionModes: SessionPermissionStore
  isShuttingDown = false
  backends: Map<AgentId, AgentBackend>
  private agentRunner: AgentRunner
  private activeAgentRuns = new Set<AgentRun>()
  activeUnattendedAgentRuns = new Set<AgentRun>()
  readonly claudeGoals = new ClaudeGoalStore()
  readonly sessionEmitter = new SessionEmitter()
  readonly responseText = new ResponseTextBuffer()
  /** What each session's agent does now inside its turn; the host broadcasts it as `session.activityChanged`. */
  readonly activity = new SessionActivity((event) => this.emit('session-activity', event))
  /** Cached provider quota windows. Fed by the provider streams
   *  below and by the polled read in the usage handlers. */
  readonly usageLimits = new UsageLimitsStore()
  /** Owns every exchange between sessions; wired once the host boots. */
  orchestration: OrchestrationHooks | null = null
  /** Whether a live MCP task holds the session in 'background' (docs/plans/mcp-first-class.md §12.5); the MCP task owner answers. */
  mcpTaskHolds: ((sessionId: string) => boolean) | null = null
  /** Writes each ended turn to the session repository (docs/plans/portable-sessions.md); wired once the host boots. */
  sessionArchive: Pick<SessionArchiveWriter, 'turnEnded'> | null = null
  sessionSync: SessionSync | null = null
  /** The continuation of each session on another host (docs/plans/continue-on-another-host.md); wired once the host boots. */
  continuations: SessionContinuations | null = null
  /** Server-side per-session needs-attention state; outlives connected clients
   *  and persists across restarts. Fed by `setStatus` transitions; read by the
   *  `listAttention` RPC and broadcast on the `attention-changed` topic. */
  readonly attention = new AttentionService()
  readonly checkouts = new CheckoutService(() => activityLeases.hasForegroundLease())
  /** The durable run ledger, when this runtime keeps receipts. */
  readonly runLedger?: RunLedger
  readonly sessionTaskPreparer: typeof prepareSessionTask
  /** Provider seats, once the host has opened its database. */
  private seats: SeatStore | null = null

  constructor(backends: Map<AgentId, AgentBackend>, opts: SessionRuntimeOptions = {}) {
    super()
    this.runLedger = opts.queueDirectory ? new RunLedger() : undefined
    this.sessionPermissionModes = new SessionPermissionStore(opts.queueDirectory ? join(opts.queueDirectory, 'policies', 'permissions.json') : undefined)
    this.handoffs = new ProviderHandoffs(this, opts.buildHandoff ?? buildHandoff,
      opts.queueDirectory ? join(opts.queueDirectory, 'handoff-carry') : undefined)
    this.scheduler = new RunScheduler(this, this.runLedger)
    this.restarts = new RestartRecovery(this, this.runLedger)
    for (const saved of this.restarts.restartRuns?.list() ?? []) {
      if (saved.clientPromptId) this.dispatch.acceptedClientPromptIds.add(`${saved.sessionId}:${saved.clientPromptId}`)
    }
    this.backends = backends
    this.agentRunner = new AgentRunner(backends)
    this.sessionTaskPreparer = opts.prepareSessionTask ?? prepareSessionTask
    for (const backend of this.backends.values()) {
      this.providerEvents.wire(backend)
    }
    this.sessionCheckouts = new SessionCheckouts(this)
    this.sessionFolders = new SessionFolders(this, opts.temporaryPlaces)
    this.taskFolders = new SessionTaskFolders(this)
    for (const backend of this.backends.values()) backend.useSessionFolders?.(this.sessionFolders)
  }

  /**
   * Whether this host has any record of a session: something live on its
   * behalf, a lineage, or an index row. The share manager treats an unknown id
   * as a session being started, which its starter may do.
   */
  isKnownSession(sessionId: string): boolean {
    return this.hasSession(sessionId) || getIndexedSession(sessionId) !== null
  }

  /** Whether anything is happening on a session's behalf here — a client
   *  watching it, a worktree being prepared, a run — or its lineage is recorded. */
  hasSession(sessionId: string): boolean {
    return this.activeSessions.has(sessionId) || this.watchers.watches.has(sessionId)
      || this.launcher.pendingSetupControllers.has(sessionId) || !!this.turns.stoppable(sessionId)
      || this.launcher.failedSetupPrompts.has(sessionId)
      || resolveSessionLineageById(sessionId) !== null
  }

  /** The session a provider thread belongs to: its live binding, else its
   *  lineage. Undefined for a thread no session holds. Only the provider
   *  boundary — its events and a resume — names a thread
   *  (docs/plans/session-identity.md). */
  sessionOfThread(threadId: string): string | undefined {
    const live = this.agentSessionToSession.get(threadId)
    if (live) return live
    const lineaged = sessionIdOfThread(threadId)
    return lineaged !== threadId || resolveSessionLineageById(threadId) ? lineaged : undefined
  }

  /** The provider thread behind a session, for the calls that cross into a
   *  backend. Undefined before session_init. */
  agentSessionIdFor(sessionId: string): string | undefined {
    return this.activeSessions.get(sessionId)?.agentSessionId ?? undefined
  }

  /** The organization the session's spans carry (organization-scope §6.1); undefined for Local work.
   *  The row says it from the turn's admission on, before the provider starts. */
  async turnOrganization(sessionId: string): Promise<string | undefined> {
    const organizationId = await organizationOfSession(sessionId)
    return organizationId !== LOCAL_ORGANIZATION_ID ? organizationId : undefined
  }

  /**
   * Settles the organization a run's work belongs to from the organization its
   * record names — a child or fork inherits its origin's — and records it with
   * the run's captured preferences for the tools the turn calls.
   */
  async settleRunOrganization(request: SessionRunRequest): Promise<void> {
    // A fork belongs to the session it branches from until its own record says otherwise.
    const forkSource = request.input.forked && request.input.agentSessionId ? await organizationOfSession(sessionIdOfThread(request.input.agentSessionId)) : undefined
    const ownOrganization = await this.turnOrganization(request.sessionId) ?? LOCAL_ORGANIZATION_ID
    const recordOrganization = [ownOrganization, forkSource]
      .find((candidate) => candidate !== undefined && candidate !== LOCAL_ORGANIZATION_ID) ?? LOCAL_ORGANIZATION_ID
    // The session a child came from: named by the request that starts it, and by its record's parent link after that.
    const originSessionId = recordOrganization !== LOCAL_ORGANIZATION_ID ? null
      : request.delegation?.parentSessionId ?? await parentSessionIdOf(request.sessionId)
    const organizationId = await inheritedOrganizationOf(request.sessionId, recordOrganization, originSessionId)
    // A child or fork records the organization it inherits, so a restart finds it in its record.
    if (organizationId !== LOCAL_ORGANIZATION_ID && ownOrganization === LOCAL_ORGANIZATION_ID) {
      await inheritSessionOrganization(request.sessionId, organizationId)
    }
    recordSessionSettings(request.sessionId, { organizationId, preferences: request.input.executionPreferences })
  }

  /** What the transcript mirror needs to read a session's history: the provider,
   *  its thread id, and the project folder. Null before session_init. */
  sessionTranscriptSource(sessionId: string): { provider: AgentId; agentSessionId: string; projectPath: string | undefined } | null {
    const session = this.activeSessions.get(sessionId)
    if (!session?.agentSessionId) return null
    return { provider: session.backendId, agentSessionId: session.agentSessionId, projectPath: session.runInput?.projectPath }
  }

  runAgent(request: AgentRunRequest, sessionState?: AgentRunSessionState): AgentRun {
    // Helpers called by an accepted turn must be able to finish its workflow.
    if (!sessionState && this.updateWorkCount === 0) this.assertNewWorkAllowed()
    const run = this.agentRunner.run(prepareProviderRun(request, sessionState), sessionState)
    this.activeAgentRuns.add(run)
    if (request.unattended) {
      this.activeUnattendedAgentRuns.add(run)
      this.statuses.notifyActiveWork()
    }
    void run.done.finally(() => {
      this.activeAgentRuns.delete(run)
      if (this.activeUnattendedAgentRuns.delete(run)) this.statuses.notifyActiveWork()
    }).catch(() => {})
    return run
  }

  /** Clear the stored provider thread so the next dispatch won't inject a stale --resume. */
  async resetSession(ctx: IpcContext): Promise<void> {
    const sessionId = this.sessionIdForCtx(ctx)
    if (!sessionId) return
    const session = this.activeSessions.get(sessionId)
    if (session?.agentSessionId && (this.backgroundTasks.ofThread(sessionId, session.agentSessionId).length
      || this.backendFor(session.backendId).hasBackgroundTasks?.(session.agentSessionId))) {
      throw new Error('Stop the current provider’s background work before resetting its session.')
    }
    log.info('session_reset', { sessionId, agentSessionId: session?.agentSessionId ?? null })
    this.rateLimitPark.rateLimits.clear(sessionId)
    const pendingHandoff = this.handoffs.pendingHandoffFor(sessionId)
    if (pendingHandoff) cancelProvisionalSessionHandoff(sessionId)
    this.handoffs.pendingHandoffs.delete(sessionId)

    if (session) {
      session.agentSessionId = null
      delete session.handoffFrom
      session.runInput = { ...runInputFromContext(ctx, actingPreferences(ctx.session.organizationId)), agentSessionId: null }
      session.gitContext = ctx.session.gitContext ?? undefined
    }
    this.statuses.clearTurn(sessionId)
    this.sessionCheckouts.setSessionGitEnvironment(sessionId, ctx.session.workingDirectory, ctx.session.gitContext)
  }

  /**
   * Accept a plan in its own session (plans/012 §5): stop the planning run, hand
   * the session to another agent or start a fresh agent session as asked, and
   * record `plan_decided`. The planning run ends because the work moves on, not
   * because someone stopped it, so the stop records no `stopped` of its own.
   * The client sends the implementation prompt next.
   */
  async acceptPlan(ctx: IpcContext, request: AcceptPlanRequest, actor: Actor): Promise<AcceptPlanResult> {
    const sessionId = this.sessionIdForCtx(ctx) ?? ctx.session.sessionId
    if (this.statuses.isSessionBusy(sessionId)) this.stopSession(sessionId, HOST_ACTOR)
    const result: AcceptPlanResult = {}
    const decided: Extract<ActivityKind, { kind: 'plan_decided' }> = { kind: 'plan_decided', planId: request.planId, decision: 'accepted' }
    if (request.provider) {
      result.handoff = await this.handoffs.switchSessionProvider(sessionId, request.provider, ctx.session.agentSessionId, actor)
    } else if (request.startNewSession) {
      await this.resetSession(ctx)
      decided.newSessionId = sessionId
    }
    await this.recordActivity({ kind: 'session', id: sessionId }, actor, decided)
    return result
  }

  useSessionArchive(sessionArchive: Pick<SessionArchiveWriter, 'turnEnded'>): void {
    this.sessionArchive = sessionArchive
  }

  useSessionSync(sessionSync: SessionSync): void {
    this.sessionSync = sessionSync
  }

  /** A `pending` continuation starts when its session is idle: each status change asks, and each queue change (a queued run settles after its status). */
  useSessionContinuations(continuations: SessionContinuations): void {
    this.continuations = continuations
    this.on('session-status', ({ sessionId }: { sessionId: string }) => continuations.sessionStatusChanged(sessionId))
    this.on('event', (sessionId: string, event: NormalizedEvent) => { if (event.type === 'session_queue') continuations.sessionStatusChanged(sessionId) })
  }

  useMcpTaskHolds(holds: (sessionId: string) => boolean): void {
    this.mcpTaskHolds = holds
  }

  /** Hands every exchange between sessions to the orchestrator. */
  useOrchestration(orchestration: OrchestrationHooks): void {
    this.orchestration = orchestration
  }

  /** What a run tells the orchestrator: which exchanges it answers. Null when
   *  it answers none, so an ordinary turn never reaches the orchestrator. */
  runExchanges(run: SessionRunRequest): RunExchanges | null {
    if (!run.exchangeIds?.length || !run.runId) return null
    return { runId: run.runId, sessionId: run.sessionId, exchangeIds: run.exchangeIds }
  }

  /** Something happened in a session's live turn that its senders hear about. */
  reportToActiveRun(sessionId: string, report: (run: RunExchanges) => void): void {
    const active = this.activeRunRequests.get(sessionId)
    const run = active ? this.runExchanges(active) : null
    if (run) report(run)
  }

  /** A run that will never reach a turn: its exchanges end with `reason` as their reply. */
  cancelRunExchanges(run: SessionRunRequest | undefined, outcome: 'interrupted' | 'failed' = 'interrupted', reason?: string): void {
    const exchanges = run ? this.runExchanges(run) : null
    if (run?.reportExchangeIds?.length) this.orchestration?.reportsDisposed(run.reportExchangeIds)
    if (!exchanges) return
    const cancelled = { ...exchanges, exchangeIds: run!.exchangeIds!.splice(0) }
    this.orchestration?.received.runCancelled(cancelled, outcome, reason)
  }

  /** The run's turn ended. Reported once: the ids leave the run as they go. */
  settleRunExchanges(
    run: SessionRunRequest,
    outcome: 'completed' | 'interrupted' | 'failed',
    handle: RunHandle,
    runMeta: { durationMs?: number; toolCallCount?: number; error?: string },
  ): void {
    if (!this.orchestration) return
    const agentSessionId = handle.agentSessionId
    const isPreviousThread = !!agentSessionId && this.handoffs.previousThreads.has(agentSessionId)
    const hasBackgroundWork = !isPreviousThread && !!agentSessionId && !!this.backends.get(run.input.provider)?.hasBackgroundTasks?.(agentSessionId)
    // Session-wide waits belong to the current provider. A previous run can
    // finish its own exchanges after a handoff.
    if (!isPreviousThread) {
      this.orchestration.senderTurnEnded(run.sessionId)
      if (!hasBackgroundWork) this.orchestration.received.backgroundEnded(run.sessionId)
    }
    const exchanges = this.runExchanges(run)
    if (!exchanges) return
    const session = this.activeSessions.get(run.sessionId)
    this.orchestration.received.runSettled({
      ...exchanges,
      exchangeIds: run.exchangeIds!.splice(0),
      outcome,
      resultText: handle.resultText,
      error: runMeta.error,
      durationMs: runMeta.durationMs,
      toolCallCount: runMeta.toolCallCount,
      provider: run.input.provider,
      model: run.input.model,
      executedModel: handle.executedModel,
      projectScope: projectScopeOf(run.input),
      gitContext: session?.gitContext ?? run.input.gitContext,
      hasBackgroundWork,
    })
  }

  activeExchangeIdsFor(sessionId: string): string[] {
    return this.activeRunRequests.get(sessionId)?.exchangeIds ?? []
  }

  /** Holds a host update until orchestration work outside any run settles. */
  trackUpdateWork<T>(work: Promise<T>): Promise<T> {
    this.updateWorkCount++
    return work.finally(() => { this.updateWorkCount-- })
  }

  /**
   * Provider seats (Step 2 plan §3.3). Every turn with an actor resolves its seat
   * before anything is spawned; the host's own work runs on the host's login.
   */
  useSeats(seats: SeatStore): void {
    this.seats = seats
  }

  /**
   * Whether a seat must connect `provider` before its turn runs here. False on a
   * host with no seats: every turn runs on the host's login.
   */
  needsConnection(seat: Seat, provider: AgentId): Promise<boolean> {
    return this.seats ? this.seats.needsConnection(seat, provider) : Promise.resolve(false)
  }

  /**
   * The seat a turn runs under, or null for the host's login. Throws
   * `SeatRequiredError` when the author has none. A seat is the login the member
   * made on this machine; no login comes from another machine or a vault
   * (docs/plans/provider-terms-compliance.md decision 5).
   */
  async seatForTurn(actor: Actor | undefined, provider: AgentId): Promise<TurnSeat | null> {
    // A turn with no actor is the host's own work. Automations run as their
    // creator, and an agent's follow-up as the person its session works for
    // (plans/019-acting-identity.md), so they arrive with one.
    if (!actor) return null
    // A guest has no provider login, and a turn on the sharer's would make that
    // account available to another person. A guest's messages reach a session only
    // as suggestions, which run on the seat of whoever sends them
    // (docs/plans/provider-terms-compliance.md decision 2), so this is a guard.
    if (actor.principal.kind === 'guest') throw new Error('A guest\'s message runs only when a person who can prompt sends it.')
    if (!this.seats) return null
    return this.seats.resolveForTurn(seatFor(actor), provider)
  }

  /**
   * The seat whose agent folders an actor's `/` commands come from, without
   * touching its last use. Undefined: the host's own folders.
   */
  commandSeatFor(actor: Actor, provider: AgentId): TurnSeat | undefined {
    if (!this.seats || !isSeatProvider(provider)) return undefined
    return this.seats.connectedSeat(seatFor(actor), provider) ?? undefined
  }

  /**
   * The provider refused a turn's login (seat plan §3.7): the author's seat
   * expires, so the next prompt asks them to reconnect. The host login keeps
   * no state here; the CLI answers for it.
   */
  expireSeatForTurn(actor: Actor | undefined, provider: AgentId, error: string): void {
    if (!this.seats || !actor || !isSeatProvider(provider)) return
    this.seats.markExpired(seatFor(actor), provider, error).catch((err) => {
      log.warn('seat_expire_failed', { provider, error: err instanceof Error ? err.message : String(err) })
    })
  }

  /** The only execution entry point. Every caller supplies an explicit target
   * and receives the same lifecycle whether the input starts, steers, or queues. */
  private updatePending = false
  private updateWorkCount = 0

  setUpdatePending(pending: boolean): void { this.updatePending = pending }

  hasWorkForUpdate(): boolean { return this.updateWorkCount > 0 || this.activeAgentRuns.size > 0 || this.launcher.pendingSetupControllers.size > 0 || this.scheduler.requestQueue.size > 0 }

  assertNewWorkAllowed(): void {
    if (this.updatePending) throw new Error('This host is waiting to update Solus. Cancel the update to start new work.')
  }

  readonly workspaceMoves = new Set<string>()
  readonly admittingTurns = new Map<string, number>()

  async runTurn(request: SessionRunRequest, deviceId?: string): Promise<SessionRunLifecycle> {
    const { sessionId } = request
    if (this.workspaceMoves.has(sessionId)) throw new Error('Wait for the session to move before sending a prompt.')
    this.admittingTurns.set(sessionId, (this.admittingTurns.get(sessionId) ?? 0) + 1)
    try {
      return await this.admitRun(request, deviceId)
    } finally {
      const remaining = (this.admittingTurns.get(sessionId) ?? 1) - 1
      if (remaining) this.admittingTurns.set(sessionId, remaining)
      else this.admittingTurns.delete(sessionId)
    }
  }

  private async admitRun(request: SessionRunRequest, deviceId?: string): Promise<SessionRunLifecycle> {
    if (this.isShuttingDown) throw new Error('The host is shutting down')
    this.dispatch.assertSessionCurrent(request.sessionId, request.options)
    // Existing automation runs, watch wakes, and agent follow-ups drain with
    // their parent work. User submissions, new automation triggers, and new
    // watch probes are gated separately.
    if (request.options.promptSource !== 'automation' && !(request.options.promptSource === 'agent' && this.hasWorkForUpdate())) this.assertNewWorkAllowed()
    this.sessionPermissionModes.set(request.sessionId, request.input.permissionMode)
    await recordSessionExecutionPreferences(request.sessionId, request.input.executionPreferences)
    // New work wins over any continuation not yet delivered.
    const previousRestart = this.restarts.restartRuns?.get(request.sessionId)
    this.restarts.restartRuns?.remove(request.sessionId)
    let removedRecovery = false
    for (const entry of [...(this.scheduler.requestQueue.get(request.sessionId) ?? [])]) {
      if (entry.run.options.clientPromptId?.startsWith('restart:')) {
        this.scheduler.requestQueue.remove(request.sessionId, entry.queueId)
        removedRecovery = true
      }
    }
    if (removedRecovery) this.scheduler.publishQueue(request.sessionId)
    request.runId ??= crypto.randomUUID()
    // The turn's id (docs/plans/turn-request.md decision 5): every client gets the
    // user message and swaps its own copy by it. A queued, steered, or retried
    // copy of the request keeps the one minted here.
    if (!request.options.clientPromptId) request.options = { ...request.options, clientPromptId: crypto.randomUUID() }
    // Count before the first await: a concurrent update must see setup and
    // accepted queued work, not just an already-running provider process.
    this.updateWorkCount++
    try {
      const lifecycle = await this._acceptTurn(request, deviceId)
      void lifecycle.done.finally(() => { this.updateWorkCount-- }).catch(() => {})
      return lifecycle
    } catch (error) {
      this.updateWorkCount--
      if (previousRestart && !this.isShuttingDown && previousRestart.input.agentSessionId
        && this.backendFor(previousRestart.input.provider).isSessionRunning(previousRestart.input.agentSessionId)
        && !this.restarts.restartRuns?.get(request.sessionId)) {
        this.restarts.restartRuns?.save(previousRestart)
      }
      throw error
    }
  }

  private async _acceptTurn(request: SessionRunRequest, deviceId?: string): Promise<SessionRunLifecycle> {
    const turn = this.turns.stoppable(request.sessionId)
    if (turn?.phase.phase === 'starting') {
      return this.scheduler.enqueueRequest(request, { sessionId: request.sessionId, reason: 'busy', deviceId })
    }
    if (request.target.kind === 'session') {
      const sessionId = request.target.sessionId
      if (this.statuses.isStoppingProviderRun(sessionId)) {
        return this.scheduler.enqueueRequest(request, { sessionId, reason: 'busy', deviceId })
      }
      const session = this.activeSessions.get(sessionId)
      if (session) {
        // A prompt on another provider hands the session off when it starts
        // (plans/021): it never steers into, or parks behind, the thread provider.
        const isOtherProvider = request.input.provider !== session.backendId
        const queued = this.scheduler.requestQueue.get(sessionId) ?? []
        if (isOtherProvider && session.status === 'rate_limited' && queued.every((entry) => entry.rateLimitSessionId === sessionId)) {
          // Only a send on another provider abandons the parked prompt; its
          // handoff, at launch, clears the limit.
          return this.launcher.startRunLifecycle(request)
        }
        const pendingRateLimit = this.rateLimitPark.currentRateLimitEvent(sessionId)
        if (
          !isOtherProvider &&
          pendingRateLimit?.type === 'rate_limit' &&
          // A limit kept past its window is only holding the card's question
          // open. Nothing would drain a prompt queued behind it, so a prompt
          // typed after the window reopened runs.
          isWindowClosed(pendingRateLimit) &&
          (request.input.rateLimitBehavior === 'ask' || request.input.rateLimitBehavior === 'queue')
        ) {
          return this.scheduler.enqueueRequest(request, {
            sessionId,
            reason: 'rate_limit',
            deviceId,
            rateLimitSessionId: sessionId,
            releaseAt: pendingRateLimit.resetsAt ?? undefined,
            rateLimitType: pendingRateLimit.rateLimitType,
          })
        }

        const hasQueuedForSession = queued.length > 0
        if (isSessionBusyStatus(session.status)) {
          if (request.options.delivery !== 'queue' && !isOtherProvider) {
            const steered = session.agentSessionId && isSteerableStatus(session.status)
              ? await this.launcher.steerActiveTurn(request, session.agentSessionId, session)
              : null
            if (steered) return steered
            // `turn/steer` is preconditioned on an active turn. If that turn
            // completed while the request was in flight, its exit handler may
            // already have checked an empty queue. Start directly instead of
            // enqueuing work that would have no later event to drain it.
            const currentSession = this.activeSessions.get(sessionId)
            const hasQueuedAfterSteer = (this.scheduler.requestQueue.get(sessionId)?.length ?? 0) > 0
            if ((!currentSession || !isSessionBusyStatus(currentSession.status)) && !hasQueuedAfterSteer && !this.statuses.isStoppingProviderRun(sessionId)) {
              return this.launcher.startRunLifecycle(request)
            }
          }
          return this.scheduler.enqueueRequest(request, {
            sessionId,
            reason: 'busy',
            deviceId,
          })
        }
        if (hasQueuedForSession) {
          return this.scheduler.enqueueRequest(request, {
            sessionId,
            reason: 'busy',
            deviceId,
          })
        }
        // The turn is over, so a queued delivery has nothing to wait behind:
        // any prompt goes into the query that the background work keeps open,
        // held or not.
        if (hasOpenBackgroundQuery(session, this.backgroundTasks) && session.agentSessionId && !isOtherProvider) {
          // Another person's prompt waits for that query to close, then runs on their own seat.
          if (!this.sharesRunSeat(sessionId, request.actor)) return this.scheduler.enqueueRequest(request, { sessionId, reason: 'busy', deviceId })
          const steered = await this.launcher.steerActiveTurn(request, session.agentSessionId, session)
          if (steered) return steered
        }
      }
    }

    if ((this.scheduler.requestQueue.get(request.sessionId)?.length ?? 0) > 0) {
      return this.scheduler.enqueueRequest(request, { sessionId: request.sessionId, reason: 'busy', deviceId })
    }
    return this.launcher.startRunLifecycle(request)
  }

  /**
   * Stop the background tasks a session's agent left running, and nothing else:
   * the agent's turn is already settled, so this is not an interrupt. Tasks
   * settle through provider events, or are cleared if Stop cannot find them.
   * A session that waits only on the sessions it sent work to stops the
   * children that work for it and stops waiting; it settles as `completed`.
   * With nothing running it tells the clients so, and answers true: false
   * means that work still runs.
   */
  async stopBackgroundTasks(sessionId: string): Promise<boolean> {
    if (!this.handoffs.hasBackgroundWork(sessionId) && this.statuses.waitsOutsideRun(sessionId)) {
      // Read first: stopping the wait settles the messages that name the children.
      // A live MCP task keeps holding the session until it ends (docs/plans/mcp-first-class.md §12.5).
      const children = this.orchestration?.childrenAtWork(sessionId) ?? []
      const stoppedWaiting = !!this.orchestration?.cancelSentBy(sessionId)
      if (children.length) this.orchestration?.stopChildren(sessionId, children)
      return stoppedWaiting
    }
    if (!this.handoffs.hasBackgroundWork(sessionId)) {
      // Nothing runs, so a client that shows the row missed the end of the
      // work. Tell every client again: the Stop has what it asked for.
      log.info('background_tasks_stop_found_none', { sessionId })
      this.publish(sessionId, { type: 'background_work', running: false })
      return true
    }
    const tasksByThread = Map.groupBy(this.backgroundTasks.tasksOf(sessionId), (task) => task.threadId)
    const stopsListedTasks = [...tasksByThread].map(async ([threadId, tasks]) => {
      const backend = this.backendFor(tasks[0]!.backendId)
      const stopBackgroundTask = backend.stopBackgroundTask?.bind(backend)
      if (!stopBackgroundTask) return false
      log.info('background_tasks_stop_requested', { sessionId, taskIds: tasks.map((task) => task.taskId) })
      if (this.activeSessions.get(sessionId)?.agentSessionId === threadId) this.restarts.restartRuns?.remove(sessionId)
      const results = await Promise.all(tasks.map(async (task) => {
        try {
          const result = await stopBackgroundTask(threadId, task.taskId)
          if (result === 'missing') this.providerEvents.forgetBackgroundTask(sessionId, task, 'killed')
          return result !== false
        } catch (error) {
          log.warn('background_task_stop_failed', { sessionId, taskId: task.taskId, error: error instanceof Error ? error.message : String(error) })
          this.providerEvents.forgetBackgroundTask(sessionId, task, 'failed')
          return false
        }
      }))
      return results.some(Boolean)
    })
    // A previous thread with no listed task can still run work the list does not know: its query is cancelled.
    const cancelsPreviousThreads = [...this.handoffs.previousWork.get(sessionId) ?? []]
      .filter(([threadId]) => !tasksByThread.has(threadId))
      .map(([threadId, session]) => {
        const backend = this.backendFor(session.backendId)
        return !!backend.hasBackgroundTasks?.(threadId) && backend.cancelSession(threadId)
      })
    const stopped = await Promise.all(stopsListedTasks)
    return [...stopped, ...cancelsPreviousThreads].some(Boolean)
  }

  async stopSessionSubagent(sessionId: string, toolId: string): Promise<boolean> {
    for (const session of this.handoffs.backgroundSessions(sessionId)) {
      if (session.agentSessionId && await this.backendFor(session.backendId).stopNativeSubagent?.(session.agentSessionId, toolId)) return true
    }
    const task = this.backgroundTasks.taskForTool(sessionId, toolId)
    return !!task && await this.backendFor(task.backendId).stopBackgroundTask?.(task.threadId, task.taskId) === true
  }

  stopTarget(sessionId: string): string | null {
    return this.sessionSync?.stopTarget(sessionId) ?? this.turns.stoppable(sessionId)?.id ?? null
  }

  /**
   * Interrupt a session. Covers every phase — a queue waiting its turn, a worktree still being
   * prepared, a live provider turn, and a run that has not reached session_init.
   * A person's stop, or an agent's (`agent` names the session that asked), is
   * recorded as a `stopped` activity, inside the turn it ended.
   * A person's stop also stops the sessions this one started that still work
   * for it, and theirs. An agent's stop and a host stop (a plan accepted)
   * stop only this session.
   */
  stopSession(sessionId: string, actor: Actor, agent?: AgentVia, expectedTurnId?: string): boolean {
    if (expectedTurnId !== undefined && this.stopTarget(sessionId) !== expectedTurnId) return false
    if (this.sessionSync?.stopWarmup(sessionId)) return true
    // Read first: stopping the parent settles the messages that name its children.
    const children = actor.user && !agent ? this.orchestration?.childrenAtWork(sessionId) ?? [] : []
    const stopped = this.interruptSession(sessionId, actor, agent)
    if (children.length) this.orchestration?.stopChildren(sessionId, children)
    return stopped || this.handoffs.stopPreviousWork(sessionId)
  }

  private interruptSession(sessionId: string, actor: Actor, agent?: AgentVia): boolean {
    if (!this.hasSession(sessionId)) return false
    this.restarts.restartRuns?.remove(sessionId)
    for (const entry of [...(this.scheduler.requestQueue.get(sessionId) ?? [])]) {
      if (entry.run.options.clientPromptId?.startsWith('restart:')) this.scheduler.requestQueue.remove(sessionId, entry.queueId)
    }
    this.scheduler.publishQueue(sessionId)
    const stopped = (): void => {
      // Recorded before the status settles the turn, so it carries that turn's id.
      if (actor.user || agent) void this.recordActivity({ kind: 'session', id: sessionId }, actor, { kind: 'stopped' }, undefined, agent)
      this.statuses.endTurn(sessionId, 'interrupted')
    }

    // Stop ends the running turn only (plan 004 D12). Queued prompts, other
    // people's included, stay, and the next one starts when this turn exits.
    const queuedRunIds = new Set((this.scheduler.requestQueue.get(sessionId) ?? []).flatMap((req) => req.run.runId ? [req.run.runId] : []))
    this.orchestration?.received.targetStopped(sessionId, queuedRunIds)
    this.launcher.failedSetupPrompts.delete(sessionId)
    const moveController = this.sessionCheckouts.worktreeMoves.get(sessionId)
    moveController?.abort(new Error('Interrupted'))
    this.sessionCheckouts.worktreeMoves.delete(sessionId)

    // The turn's open phase says what its work is: the launch, a setup, the
    // provider run, or the background work the run left.
    const turn = this.turns.stoppable(sessionId)
    // A second Stop on the same turn force stops it; the turn was already recorded as stopped.
    const isRepeatedStop = !!turn?.signal.aborted
    if (turn?.stop()) {
      if (isRepeatedStop) return true
      this.sessionEmitter.recordTerminal(sessionId, 'interrupted')
      stopped()
      return true
    }

    // Nothing of its own is running: a session held open only by waiting on
    // the sessions it sent work to stops waiting.
    if (this.stopWaitingOnReports(sessionId, stopped)) return true

    // A session parked on a rate limit has no run, only a prompt held for the
    // reset. Stop releases nothing at the reset.
    if (this.activeSessions.get(sessionId)?.status === 'rate_limited') {
      if (actor.user || agent) void this.recordActivity({ kind: 'session', id: sessionId }, actor, { kind: 'stopped' }, undefined, agent)
      this.rateLimitPark.stopParked(sessionId)
      return true
    }

    return !!moveController
  }

  /** Settles the messages the session sent and waits on, as `stopped` says.
   *  A session that waited in 'background' for them has no run whose exit
   *  would release its record, so the record goes here. */
  private stopWaitingOnReports(sessionId: string, stopped: () => void): boolean {
    const waitsOutsideRun = this.statuses.waitsOutsideRun(sessionId)
    if (!this.orchestration?.cancelSentBy(sessionId)) return false
    stopped()
    if (waitsOutsideRun) this.activeSessions.delete(sessionId)
    return true
  }

  /** The session an IPC context is acting on. A client resuming a thread it
   *  has not bound yet names only the thread. */
  sessionIdForCtx(ctx: IpcContext): string | undefined {
    return ctx.session.sessionId || (ctx.session.agentSessionId ? this.sessionOfThread(ctx.session.agentSessionId) : undefined)
  }

  getMetadataFor(id: AgentId): AgentMetadata | undefined {
    return this.backends.get(id)?.metadata
  }

  getBackendIds(): AgentId[] {
    return Array.from(this.backends.keys())
  }

  /** A client connected, came to the front, or read its session list: each
   *  provider brings its index of sessions started outside Solus up to date. */
  requestSessionIndexRefresh(): void {
    for (const backend of this.backends.values()) backend.requestSessionIndexRefresh?.()
  }

  backendFor(id: AgentId): AgentBackend {
    const backend = this.backends.get(id)
    if (!backend) throw new Error(`Unknown agent provider: ${id}`)
    return backend
  }

  shutdown(): void {
    this.isShuttingDown = true
    for (const session of this.activeSessions.values()) {
      if (!session.agentSessionId || !this.restarts.restartRuns?.get(session.sessionId)) continue
      try {
        this.handoffs.handoffCarry.settle(session.agentSessionId, 'interrupted', this.turnLog.get(session.sessionId) ?? [], Date.now())
      } catch (error) {
        log.error('restart_carry_save_failed', { sessionId: session.sessionId, error: String(error) })
      }
    }
    this.checkouts.dispose()
    this.launcher.failedSetupPrompts.clear()
    log.info('control_plane_shutdown')
    if (this.statuses.runWatchdogTimer) {
      clearInterval(this.statuses.runWatchdogTimer)
      this.statuses.runWatchdogTimer = null
    }
    this.attention.dispose()
    for (const timer of this.rateLimitPark.rateLimitTimers.values()) clearTimeout(timer)
    this.rateLimitPark.rateLimitTimers.clear()
    this.rateLimitPark.rateLimits.clearAll()
    for (const run of this.activeAgentRuns) run.cancel()
    this.activeAgentRuns.clear()
    this.activeUnattendedAgentRuns.clear()

    for (const session of this.activeSessions.values()) {
      if (!session.agentSessionId) continue
      this.backendFor(session.backendId).cancelSession(session.agentSessionId)
    }
    for (const sessionId of this.handoffs.previousWork.keys()) this.handoffs.stopPreviousWork(sessionId)
    this.handoffs.previousWork.clear()
    this.handoffs.previousThreads.clear()
    this.activeSessions.clear()
    this.agentSessionToSession.clear()

    for (const backend of this.backends.values()) {
      for (const handle of backend.getPendingHandles()) {
        handle.abortController.abort()
      }
    }

    this.watchers.watches.clear()
    for (const backend of this.backends.values()) {
      try {
        backend.shutdown?.()
      } catch (err) {
        log.warn('backend_shutdown_failed', { backendId: backend.id, error: err instanceof Error ? err.message : String(err) })
      }
    }
  }

  /**
   * Record one thing a person did to a session (plans/012 §5): append it to the
   * activity record, then send it to everyone watching, so it reads the same
   * live, for a teammate, and after a reload. Called for sessions only: tasks
   * and works append their activity with the change and publish through their
   * own invalidation events. An activity made while a turn is open carries that
   * turn's id, so the history read places it inside the turn. `at` names the
   * moment when another record holds it too (a handoff's lineage member).
   */
  async recordActivity(subject: ActivitySubject & { kind: 'session' }, actor: Actor | null, kind: ActivityKind, at?: number, via?: AgentVia): Promise<Activity> {
    const sessionId = subject.id
    const activity = newActivity({ kind: 'session', id: sessionId }, actor ? attributionOf(actor, via) : { kind: 'system' }, kind, at)
    const turn = this.activeSessions.has(sessionId) ? this.turns.current(sessionId) : undefined
    if (turn && !turn.isSettled) activity.turnId = turn.id
    try {
      await appendActivity(await this.turnOrganization(sessionId) ?? LOCAL_ORGANIZATION_ID, activity)
    } catch (error) {
      // Live readers still get it; only a reload would miss it.
      log.warn('activity_append_failed', { sessionId, kind: kind.kind, error: String(error) })
    }
    this.publish(sessionId, { type: 'activity', activity })
    return activity
  }

  /**
   * The whole routing surface. One publish per watching client — two panes on
   * one renderer are one client and get one payload. `only` narrows to the
   * client that asked (a reattach replay).
   */
  publish(sessionId: string, event: NormalizedEvent, to?: { only?: string }): void {
    if (!to) this.restarts.recordRestartToolEvent(sessionId, event)
    if (!to) {
      for (const chunk of this.responseText.beforeEvent(sessionId, event)) this.publish(sessionId, chunk)
    }
    // An emit to one client is a replay; logging it would duplicate it for the
    // next joiner. Everything else is the turn.
    // Progress is live only (docs/plans/mcp-first-class.md §5): a client that joins sees the call running, with no old number.
    if (!to?.only && event.type !== 'tool_progress') this._recordTurnEvent(sessionId, event)
    this.emit('event', sessionId, event, to)
  }

  /** Accumulate the in-flight turn so a client joining mid-turn can be brought
   *  level with the clients that were already here. Cleared when the turn settles,
   *  after which durable history on disk is the source. */
  private _recordTurnEvent(sessionId: string, event: NormalizedEvent): void {
    // The input so far of a streaming call comes again whole with the next one.
    if (event.type === 'tool_call_update' && event.inputPartial) return
    let turnEvents = this.turnLog.get(sessionId)
    if (!turnEvents) this.turnLog.set(sessionId, turnEvents = [])
    let epoch = this.turnEpochs.get(turnEvents)
    if (!epoch) this.turnEpochs.set(turnEvents, epoch = crypto.randomUUID())
    this.eventCursors.set(event, epoch + '.' + ++this.nextEvent)
    if (isTurnPrompt(event)) this.promptTimes.set(event, Date.now())
    turnEvents.push(event)
    if (turnEvents.length > TURN_LOG_MAX_EVENTS) {
      // Drop the oldest rather than the newest: a joiner seeing the turn's tail is
      // closer to level than one seeing its head. Never silently — a turn this long
      // means a mid-turn joiner gets an incomplete picture. The prompt stays: the
      // history leaves the turn out, so the log is the prompt's only copy.
      const prompt = turnEvents.findLast(isTurnPrompt)
      const dropped = turnEvents.splice(0, turnEvents.length - TURN_LOG_MAX_EVENTS)
      if (prompt && dropped.includes(prompt)) {
        turnEvents.unshift(prompt)
        // The kept prompt is no exact prefix any more: a resume after it would skip the gap.
        this.turnEpochs.delete(turnEvents)
      }
      log.warn('turn_log_truncated', { sessionId, dropped: dropped.length, kept: turnEvents.length })
    }
  }

  emitError(sessionId: string, error: ReturnType<AgentBackend['getEnrichedError']>): void {
    this.emit('error', sessionId, error)
  }

  /** Drain a session's complete buffered prose run before its boundary event. */
  flushPendingSession(sessionId: string, bufferedOnly = false): void {
    for (const event of this.responseText.flush(sessionId, bufferedOnly)) this.publish(sessionId, event)
  }
}
