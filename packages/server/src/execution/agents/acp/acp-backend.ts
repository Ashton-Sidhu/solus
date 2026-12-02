import { setTimeout as delay } from 'node:timers/promises'
import type { ChildProcess } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { readFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { z } from 'zod'
import type { ProviderHistoryPage, SessionLoadMessage } from '@solus/contracts/session-history'
import type { AgentId, AgentMetadata, AgentSlashCommand, IpcContext, NormalizedEvent, PermissionMode, PermissionOption, PlanDescriptor, PluginCommandsResult, PromptOptions } from '@solus/contracts/types'
import type { TurnSeat } from '../../seats/seat-manager'
import { providerModelsFor } from '@solus/contracts/types'
import { createLogger } from '../../../logger'
import { resolveHomePath } from '../../../platform/paths'
import { indexSessionMessages } from '../../../db/session-indexer'
import { BaseAgentBackend } from '../base-backend'
import { enabledAgentTools, type AgentTool } from '../tools/agent-tool'
import { bindRunTools, type RunToolAccess } from '../tools/agent-tool-endpoint'
import { listedToolNamesKey } from '../tools/deferred-tool-proxy'
import type { AgentBackend, PermissionResponder, ProviderPageRequest, RunHandle } from '../agent-backend'
import type { AgentRunRequest, AgentRunSessionState } from '../agent-runner'
import { codebaseBlock, integrationInstructionBlock } from '../runtime-instructions'
import type { SessionFolderGate } from '../session-folder-gate'
import { KeptHistory, TurnHistory } from '../kept-history'
import { importThreadFiles, type ThreadImportRequest, type ThreadImportResult } from '../thread-import'
import type { ThreadFile } from '../../../sync/sessions/session-archive-writer'
import { AcpConnection, AcpConnectionClosedError, AcpRequestError, methodNotFound } from './acp-connection'
import { allocatePrivateTemp, defaultSpawn, removeTemp, stderrSummary, stopChild, type SpawnAgent } from './acp-process'
export type { SpawnAgent } from './acp-process'
import { acpPermissionAnswer, acpPermissionOption, solusToolPermissionAnswer } from './acp-permissions'
import {
  ACP_PROTOCOL_VERSION,
  initializeResultSchema,
  elicitationRequestSchema,
  readTextFileSchema,
  requestPermissionSchema,
  sessionNotificationSchema,
  configOptionSchema,
  sessionSetupResultSchema,
  sessionUpdateSchema,
  type AcpConfigOption,
  type AcpSessionSetupResult,
  type AcpInitializeResult,
  type AcpPermissionRequest,
  type AcpStopReason,
  type AcpToolCall,
} from './acp-protocol'
import { AcpTurnNormalizer } from './acp-turn-normalizer'
import { AcpAgentReport, modelsOffered } from './acp-agent-report'
import { AcpAgentWork } from './acp-agent-work'
import { AcpBackgroundCommands, type DetachedCommandUpdate } from './acp-background-commands'
import { AcpPrompt } from './acp-prompt'
import type { AcpAgent, AcpAgentLaunch } from './acp-agent'
import { AcpThreadPlaces } from './acp-thread-places'
import { buildHandoff, composeHandoffSeed } from '../session-handoff'
import { mcpElicitResult, mcpElicitationResponse, normalizeMcpElicitationRequest } from '../codex/codex-permissions'
import { foldOtherFields, unfoldOtherAnswers } from './antigravity-question-form'

const log = createLogger('AcpBackend', 'acp-backend.ts')

/** The thread files that are the agent's own, under its place: another host resumes the agent session from them. */
const NATIVE_PREFIX = 'agent/'

type JsonValue = z.core.util.JSONType

/** A connection with no turn closes after this long (docs/plans/antigravity-provider.md decision 3). */
export const ACP_IDLE_CLOSE_MS = 10 * 60_000
/** A model refresh that has not had its answer by then is stopped. */
const REFRESH_TIMEOUT_MS = 60_000

export interface AcpBackendOptions {
  agent: AcpAgent
  /** Where each ACP session keeps its history (§5.4). */
  historyDirectory: string
  spawnAgent?: SpawnAgent
  idleCloseMs?: number
  /** Adds a session's new messages to the host's session search; the host's index by default. */
  indexMessages?: (threadId: string, messages: SessionLoadMessage[]) => void
}

interface ActiveTurn {
  handle: RunHandle
  permissionMode: PermissionMode
  unattended: boolean
  readableRoots: string[]
  toolsByName: ReadonlyMap<string, AgentTool>
  normalizer: AcpTurnNormalizer
  history: TurnHistory
  prompt: AcpPrompt
  releasedCommands: Set<string>
}

interface LiveSession {
  key: string
  workspaceKey?: string
  /** The Solus thread: the id of the agent session that started it. */
  threadId: string | null
  /** The agent session in this connection's place, which every ACP message names. */
  agentSessionId: string | null
  child: ChildProcess
  connection: AcpConnection
  configOptions: AcpConfigOption[]
  steersWithPrompt: boolean
  turn: ActiveTurn | null
  idleTimer: ReturnType<typeof setTimeout> | null
  /** Enabled tool names published in `tools/list` when this connection opened. */
  toolsKey: string
  acceptsTools: boolean
  /** MCP server slugs whose instructions this connection has already received. */
  announcedIntegrations: Set<string>
  /** Set once the session is open: an update before that is a replay of its history. */
  isOpen: boolean
  /** What the agent did with no turn, until the turn that wakes the session takes it. */
  agentWork: AcpAgentWork
  /** The agent left work running that replies later (a daemon schedule): the connection does not close when idle. */
  keepsWorking: boolean
  commands: AcpBackgroundCommands
}

/** A request waiting on a person: a choice among the agent's options, or a form's answers by field. Null finishes it as cancelled. */
type PendingAnswer =
  | { kind: 'permission' | 'question'; threadId: string; toolName: string; options: AcpPermissionRequest['options']; finish(optionId: string | null): void }
  | { kind: 'form'; threadId: string; toolName: string; finish(answers: Record<string, string> | null): void }

const STOP_MESSAGES = {
  max_tokens: 'The agent reached its output limit, so the answer may be cut short.',
  max_turn_requests: 'The agent reached its limit of requests for one turn.',
  refusal: 'The agent refused to continue this request.',
} as const satisfies Partial<Record<AcpStopReason, string>>

function isInside(root: string, path: string): boolean {
  const child = relative(root, path)
  return child === '' || (!child.startsWith('..') && !isAbsolute(child))
}

/**
 * The Solus backend for an agent that speaks the Agent Client Protocol over
 * stdio (docs/plans/antigravity-provider.md §5). One connection per session,
 * kept between turns; Solus answers permissions from the session's mode and
 * keeps the session's history.
 */
export class AcpBackend extends BaseAgentBackend implements AgentBackend {
  readonly id: AgentId
  readonly permissions: PermissionResponder
  readonly readUsageLimits?: AgentBackend['readUsageLimits']
  /** `session/resume` and `session/load` take the working directory, so a moved session resumes its thread there. */
  readonly resumesInAnotherDirectory = true
  /** ACP agents without `session/fork` fork via a portable history handoff (`RunLauncher`). */
  readonly supportsNativeFork = false

  private readonly agent: AcpAgent
  private readonly history: KeptHistory
  private readonly historyDirectory: string
  private readonly spawnAgent: SpawnAgent
  private readonly idleCloseMs: number
  private readonly indexMessages: (threadId: string, messages: SessionLoadMessage[]) => void
  /** Live connections by provider thread id. */
  private readonly live = new Map<string, LiveSession>()
  private readonly pending = new Map<string, PendingAnswer>()
  private readonly sweptTempRoots = new Set<string>()
  /** The commands and models the agent reported last: agy reports them only when a session opens. */
  private readonly report: AcpAgentReport
  private readonly places: AcpThreadPlaces
  private sessionFolders: Pick<SessionFolderGate, 'grantedFolderOf'> | null = null
  private refreshing: Promise<void> | null = null

  constructor(options: AcpBackendOptions) {
    super()
    this.agent = options.agent
    this.id = options.agent.id
    this.readUsageLimits = options.agent.readUsageLimits
    this.historyDirectory = options.historyDirectory
    this.history = new KeptHistory(options.historyDirectory)
    this.report = new AcpAgentReport(options.agent.id, join(options.historyDirectory, `.${options.agent.id}-report.json`))
    this.places = new AcpThreadPlaces(join(options.historyDirectory, `.${options.agent.id}-places.json`))
    this.spawnAgent = options.spawnAgent ?? defaultSpawn
    this.idleCloseMs = options.idleCloseMs ?? ACP_IDLE_CLOSE_MS
    this.indexMessages = options.indexMessages ?? indexSessionMessages
    this.permissions = {
      getPendingInfo: (questionId) => {
        const pending = this.pending.get(questionId)
        return pending ? { toolName: pending.toolName, sessionId: pending.threadId } : undefined
      },
      respondToPermission: (questionId, decision) => {
        const pending = this.pending.get(questionId)
        if (!pending || pending.kind !== 'permission') return false
        // A client answers with one of the request's own options, or with Solus's plain allow or deny.
        const chosen = pending.options.find((option) => option.optionId === decision)
        pending.finish(chosen?.optionId ?? acpPermissionOption(pending.options, decision === 'allow' || decision === 'allow-session' ? 'allow' : 'deny'))
        return true
      },
      respondToQuestion: (questionId, answers) => {
        const pending = this.pending.get(questionId)
        if (!pending || pending.kind === 'permission') return false
        if (pending.kind === 'form') {
          pending.finish(answers)
          return true
        }
        const answer = Object.values(answers)[0]
        pending.finish(pending.options.find((option) => option.name === answer)?.optionId ?? null)
        return true
      },
      clearPendingForSession: (threadId) => {
        for (const pending of this.pending.values()) if (pending.threadId === threadId) pending.finish(null)
      },
      setCurrentSessionId: () => {},
    }
  }

  useSessionFolders(folders: Pick<SessionFolderGate, 'grantedFolderOf'>): void {
    this.sessionFolders = folders
  }

  /** Read per call: the host replaces the published model list, and the agent reports its own models. */
  get metadata(): AgentMetadata {
    const { models, defaultModel } = providerModelsFor(this.id)
    const metadata: AgentMetadata = {
      id: this.id,
      label: this.agent.label,
      models,
      defaultModel,
      available: true,
      capabilities: { planMode: true, permissions: true, transport: 'acp' },
    }
    // Once the agent has reported its models, they are the list; the published list only labels them.
    const offered = this.report.offeredModels()
    if (offered.length === 0) return metadata
    metadata.models = offered.map(({ id, profile }) => ({ id, label: profile.label }))
    metadata.modelProfiles = Object.fromEntries(offered.map(({ id, profile }) => [id, profile]))
    metadata.defaultModel = offered.find(({ profile }) => profile.isDefault)?.id ?? offered[0]!.id
    metadata.modelsOffered = true
    return metadata
  }

  startRun(request: AgentRunRequest, sessionState?: AgentRunSessionState): RunHandle {
    let resolveRun!: () => void
    let rejectRun!: (err: Error) => void
    const runPromise = new Promise<void>((resolve, reject) => { resolveRun = resolve; rejectRun = reject })
    const handle: RunHandle = {
      agentSessionId: request.conversation?.kind === 'resume' ? request.conversation.threadId : null,
      sessionId: sessionState?.sessionId,
      persistence: request.persistence,
      startedAt: Date.now(),
      toolCallCount: 0,
      sawPermissionRequest: false,
      permissionDenials: [],
      abortController: new AbortController(),
      runPromise,
      _resolveRun: resolveRun,
      _rejectRun: rejectRun,
    }
    void runPromise.catch(() => {})
    this.pendingRuns.push(handle)
    // After this returns, so the caller has registered the run before its first event.
    setImmediate(() => void this.runOrFail(handle, request, sessionState))
    return handle
  }

  private async runOrFail(handle: RunHandle, request: AgentRunRequest, sessionState?: AgentRunSessionState): Promise<void> {
    try {
      await this.run(handle, request, sessionState)
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error))
      const threadId = handle.agentSessionId
      const live = threadId ? this.live.get(threadId) : undefined
      if (live?.turn?.handle === handle) live.turn = null
      if (live && error instanceof AcpConnectionClosedError) this.closeLive(live)
      if (this.agent.isSignInRequired(err)) {
        this.emit('normalized', threadId, { type: 'error', message: this.agent.signInMessage, isError: true, kind: 'auth' } satisfies NormalizedEvent)
      }
      log.error('acp_run_failed', { provider: this.id, sessionId: handle.sessionId ?? null, error: err.message })
      this.emit('error', threadId, err, handle)
      this.finishRun(handle)
      handle._rejectRun(err)
    }
  }

  private async run(handle: RunHandle, request: AgentRunRequest, sessionState?: AgentRunSessionState): Promise<void> {
    // A new session would hold none of the source thread, and the session would lose its history (as in T3 Code).
    if (request.conversation?.kind === 'fork') throw new Error(`${this.agent.label} cannot fork a conversation.`)
    if (!this.agent.isBackgroundCommand || !sessionState?.sessionId || request.persistence !== 'session') {
      request = { ...request, tools: request.tools.filter(({ name }) => name !== 'background_wait') }
    }
    const tools = this.runTools(handle, request, sessionState?.sessionId)
    handle.releaseTools = tools?.release
    const live = await this.connectionFor(handle, request, tools, sessionState)
    const threadId = live.threadId!
    if (handle.abortController.signal.aborted) return this.endStopped(handle, live, threadId)

    this.promoteToActive(handle, threadId)
    const model = request.model || this.metadata.defaultModel
    this.emit('normalized', threadId, { type: 'session_init', sessionId: threadId, model, skills: [] } satisfies NormalizedEvent)
    if (request.prompt === this.agentWorkPrompt) return this.takeAgentWork(live, threadId, this.newTurn(handle, request, live), request)
    await this.applyModel(live, request)
    await this.applyMode(live, request)
    const turn = this.newTurn(handle, request, live)
    const outcome = this.agent.watchTurnOutcome?.(request, live.agentSessionId!)
    // The turn is registered first: the agent's updates for the prompt can arrive at once.
    live.turn = turn
    const providerPrompt = this.promptWithContext(live, turn, request, tools !== null)
    const stopReason = await turn.normalizer.followChildTranscripts(
      handle.abortController.signal,
      async () => {
        turn.prompt.send(providerPrompt, request.imageAttachments)
        const reason = await turn.prompt.follow().finally(() => this.permissions.clearPendingForSession(threadId))
        if (reason !== 'end_turn' || request.persistence !== 'session' ||
          !live.commands.holds(turn.normalizer, turn.releasedCommands) || outcome?.(reason)) return reason
        return live.commands.waitAfterPrompt(turn.normalizer, turn.releasedCommands, handle.abortController.signal, live.connection, live.agentSessionId!)
          .finally(() => this.permissions.clearPendingForSession(threadId))
      },
      (event) => this.emitTurnEvent(turn, threadId, event),
    )
    this.endTurn(live, threadId, turn, request.persistence, stopReason === 'cancelled')
    if (stopReason === 'cancelled' || handle.abortController.signal.aborted) return this.endStopped(handle, live, threadId)
    const failure = outcome?.(stopReason) ?? null
    if (failure?.usageLimit) return this.endLimited(handle, threadId, failure.usageLimit.resetsAt)
    // The turn's history is kept; the run fails with the agent's own error.
    if (failure) throw new Error(failure.message)
    this.complete(handle, threadId, turn, stopReason)
  }

  /** Current folder facts and any newly added MCP server instructions before the prompt text. */
  private promptWithContext(live: LiveSession, turn: ActiveTurn, request: AgentRunRequest, hasTools: boolean): string {
    const codebase = codebaseBlock(request.codebase, {
      attachFolder: hasTools && request.tools.some(({ name }) => name === 'attach_folder'),
      startSessions: hasTools && request.tools.some(({ name }) => name === 'start_sessions'),
    })
    const newIntegrations = (request.integrationInstructions ?? []).filter((entry) => !live.announcedIntegrations.has(entry.slug))
    for (const entry of newIntegrations) live.announcedIntegrations.add(entry.slug)
    const backgroundWait = hasTools && live.acceptsTools && turn.toolsByName.has('background_wait')
      ? 'For an Antigravity command you intend to leave running, find Solus background_wait and call it with waiting=false. Use the ACP tool call ID. If your task ID is unmatched, retry with the ACP ID from the running command list in the result.'
      : null
    return [codebase, backgroundWait, integrationInstructionBlock(newIntegrations), request.prompt].filter(Boolean).join('\n\n')
  }

  private newTurn(handle: RunHandle, request: AgentRunRequest, live: LiveSession): ActiveTurn {
    return {
      handle,
      permissionMode: request.permissionMode,
      unattended: request.unattended === true,
      readableRoots: [request.cwd, ...(request.additionalDirectories ?? [])].map((root) => resolve(resolveHomePath(root))),
      toolsByName: new Map(enabledAgentTools(request.tools).map((tool) => [tool.name, tool])),
      normalizer: new AcpTurnNormalizer(this.agent.nameTool, this.agent.stepsTool ?? null, {
        planTool: request.permissionMode === 'plan' ? this.agent.planTool ?? null : null,
        childCalls: this.agent.childCalls?.(request, live.agentSessionId!) ?? null,
      }),
      history: new TurnHistory(request.prompt),
      prompt: new AcpPrompt(live.connection, live.agentSessionId!, handle.abortController.signal, () => live.turn?.handle === handle),
      releasedCommands: new Set(),
    }
  }

  backgroundCommandsForWait(threadId: string): Array<{ id: string; command: string }> | undefined {
    const live = this.live.get(threadId)
    if (!live?.turn || !this.agent.isBackgroundCommand || live.turn.handle.abortController.signal.aborted) return undefined
    return live.commands.running(live.turn.normalizer).slice(0, 20)
  }

  setBackgroundCommandWaiting(threadId: string, taskId: string, waiting: boolean): string | null {
    const live = this.live.get(threadId)
    const turn = live?.turn
    if (!live || !turn || turn.handle.abortController.signal.aborted ||
      !live.commands.running(turn.normalizer).some(({ id }) => id === taskId)) return null
    if (waiting) turn.releasedCommands.delete(taskId)
    else turn.releasedCommands.add(taskId)
    live.commands.changed()
    return taskId
  }

  /** A limit the account reached: the run parks until the reset, as a Claude or Codex limit does. */
  private endLimited(handle: RunHandle, threadId: string, resetsAt: number | null): void {
    this.emit('normalized', threadId, {
      type: 'rate_limit',
      status: 'limited',
      resetsAt,
      rateLimitType: this.agent.label,
      isUsingOverage: false,
    } satisfies NormalizedEvent)
    this.finishRun(handle)
    handle._resolveRun()
    this.emit('exit', threadId, 0, null, handle)
  }

  /** The wake's prompt, which the session shows; the turn that carries it takes the agent's own work and sends no prompt. */
  get agentWorkPrompt(): string {
    return `${this.agent.label} continued work it started earlier.`
  }

  /**
   * The turn of a wake: the work the agent did with no turn, then what it does
   * until it has been quiet (`AGENT_WORK_QUIET_MS`) with no call open. A wake
   * that finds no work (the connection closed meanwhile) ends at once.
   */
  private async takeAgentWork(live: LiveSession, threadId: string, turn: ActiveTurn, request: AgentRunRequest): Promise<void> {
    const signal = turn.handle.abortController.signal
    live.turn = turn
    for (const update of live.agentWork.take()) {
      for (const event of turn.normalizer.push(update)) this.emitTurnEvent(turn, threadId, event)
    }
    await turn.normalizer.followChildTranscripts(signal, async () => {
      while (!signal.aborted && !(live.agentWork.isQuiet() && !turn.normalizer.hasOpenTools(turn.releasedCommands)) && !live.connection.isClosed) {
        await delay(250)
      }
      if (signal.aborted) live.connection.notify('session/cancel', { sessionId: live.agentSessionId })
      return signal.aborted ? 'cancelled' : 'end_turn'
    }, (event) => this.emitTurnEvent(turn, threadId, event))
    this.endTurn(live, threadId, turn, request.persistence)
    if (signal.aborted) return this.endStopped(turn.handle, live, threadId)
    this.complete(turn.handle, threadId, turn, 'end_turn')
  }

  /**
   * The run's Solus tools on the host's MCP endpoint (plans/035 §3). A session
   * keeps one token: agy keeps the MCP servers that `session/new` or the
   * resume gave it, and each turn binds its own tools to that token.
   */
  private useDeferProxy(request: AgentRunRequest): boolean {
    return this.agent.deferToolsProxy === true && request.persistence === 'session'
  }

  private runTools(handle: RunHandle, request: AgentRunRequest, sessionId: string | undefined): RunToolAccess | null {
    if (request.tools.length === 0) return null
    return bindRunTools({
      tools: request.tools,
      context: {
        provider: this.id,
        cwd: resolveHomePath(request.cwd),
        sessionId: () => handle.sessionId,
        abortSignal: handle.abortController.signal,
        emit: (event) => this.emit('normalized', handle.agentSessionId, event),
      },
      permissionMode: () => request.permissionMode,
      // agy asks through `session/request_permission` before it calls an MCP tool, and Solus answers that from the mode.
      approve: async () => true,
      deferProxy: this.useDeferProxy(request),
    }, sessionId)
  }

  private async connectionFor(handle: RunHandle, request: AgentRunRequest, tools: RunToolAccess | null, sessionState?: AgentRunSessionState): Promise<LiveSession> {
    const conversation = request.conversation ?? { kind: 'start' }
    const resumeId = conversation.kind === 'resume' ? conversation.threadId : null
    const launch = this.agent.launch(request)
    let live = resumeId ? this.live.get(resumeId) : undefined
    if (live?.turn) throw new Error('This session already has a running turn.')
    const toolsKey = tools ? listedToolNamesKey(enabledAgentTools(request.tools), this.useDeferProxy(request)) : ''
    // The wake must take background updates from the process that sent them.
    const sessionChanged = request.prompt !== this.agentWorkPrompt && (live?.workspaceKey !== launch.workspaceKey || live?.toolsKey !== toolsKey)
    if (live && (sessionChanged || live.key !== launch.connectionKey || live.connection.isClosed)) {
      this.closeLive(live)
      live = undefined
    }
    if (!live) {
      sessionState?.reportStartupPhase?.(resumeId ? 'resuming' : 'starting')
      live = await this.open(request, launch, resumeId, sessionState?.sessionId, tools, toolsKey)
    }
    this.clearIdle(live)
    return live
  }

  /** Closes the turn's open blocks, keeps its history, and frees or closes the connection. */
  private endTurn(live: LiveSession, threadId: string, turn: ActiveTurn, persistence: AgentRunRequest['persistence'], cancelled = false): void {
    for (const event of turn.normalizer.finish()) this.emitTurnEvent(turn, threadId, event)
    live.turn = null
    turn.handle.toolCallCount = turn.normalizer.summary.toolCallCount
    if (persistence === 'session') {
      if (cancelled || live.connection.isClosed || turn.handle.abortController.signal.aborted) turn.releasedCommands.clear()
      this.history.append(threadId, live.commands.detach(turn.normalizer, turn.history, turn.releasedCommands))
      this.indexTurn(threadId)
      this.armIdle(live)
    } else {
      this.closeLive(live)
    }
  }

  /** Session search reads the host's index; the agent's own session files are not read for it. */
  private indexTurn(threadId: string): void {
    try {
      this.indexMessages(threadId, this.history.load(threadId))
    } catch (error) {
      log.warn('acp_message_index_failed', { provider: this.id, threadId, error: error instanceof Error ? error.message : String(error) })
    }
  }

  private complete(handle: RunHandle, threadId: string, turn: ActiveTurn, stopReason: Exclude<AcpStopReason, 'cancelled'>): void {
    const stopMessage = stopReason === 'end_turn' ? null : STOP_MESSAGES[stopReason]
    if (stopMessage) this.emit('normalized', threadId, { type: 'error', message: stopMessage, isError: false } satisfies NormalizedEvent)
    this.finishRun(handle)
    handle._resolveRun()
    this.emit('normalized', threadId, {
      type: 'task_complete',
      result: turn.history.resultText,
      costUsd: 0,
      durationMs: Date.now() - handle.startedAt,
      numTurns: 1,
      usage: turn.prompt.usage,
      sessionId: threadId,
      permissionDenials: handle.permissionDenials.map((denial) => ({ toolName: denial.tool_name, toolUseId: denial.tool_use_id })),
    } satisfies NormalizedEvent)
    this.emit('exit', threadId, 0, null, handle)
  }

  /** As a stopped Claude run reports it: no result, an interrupt signal. */
  private endStopped(handle: RunHandle, live: LiveSession, threadId: string): void {
    if (live.turn?.handle === handle) live.turn = null
    this.armIdle(live)
    this.finishRun(handle)
    handle._resolveRun()
    this.emit('exit', threadId, null, 'SIGINT', handle)
  }

  private async open(request: AgentRunRequest, launch: AcpAgentLaunch, resumeId: string | null, solusSessionId: string | undefined, tools: RunToolAccess | null, toolsKey: string): Promise<LiveSession> {
    const cwd = resolveHomePath(request.cwd)
    const live = this.spawnLive(launch, cwd)
    try {
      const initialize = await this.handshake(live, launch)
      const mcpServers: JsonValue[] = tools && (this.agent.acceptsHttpMcp?.(initialize.parsed) ?? initialize.parsed.agentCapabilities?.mcpCapabilities?.http === true)
        ? [{ type: 'http', name: this.agent.mcpServerName, url: tools.url, headers: [{ name: 'Authorization', value: tools.authorization }] }]
        : []
      live.acceptsTools = mcpServers.length > 0
      live.toolsKey = toolsKey
      const systemPrompt = [request.systemPrompt, integrationInstructionBlock(request.integrationInstructions ?? [])].filter(Boolean).join('\n\n') || undefined
      const agentSessionId = resumeId
        ? await this.continueSession(live, initialize, launch, resumeId, request, cwd, mcpServers, systemPrompt)
        : await this.newSession(live, initialize.raw, cwd, mcpServers, systemPrompt)
      if (!resumeId) for (const entry of request.integrationInstructions ?? []) live.announcedIntegrations.add(entry.slug)
      const threadId = resumeId ?? agentSessionId
      if (launch.place) this.places.record(threadId, launch.place, agentSessionId)
      live.threadId = threadId
      live.agentSessionId = agentSessionId
      const previous = this.live.get(threadId)
      if (previous && previous !== live) this.closeLive(previous)
      this.live.set(threadId, live)
      live.isOpen = true
      log.info('acp_session_opened', { provider: this.id, sessionId: solusSessionId ?? null, threadId, resumed: !!resumeId })
      return live
    } catch (error) {
      this.closeLive(live)
      throw error
    }
  }

  private spawnLive(launch: AcpAgentLaunch, cwd: string): LiveSession {
    const temp = launch.tempRoot ? allocatePrivateTemp(launch.tempRoot, this.sweptTempRoots) : null
    const env = temp ? { ...launch.env, TMPDIR: temp, TEMP: temp, TMP: temp } : launch.env
    let child: ChildProcess
    try {
      child = this.spawnAgent(launch.file, launch.args, { cwd, env })
    } catch (error) {
      if (temp) removeTemp(temp)
      throw error
    }
    if (temp) {
      let removed = false
      const remove = () => {
        if (removed) return
        removed = true
        removeTemp(temp)
      }
      child.once('exit', remove)
      child.once('error', remove)
    }
    const live: LiveSession = {
      key: launch.connectionKey, workspaceKey: launch.workspaceKey, threadId: null, agentSessionId: null, child, connection: null!, configOptions: [], steersWithPrompt: false, turn: null, idleTimer: null,
      toolsKey: '', acceptsTools: false, announcedIntegrations: new Set(), isOpen: false, agentWork: new AcpAgentWork(), keepsWorking: false, commands: new AcpBackgroundCommands(this.agent.isBackgroundCommand),
    }
    live.connection = new AcpConnection({ stdin: child.stdin!, stdout: child.stdout!, stderr: child.stderr }, {
      onNotification: (method, params) => this.onNotification(live, method, params),
      onRequest: (method, params) => this.onAgentRequest(live, method, params),
      onStderrLine: (line) => log.debug('acp_agent_stderr', { provider: this.id, line: line.slice(0, 500) }),
      onClose: () => this.onClosed(live),
    })
    child.once('error', (error) => live.connection.close(`The ${this.agent.label} agent could not start: ${error.message}`))
    child.once('exit', (code, signal) => live.connection.close(`The ${this.agent.label} agent exited (${signal ?? `code ${code}`}).${stderrSummary(live.connection.recentStderr)}`))
    return live
  }

  /** `initialize`, then `authenticate` with the launch's method when the agent offers it. */
  private async handshake(live: LiveSession, launch: AcpAgentLaunch): Promise<{ raw: JsonValue | undefined; parsed: AcpInitializeResult }> {
    const raw = await live.connection.request('initialize', {
      protocolVersion: ACP_PROTOCOL_VERSION,
      // Forms: agy's `ask_question` arrives as `elicitation/create`.
      clientCapabilities: { fs: { readTextFile: true, writeTextFile: false }, terminal: false, elicitation: { form: {} } },
      clientInfo: { name: 'solus', title: 'Solus', version: '1.0.0' },
    })
    const parsed = initializeResultSchema.parse(raw)
    live.steersWithPrompt = this.agent.steersWithPrompt(parsed)
    if (launch.authMethod && parsed.authMethods?.some((method) => method.id === launch.authMethod)) {
      await live.connection.request('authenticate', { methodId: launch.authMethod })
    }
    return { raw, parsed }
  }

  private async newSession(live: LiveSession, initializeResult: JsonValue | undefined, cwd: string, mcpServers: JsonValue[], systemPrompt: string | undefined): Promise<string> {
    const meta = this.agent.sessionMeta(initializeResult, systemPrompt)
    const setup = sessionSetupResultSchema.parse(await live.connection.request('session/new', meta === undefined ? { cwd, mcpServers } : { cwd, mcpServers, _meta: meta }) ?? {})
    if (!setup.sessionId) throw new Error(`${this.agent.label} started a session without an id.`)
    this.takeSetup(live, setup)
    return setup.sessionId
  }

  /**
   * The thread's agent session in this place: the one recorded, else the thread's own when the
   * place holds it. A place without it (another member's seat, or another host after the cloud
   * copy) gets a new agent session that reads the thread's history from the handoff text.
   */
  private async continueSession(live: LiveSession, initialize: { raw: JsonValue | undefined; parsed: AcpInitializeResult }, launch: AcpAgentLaunch, threadId: string, request: AgentRunRequest, cwd: string, mcpServers: JsonValue[], systemPrompt: string | undefined): Promise<string> {
    const recorded = launch.place ? this.places.agentSession(threadId, launch.place) : undefined
    if (recorded || !launch.place || this.agent.hasThread?.(launch.place, threadId) !== false) {
      try {
        return await this.resumeSession(live, initialize.parsed, recorded ?? threadId, cwd, mcpServers)
      } catch (error) {
        // The place lost the session its record names: where each member is a Linux user the
        // profile is in memory, and a restart empties it while the record is kept. The agent
        // refuses the session and stays open, so the thread goes on there by handoff.
        if (!recorded || !(error instanceof AcpRequestError)) throw error
        log.warn('acp_recorded_session_lost', { provider: this.id, threadId, agentSessionId: recorded, error: error.message })
      }
    }
    const handoff = await buildHandoff(threadId, cwd, {
      loadPage: async (id, _path, turnLimit, before) => this.history.page(id, turnLimit, before),
      loadFirstTurn: async (id) => this.history.firstTurn(id),
      fromProvider: this.id, targetProvider: this.id, targetModel: request.model ?? undefined, nextPrompt: request.prompt,
    })
    log.info('acp_thread_handed_off', { provider: this.id, threadId, hasHistory: handoff.transcriptFilePath !== null })
    this.emit('thread-handed-off', threadId, request.model ?? null)
    const seed = composeHandoffSeed({ fromProvider: this.id, ...handoff })
    return this.newSession(live, initialize.raw, cwd, mcpServers, [systemPrompt, seed].filter(Boolean).join('\n\n'))
  }

  /** `session/resume` keeps the agent from replaying history; `session/load` is the fallback. */
  private async resumeSession(live: LiveSession, initialize: AcpInitializeResult, threadId: string, cwd: string, mcpServers: JsonValue[]): Promise<string> {
    const capabilities = initialize.agentCapabilities
    const method = capabilities?.sessionCapabilities?.resume ? 'session/resume' : capabilities?.loadSession ? 'session/load' : null
    if (!method) throw new Error(`${this.agent.label} cannot continue a saved session.`)
    const setup = sessionSetupResultSchema.parse(await live.connection.request(method, { sessionId: threadId, cwd, mcpServers }) ?? {})
    this.takeSetup(live, setup)
    return threadId
  }

  /**
   * Opens a session only to read the models the agent offers the account, then
   * closes it (§5.5). The list otherwise changes only when a person opens a
   * session, so a new plan on the account would not show. A refresh in flight
   * is joined.
   */
  refreshModels(seat?: TurnSeat): Promise<void> {
    this.refreshing ??= this.readOfferedModels(seat).finally(() => { this.refreshing = null })
    return this.refreshing
  }

  private async readOfferedModels(seat: TurnSeat | undefined): Promise<void> {
    const launch = this.agent.launch({ seat })
    const cwd = homedir()
    const live = this.spawnLive(launch, cwd)
    const timer = setTimeout(() => live.connection.close(`${this.agent.label} did not report its models within ${REFRESH_TIMEOUT_MS / 1000} seconds.`), REFRESH_TIMEOUT_MS)
    timer.unref?.()
    try {
      const initialize = await this.handshake(live, launch)
      await this.newSession(live, initialize.raw, cwd, [], undefined)
      log.info('acp_models_refreshed', { provider: this.id, models: this.report.offeredModels().length })
    } finally {
      clearTimeout(timer)
      this.closeLive(live)
    }
  }

  /** A session's options; the models it offers join the model picker (§5.5). */
  private takeSetup(live: LiveSession, setup: AcpSessionSetupResult): void {
    live.configOptions = setup.configOptions ?? []
    if (this.report.keepModels(modelsOffered(setup))) this.emit('models-reported')
  }

  /** The model and its reasoning level, through the session's own options (§5.5). */
  private async applyModel(live: LiveSession, request: AgentRunRequest): Promise<void> {
    const modelOption = live.configOptions.find((option) => option.id === 'model')
    const models = modelsOffered({ configOptions: live.configOptions })
    // agy still takes a model's older id, such as `gemini-3.8-flash-high` for `gemini-3.8-flash`.
    if (request.model && models.length > 0 && !models.some((model) => request.model === model.id || request.model!.startsWith(`${model.id}-`))) {
      throw new Error(`${this.agent.label} does not offer the model ${request.model} to this account. Choose another model.`)
    }
    const newModel = request.model && modelOption?.currentValue !== request.model ? request.model : null
    const modelChanged = newModel !== null
    if (newModel) {
      await live.connection.request('session/set_model', { sessionId: live.agentSessionId, modelId: newModel })
      if (modelOption) modelOption.currentValue = newModel
    }
    const thinking = live.configOptions.find((option) => option.category === 'thought_level')
    const effort = request.reasoningEffort
    // agy resets the level when the model changes, so a new model always gets the effort.
    if (!thinking || !effort || (!modelChanged && thinking.currentValue === effort)) return
    // After a model change the options are the previous model's until agy's
    // update arrives, after its answer: the report says which efforts the model takes.
    const offered = (request.model ? this.report.reasoningLevelsOf(request.model) : undefined)
      ?? (thinking.options ?? []).flatMap((entry) => 'value' in entry ? [entry.value] : entry.options.map((option) => option.value))
    if (!offered.includes(effort)) return
    await live.connection.request('session/set_config_option', { sessionId: live.agentSessionId, configId: thinking.id, value: effort })
    thinking.currentValue = effort
  }

  /**
   * The agent's own plan mode for Solus's: in it the agent writes its plan
   * instead of asking to edit, which Solus's plan mode would refuse. Every other
   * Solus mode keeps the agent's default, which asks, and Solus answers.
   */
  private async applyMode(live: LiveSession, request: AgentRunRequest): Promise<void> {
    const mode = live.configOptions.find((option) => option.category === 'mode')
    const wanted = request.permissionMode === 'plan' && !request.unattended ? 'plan' : 'default'
    if (!mode || mode.currentValue === wanted) return
    const offered = (mode.options ?? []).flatMap((entry) => 'value' in entry ? [entry.value] : entry.options.map((option) => option.value))
    if (!offered.includes(wanted)) return
    await live.connection.request('session/set_config_option', { sessionId: live.agentSessionId, configId: mode.id, value: wanted })
    mode.currentValue = wanted
  }

  private emitTurnEvent(turn: ActiveTurn, threadId: string, event: NormalizedEvent): void {
    turn.history.record(event)
    this.emit('normalized', threadId, event)
  }

  private onNotification(live: LiveSession, method: string, params: JsonValue | undefined): void {
    if (method !== 'session/update') return
    const notification = sessionNotificationSchema.safeParse(params)
    const update = notification.success ? sessionUpdateSchema.safeParse(notification.data.update) : null
    if (!notification.success || !update?.success) return
    // The selected model's options, such as its thinking levels, after a model change.
    if (update.data.sessionUpdate === 'config_option_update') {
      const options = z.array(configOptionSchema).safeParse(update.data.configOptions)
      if (options.success) live.configOptions = options.data
      return
    }
    // The agent's own commands, for the slash menu. They arrive when a session opens, before any turn.
    if (update.data.sessionUpdate === 'available_commands_update') {
      this.report.keepCommands(update.data.availableCommands.map((command): AgentSlashCommand => {
        const entry: AgentSlashCommand = { name: command.name, description: command.description }
        if (command.input?.hint) entry.argumentHint = command.input.hint
        return entry
      }))
      return
    }
    const turn = live.turn
    const threadId = live.threadId
    if (!threadId || notification.data.sessionId !== live.agentSessionId) return
    const event = update.data
    const isTool = event.sessionUpdate === 'tool_call' || event.sessionUpdate === 'tool_call_update'
    if (isTool && this.routeToolUpdate(live, threadId, event)) return
    if (!turn) {
      // Work the agent started by itself wakes the session once; a replay of history while the session opens is no work.
      if (live.isOpen && live.agentWork.hold(event)) this.emit('background-task-completed', threadId, this.agentWorkPrompt, 'background-command')
      return
    }
    live.agentWork.lastUpdateAt = Date.now()
    for (const normalized of turn.normalizer.push(event)) this.emitTurnEvent(turn, threadId, normalized)
    if (isTool) live.commands.changed()
  }

  /** A released command belongs to its original card, even during another turn. */
  private routeToolUpdate(live: LiveSession, threadId: string, call: AcpToolCall): boolean {
    if (this.agent.startsDaemon?.(call)) live.keepsWorking = true
    const released = live.commands.update(call)
    if (!released) return false
    this.emitDetachedCommand(threadId, released)
    if (released.finished && !live.turn) {
      this.armIdle(live)
      if (live.agentWork.wake()) this.emit('background-task-completed', threadId, this.agentWorkPrompt, 'background-command')
    }
    return true
  }

  private emitDetachedCommand(threadId: string, { events, finished }: DetachedCommandUpdate): void {
    if (finished) {
      this.history.appendToolUpdate(threadId, finished)
      this.indexTurn(threadId)
    }
    for (const event of events) this.emit('normalized', threadId, event)
  }

  private async onAgentRequest(live: LiveSession, method: string, params: JsonValue | undefined): Promise<JsonValue> {
    if (method === 'session/request_permission') return this.answerPermission(live, requestPermissionSchema.parse(params))
    if (method === 'fs/read_text_file') return this.readTextFile(live, readTextFileSchema.parse(params))
    if (method === 'elicitation/create') return this.answerForm(live, params)
    throw methodNotFound(method)
  }

  private async answerPermission(live: LiveSession, request: AcpPermissionRequest): Promise<JsonValue> {
    const turn = live.turn
    const threadId = live.threadId
    const cancelled = { outcome: { outcome: 'cancelled' } }
    if (!turn || !threadId || request.sessionId !== live.agentSessionId) return cancelled
    const select = (optionId: string | null): JsonValue => optionId ? { outcome: { outcome: 'selected', optionId } } : cancelled
    // The tool's card shows before the person is asked about it.
    for (const event of turn.normalizer.push({ ...request.toolCall, sessionUpdate: 'tool_call_update' })) this.emitTurnEvent(turn, threadId, event)
    const toolCallId = request.toolCall.toolCallId
    if (this.agent.isQuestion(toolCallId)) {
      if (turn.unattended) return cancelled
      return select(await this.ask(turn, threadId, request, 'question'))
    }
    const prefix = `mcp__${this.agent.mcpServerName}__`
    const presented = this.agent.nameTool(request.toolCall)?.toolName
    const baseAnswer = (presented?.startsWith(prefix) ? solusToolPermissionAnswer(turn.permissionMode, presented.slice(prefix.length), turn.toolsByName) : null)
      ?? acpPermissionAnswer(turn.permissionMode, request.toolCall.kind)
    const answer = turn.unattended ? (baseAnswer === 'allow' ? 'allow' : 'deny') : baseAnswer
    const optionId = answer === 'ask' ? await this.ask(turn, threadId, request, 'permission') : acpPermissionOption(request.options, answer)
    const chosen = request.options.find((option) => option.optionId === optionId)
    if (chosen && (chosen.kind === 'reject_once' || chosen.kind === 'reject_always')) {
      turn.handle.permissionDenials.push({ tool_name: request.toolCall.title ?? request.toolCall.kind ?? 'Tool', tool_use_id: toolCallId })
    }
    return select(optionId)
  }

  /**
   * A form the agent asks the person to fill (`elicitation/create`): agy's
   * `ask_question`. It shows as the same question card as an MCP server's form,
   * read and answered by the same rules.
   */
  private async answerForm(live: LiveSession, params: JsonValue | undefined): Promise<JsonValue> {
    const turn = live.turn
    const threadId = live.threadId
    const request = elicitationRequestSchema.safeParse(params)
    if (!turn || !threadId || !request.success || request.data.sessionId !== live.agentSessionId || turn.unattended) return { action: 'cancel' }
    const form = normalizeMcpElicitationRequest(params)
    if (form?.request.kind !== 'mcp_form') return { action: 'decline' }
    // Antigravity's own ask_question uses ACP elicitation. A named server form stays a client action.
    const agentAnswerableForm = this.id === 'antigravity' && !form.request.serverName && form.requiredFields &&
      !form.questions.some((question) => question.id === '__action')
      ? { requiredFields: form.requiredFields }
      : undefined
    const questions = agentAnswerableForm ? foldOtherFields(form.questions) : form.questions
    const answers = await this.waitForAnswer<Record<string, string>>(turn, threadId, (finish) => ({ kind: 'form', threadId, toolName: 'AskUserQuestion', finish }), (questionId) => ({
      type: 'question_request',
      questionId,
      questions,
      kind: 'mcp_form',
      agentAnswerableForm,
    }))
    if (!answers) return { action: 'cancel' }
    const fields = agentAnswerableForm ? unfoldOtherAnswers(form.questions, questions, answers) : answers
    const result = mcpElicitResult(mcpElicitationResponse(params, fields))
    return result.action === 'accept' ? { action: 'accept', content: result.content ?? {} } : { action: result.action }
  }

  /** Registers a request, shows it, and waits for its answer, or for the turn to stop. */
  private waitForAnswer<Answer>(
    turn: ActiveTurn,
    threadId: string,
    entry: (finish: (answer: Answer | null) => void) => PendingAnswer,
    event: (questionId: string) => NormalizedEvent,
  ): Promise<Answer | null> {
    const questionId = randomUUID()
    const signal = turn.handle.abortController.signal
    return new Promise((resolve) => {
      const finish = (answer: Answer | null) => {
        if (!this.pending.delete(questionId)) return
        signal.removeEventListener('abort', onAbort)
        this.emit('normalized', threadId, { type: 'permission_resolved', questionId } satisfies NormalizedEvent)
        resolve(answer)
      }
      const onAbort = () => finish(null)
      this.pending.set(questionId, entry(finish))
      signal.addEventListener('abort', onAbort, { once: true })
      // Registered first, so an answer given while the event is delivered is not lost.
      this.emit('normalized', threadId, event(questionId))
    })
  }

  /** Shows a permission request or a choice question and waits for the option the person chose. */
  private ask(turn: ActiveTurn, threadId: string, request: AcpPermissionRequest, kind: 'permission' | 'question'): Promise<string | null> {
    const toolName = request.toolCall.title ?? request.toolCall.kind ?? 'Tool'
    if (kind === 'permission') turn.handle.sawPermissionRequest = true
    return this.waitForAnswer<string>(turn, threadId, (finish) => ({ threadId, toolName, kind, options: request.options, finish }), (questionId) => kind === 'question'
        ? {
            type: 'question_request',
            questionId,
            questions: [{ id: request.toolCall.toolCallId, question: toolName, options: request.options.map((option) => ({ label: option.name })), multiSelect: false }],
          }
        : {
            type: 'permission_request',
            questionId,
            toolName,
            toolUseId: request.toolCall.toolCallId,
            options: request.options.map((option): PermissionOption => ({ id: option.optionId, label: option.name, kind: option.kind.startsWith('allow') ? 'allow' : 'deny' })),
            startedAtMs: Date.now(),
          })
  }

  /** `fs/read_text_file`, inside the run's folders only. */
  private async readTextFile(live: LiveSession, request: z.infer<typeof readTextFileSchema>): Promise<JsonValue> {
    const turn = live.turn
    const path = resolve(request.path)
    const sessionId = turn?.handle.sessionId
    if (!turn || (!turn.readableRoots.some((root) => isInside(root, path)) && !(sessionId && this.sessionFolders?.grantedFolderOf(sessionId, path)))) {
      throw new Error('This file is outside the session folders.')
    }
    const text = await readFile(path, 'utf8')
    if (this.agent.isClientRead && live.threadId) {
      for (const event of turn.normalizer.completeServedRead(path, this.agent.isClientRead)) this.emitTurnEvent(turn, live.threadId, event)
    }
    if (!request.line && !request.limit) return { content: text }
    const lines = text.split('\n')
    const start = Math.max(0, (request.line ?? 1) - 1)
    return { content: lines.slice(start, request.limit ? start + request.limit : undefined).join('\n') }
  }

  private onClosed(live: LiveSession): void {
    this.clearIdle(live)
    live.commands.changed()
    if (live.threadId && this.live.get(live.threadId) === live) this.live.delete(live.threadId)
    if (live.threadId) {
      this.permissions.clearPendingForSession(live.threadId)
      for (const command of live.commands.failDetached()) this.emitDetachedCommand(live.threadId, command)
    }
  }

  private closeLive(live: LiveSession): void {
    live.connection.close('Solus closed the connection.')
    stopChild(live.child)
  }

  private armIdle(live: LiveSession): void {
    this.clearIdle(live)
    live.idleTimer = setTimeout(() => {
      if (!live.turn && !live.keepsWorking && !live.commands.hasDetached) this.closeLive(live)
    }, this.idleCloseMs)
    live.idleTimer.unref?.()
  }

  private clearIdle(live: LiveSession): void {
    if (live.idleTimer) clearTimeout(live.idleTimer)
    live.idleTimer = null
  }

  /**
   * Sends a message into the running turn as one more `session/prompt`, when the
   * agent takes one (decision 4). Null when the turn is ending, stopped, or the
   * agent cannot steer: the session runtime keeps the message for the next turn.
   */
  async steerSession(threadId: string, options: Pick<PromptOptions, 'prompt' | 'imageAttachments'>): Promise<RunHandle | null> {
    const live = this.live.get(threadId)
    const turn = live?.turn
    if (!live || !turn?.prompt.canSteer || !live.steersWithPrompt) return null
    turn.history.record({ type: 'user_message', text: options.prompt })
    turn.prompt.send(options.prompt, options.imageAttachments)
    log.info('acp_steer_sent', { provider: this.id, sessionId: turn.handle.sessionId ?? null, threadId })
    return turn.handle
  }

  /**
   * The agent cards of the running turn. The agent does not send back the text
   * of a Solus tool's result, so the exchange tags of `start_sessions` and
   * `send_session` reach the kept history only from the host's own card updates.
   * An update after the turn ended has no turn to join: a reload reads the
   * state of that exchange from the host.
   */
  keepHostEvent(threadId: string, event: NormalizedEvent): void {
    if (event.type !== 'agent_conversation_update') return
    this.live.get(threadId)?.turn?.history.record(event)
  }

  /**
   * The files of a thread that another host continues it with (docs/plans/continue-on-another-host.md
   * decision 12): Solus's own history of it, which only grows, and the agent's own files of the
   * session in the place it ran last, under `NATIVE_PREFIX`. With those, the other host resumes the
   * agent session natively; without them, or when the agent refuses them, the thread goes on there
   * by handoff (`continueSession`).
   */
  async threadFiles(threadId: string): Promise<ThreadFile[]> {
    const path = this.history.file(threadId)
    const files: ThreadFile[] = existsSync(path) ? [{ key: 'history', relativePath: this.history.fileName(threadId), path }] : []
    const last = this.places.last(threadId)
    if (!last || !this.agent.exportSession) return files
    const outDir = join(this.historyDirectory, `.${this.id}-exports`, threadId)
    const exported = await this.agent.exportSession(last.place, last.agentSessionId, outDir).catch((error) => {
      log.warn('acp_session_export_failed', { provider: this.id, threadId, error: error instanceof Error ? error.message : String(error) })
      return []
    })
    for (const file of exported) {
      const key = `native-${createHash('sha256').update(file.relativePath).digest('hex').slice(0, 16)}`
      files.push({ key, relativePath: `${NATIVE_PREFIX}${file.relativePath}`, path: file.path, whole: true })
    }
    return files
  }

  /** Solus's history goes to its folder; the agent's own files go to the place of the seat, which then holds the agent session. */
  async importThread(request: ThreadImportRequest): Promise<ThreadImportResult> {
    mkdirSync(this.historyDirectory, { recursive: true })
    const native = request.files.filter((file) => file.relativePath.startsWith(NATIVE_PREFIX))
    const history = request.files.filter((file) => !file.relativePath.startsWith(NATIVE_PREFIX))
    const result = await importThreadFiles(this.historyDirectory, history, request.signal, request.replaceConflicts)
    if (!native.length || !this.agent.placeOf) return result
    const place = this.agent.placeOf(request.seat)
    const files = native.map((file) => ({ ...file, relativePath: file.relativePath.slice(NATIVE_PREFIX.length), whole: true }))
    mkdirSync(place, { recursive: true })
    const nativeResult = await importThreadFiles(place, files, request.signal, true)
    const agentSessionId = files.map((file) => this.agent.sessionOfFile?.(file.relativePath) ?? null).find(Boolean)
    if (agentSessionId) this.places.record(request.threadId, place, agentSessionId)
    log.info('acp_session_imported', { provider: this.id, threadId: request.threadId, files: files.length, agentSessionId: agentSessionId ?? null })
    return { files: [...result.files, ...nativeResult.files.map((file) => ({ ...file, relativePath: `${NATIVE_PREFIX}${file.relativePath}` }))], bytesWritten: result.bytesWritten + nativeResult.bytesWritten }
  }

  async loadSession(threadId: string, _projectPath?: string, limit?: number): Promise<SessionLoadMessage[]> {
    return this.history.load(threadId, limit)
  }

  async loadSessionFirstTurn(threadId: string): Promise<SessionLoadMessage[]> {
    return this.history.firstTurn(threadId)
  }

  async loadSessionPage(request: ProviderPageRequest): Promise<ProviderHistoryPage> {
    return this.history.page(request.sessionId, request.turnLimit, request.before, request.cachePage ?? false)
  }

  async listPlans(): Promise<PlanDescriptor[]> {
    return []
  }

  async loadPlanContent(): Promise<string | null> {
    return null
  }

  async listPluginCommands(workingDirectory: string, _ctx?: IpcContext, seat?: TurnSeat): Promise<PluginCommandsResult> {
    const commands = this.agent.listCommands(resolveHomePath(workingDirectory), seat)
    return this.report.commands.length > 0 ? { ...commands, builtin: this.report.commands } : commands
  }

  /** Skills are read from disk on each list, so nothing is cached to refresh. */
  async refreshPluginCommands(): Promise<void> {}

  shutdown(): void {
    for (const live of this.live.values()) this.closeLive(live)
  }

  protected override _errorMessage(exitCode: number | null): string {
    return `${this.agent.label} stopped${exitCode === null ? '' : ` with exit code ${exitCode}`}.`
  }
}
