import { once } from 'node:events'
import type { ChildProcess } from 'node:child_process'
import { homedir, tmpdir } from 'node:os'
import { mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import type { ProviderHistoryPage, SessionLoadMessage } from '@solus/contracts/session-history'
import type { AgentId, AgentMetadata, IpcContext, NormalizedEvent, PlanDescriptor, PluginCommandsResult, PromptOptions } from '@solus/contracts/types'
import type { TurnSeat } from '../../seats/seat-manager'
import { builtInModelFor, providerModelsFor } from '@solus/contracts/types'
import { splitPromptFiles } from '@solus/contracts/injected-context'
import { createLogger } from '../../../logger'
import { trackAgentProcess } from '../../../host/agent-memory'
import { resolveHomePath } from '../../../platform/paths'
import { beginTurnCheckpoint, discardTurnCheckpoint, endTurnCheckpoint, type CheckpointTarget } from '../../../git/turn-checkpoints'
import { indexSessionMessages } from '../../../db/session-indexer'
import { BaseAgentBackend } from '../base-backend'
import { enabledAgentTools } from '../tools/agent-tool'
import { bindRunTools, type RunToolAccess } from '../tools/agent-tool-endpoint'
import { listedToolNamesKey } from '../tools/deferred-tool-proxy'
import type { AgentBackend, PermissionResponder, ProviderPageRequest, RunHandle } from '../agent-backend'
import type { AgentRunRequest, AgentRunSessionState } from '../agent-runner'
import { integrationInstructionBlock } from '../runtime-instructions'
import type { SessionFolderGate } from '../session-folder-gate'
import { KeptHistory, TurnHistory } from '../kept-history'
import type { ThreadImportRequest, ThreadImportResult } from '../thread-import'
import type { ThreadFile } from '../../../sync/sessions/session-archive-writer'
import { AcpConnection, AcpConnectionClosedError, AcpRequestAbortedError, AcpRequestError, AcpRequestTimeoutError, isLostSession, methodNotFound, type AcpRequestLimits } from './acp-connection'
import { defaultSpawn, stderrSummary, stopChild, sweepLeftoverTemp, type SpawnAgent } from './acp-process'
import { AcpAgentRequests, CANCELLED_PERMISSION } from './acp-agent-requests'
import {
  elicitationRequestSchema,
  readTextFileSchema,
  requestPermissionSchema,
  sessionNotificationSchema,
  sessionUpdateSchema,
  stopMessage,
  type AcpInitializeResult,
  type AcpSessionSetupResult,
  type AcpPermissionRequest,
  type AcpSessionUpdate,
  type AcpStopReason,
  type AcpToolCall,
} from './acp-protocol'
import { AcpTurnNormalizer } from './acp-turn-normalizer'
import { AcpChildCards } from './acp-child-cards'
import { AcpChildWork } from './acp-child-work'
import { parseSessionSetup } from './acp-v2-protocol'
import { AcpAgentReports, catalogKeyOf, modelsOffered, type AcpAgentReport } from './acp-agent-report'
import { readClientTextFile, type ClientFileAccess } from './acp-client-files'
import { applyMode, applyModel, currentMode, currentModel, takeSessionSetting } from './acp-session-config'
import { AcpThreadArchive } from './acp-thread-archive'
import { AcpAgentWork } from './acp-agent-work'
import { ProviderTurnError } from '../turn-failure'
import { AcpTurnHold } from './acp-turn-hold'
import { initializeAgent } from './acp-initialize'
import { AcpBackgroundCommands, type DetachedCommandUpdate } from './acp-background-commands'
import { AcpPrompt, AcpPromptSilentError, AcpSteerOrder } from './acp-prompt'
import { promptWithContext } from './acp-prompt-context'
import type { AcpAgent, AcpAgentLaunch, AcpTurnFailure } from './acp-agent'
import type { AcpAgentLifecycle, ActiveTurn, LiveSession, PromptRun, TurnEnd } from './acp-session-state'
import { AcpThreadPlaces } from './acp-thread-places'
import { buildHandoff, composeHandoffSeed } from '../session-handoff'

const log = createLogger('AcpBackend', 'acp-backend.ts')

type JsonValue = z.core.util.JSONType

export const ACP_IDLE_CLOSE_MS = 10 * 60_000
const REFRESH_TIMEOUT_MS = 60_000
const STARTUP_REQUEST_MS = 90_000
const WAKE_TURN_START_MS = 30_000

export interface AcpBackendOptions {
  agent: AcpAgent & AcpAgentLifecycle
  historyDirectory: string
  spawnAgent?: SpawnAgent
  idleCloseMs?: number
  startupTimeoutMs?: number
  cancelReleaseMs?: number
  indexMessages?: (threadId: string, messages: SessionLoadMessage[]) => void
}

export class AcpBackend extends BaseAgentBackend implements AgentBackend {
  readonly id: AgentId
  readonly permissions: PermissionResponder
  readonly readUsageLimits?: AgentBackend['readUsageLimits']
  readonly resumesInAnotherDirectory = true
  readonly supportsNativeFork = false

  private readonly agent: AcpAgent & AcpAgentLifecycle
  private readonly history: KeptHistory
  private readonly archive: AcpThreadArchive
  private readonly spawnAgent: SpawnAgent
  private readonly idleCloseMs: number
  private readonly startupTimeoutMs: number
  private readonly cancelReleaseMs: number | undefined
  private readonly brokenThreads = new Set<string>()
  private readonly indexMessages: (threadId: string, messages: SessionLoadMessage[]) => void
  private readonly live = new Map<string, LiveSession>()
  private readonly requests: AcpAgentRequests
  private readonly childWork: AcpChildWork
  private readonly turnHold: AcpTurnHold
  private readonly sweptTempRoots = new Set<string>()
  private readonly reports: AcpAgentReports
  private readonly places: AcpThreadPlaces
  private sessionFolders: Pick<SessionFolderGate, 'grantedFolderOf' | 'checkpointTargets'> | null = null
  private readonly refreshing = new Map<string, Promise<void>>()

  constructor(options: AcpBackendOptions) {
    super()
    this.agent = options.agent
    this.id = options.agent.id
    this.readUsageLimits = options.agent.readUsageLimits
    this.history = new KeptHistory(options.historyDirectory)
    this.reports = new AcpAgentReports(options.agent.id, options.historyDirectory)
    this.places = new AcpThreadPlaces(join(options.historyDirectory, `.${options.agent.id}-places.json`))
    this.archive = new AcpThreadArchive(options.agent, this.history, this.places, options.historyDirectory)
    this.spawnAgent = options.spawnAgent ?? defaultSpawn
    this.idleCloseMs = options.idleCloseMs ?? ACP_IDLE_CLOSE_MS
    this.startupTimeoutMs = options.startupTimeoutMs ?? STARTUP_REQUEST_MS
    this.cancelReleaseMs = options.cancelReleaseMs
    this.indexMessages = options.indexMessages ?? indexSessionMessages
    this.requests = new AcpAgentRequests(options.agent, {
      emit: (threadId, event) => this.emit('normalized', threadId, event),
      record: (turn, threadId, event) => this.emitTurnEvent(turn, threadId, event),
      fileAccess: (turn) => this.fileAccess(turn),
    })
    this.permissions = this.requests.responder
    this.childWork = new AcpChildWork(this.requests, {
      onRootUpdate: (live, update) => this.onRootUpdate(live, update),
      record: (turn, threadId, event) => this.emitTurnEvent(turn, threadId, event),
      wake: (live) => this.wakeForAgentWork(live),
      turnForRequest: (live, agentSessionId) => this.turnForRequest(live, agentSessionId),
    })
    this.turnHold = new AcpTurnHold(this.agent, this.requests, this.childWork)
  }

  useSessionFolders(folders: Pick<SessionFolderGate, 'grantedFolderOf' | 'checkpointTargets'>): void {
    this.sessionFolders = folders
  }

  get metadata(): AgentMetadata {
    return this.metadataFor(undefined)
  }

  metadataFor(seat: TurnSeat | undefined): AgentMetadata {
    const report = this.reports.forSeat(seat)
    const { models, defaultModel } = providerModelsFor(this.id)
    const metadata: AgentMetadata = {
      id: this.id,
      label: this.agent.label,
      models,
      defaultModel,
      available: true,
      capabilities: { planMode: true, permissions: true, transport: 'acp', audioInput: report.audioInput || undefined },
    }
    const offered = report.offeredModels()
    if (report.refreshError) metadata.modelsRefreshError = report.refreshError
    if (offered.length === 0) return metadata
    metadata.models = offered.map(({ id, profile }) => ({ id, label: profile.label }))
    metadata.modelProfiles = Object.fromEntries(offered.map(({ id, profile }) => [id, profile]))
    metadata.defaultModel = builtInModelFor(this.id, metadata.modelProfiles)
    metadata.modelsOffered = true
    return metadata
  }

  forgetModels(seat: TurnSeat): void {
    if (this.reports.forget(seat)) this.emit('models-reported')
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
      if (handle.abortController.signal.aborted && error instanceof AcpRequestAbortedError) {
        if (live) return this.endStopped(handle, live, threadId!)
        this.finishRun(handle)
        handle._resolveRun()
        this.emit('exit', threadId, null, 'SIGINT', handle)
        return
      }
      if (live && (error instanceof AcpConnectionClosedError || error instanceof AcpRequestTimeoutError)) this.closeLive(live)
      const needsSignIn = this.agent.isSignInRequired(err)
      if (needsSignIn) {
        this.emit('normalized', threadId, { type: 'error', message: this.agent.signInMessage, isError: true, kind: 'auth' } satisfies NormalizedEvent)
      }
      log.error('acp_run_failed', { provider: this.id, sessionId: handle.sessionId ?? null, error: err.message })
      this.emit('error', threadId, needsSignIn ? new ProviderTurnError(err.message, { class: 'auth' }, { cause: err }) : err, handle)
      this.finishRun(handle)
      handle._rejectRun(err)
    }
  }

  private async run(handle: RunHandle, request: AgentRunRequest, sessionState?: AgentRunSessionState): Promise<void> {
    if (request.conversation?.kind === 'fork') throw new Error(`${this.agent.label} cannot fork a conversation.`)
    if (!this.agent.isBackgroundCommand || !sessionState?.sessionId || request.persistence !== 'session') {
      request = { ...request, tools: request.tools.filter(({ name }) => name !== 'background_wait') }
    }
    const tools = this.runTools(handle, request, sessionState?.sessionId)
    handle.releaseTools = tools?.release
    const live = await this.connectionFor(handle, request, tools, sessionState)
    const threadId = live.threadId!
    if (sessionState && !live.owner) live.owner = { sessionId: sessionState.sessionId, personKey: sessionState.personKey }
    if (handle.abortController.signal.aborted) return this.endStopped(handle, live, threadId)

    this.promoteToActive(handle, threadId)
    const model = request.model || this.metadataFor(request.seat).defaultModel
    this.emit('normalized', threadId, { type: 'session_init', sessionId: threadId, model, skills: [] } satisfies NormalizedEvent)
    live.terminals?.bind(live.agentSessionId!, event => this.emit('normalized', threadId, event))
    if (request.prompt === this.agentWorkPrompt) return this.takeAgentWork(live, threadId, this.newTurn(handle, request, live), request)
    const limits = { signal: handle.abortController.signal, timeoutMs: this.startupTimeoutMs }
    await applyModel(live, request, this.agent.label, limits)
    await applyMode(live, request, limits)
    const turn = this.newTurn(handle, request, live)
    live.turn = turn
    if (request.operation === 'compact') {
      turn.compactionStartedAt = Date.now()
      this.emitTurnEvent(turn, threadId, { type: 'context_compaction', state: 'start', trigger: 'manual', startedAtMs: turn.compactionStartedAt })
    }
    live.agentWork.turnStarted()
    this.finishTurn(live, threadId, turn, request, await this.followPrompt(live, turn, request, tools !== null, sessionState))
  }

  private finishTurn(live: LiveSession, threadId: string, turn: ActiveTurn, request: AgentRunRequest, end: TurnEnd): void {
    const { stopReason, stopped, failure, broken } = end
    if (broken && !stopped) return this.endBroken(live, threadId, turn, request, broken)
    const report = turn.normalizer.failureReport
    if (failure && !failure.usageLimit) {
      turn.history.record({ type: 'error', message: failure.message, isError: true })
    } else if (!stopped) {
      const notice = failure ? report ?? failure.message : report ?? stopMessage(stopReason)
      if (notice) this.emitTurnEvent(turn, threadId, { type: 'error', message: notice, isError: !!failure || !!report })
    }
    this.endCompaction(turn, threadId, stopped || !!failure)
    if (!stopped) this.noteExecutedModel(live, threadId, turn, request)
    this.endTurn(live, threadId, turn, request.persistence, stopReason === 'cancelled')
    this.retireAfterTurn(live, threadId, turn, failure)
    if (stopped) return this.endStopped(turn.handle, live, threadId)
    if (failure?.usageLimit) return this.endLimited(turn.handle, threadId, failure.usageLimit.resetsAt)
    if (failure) throw new ProviderTurnError(failure.message, { class: 'provider_error', ...(failure.code && { code: failure.code }) })
    this.complete(turn.handle, threadId, turn)
  }

  private endBroken(live: LiveSession, threadId: string, turn: ActiveTurn, request: AgentRunRequest, broken: Error): never {
    turn.history.record({ type: 'error', message: broken.message, isError: true })
    this.endCompaction(turn, threadId, true)
    this.endTurn(live, threadId, turn, request.persistence, true)
    if (broken instanceof AcpConnectionClosedError) this.closeLive(live)
    throw broken
  }

  private endCompaction(turn: ActiveTurn, threadId: string, failed: boolean): void {
    const startedAt = turn.compactionStartedAt
    if (startedAt === undefined) return
    const completedAtMs = Date.now()
    this.emitTurnEvent(turn, threadId, { type: 'context_compaction', state: 'stop', trigger: 'manual', completedAtMs, durationMs: completedAtMs - startedAt, ...(failed && { failed: true }) })
  }

  private noteExecutedModel(live: LiveSession, threadId: string, turn: ActiveTurn, request: AgentRunRequest): void {
    const executed = live.agentSessionId ? this.agent.executedModel?.(request, live.agentSessionId) : undefined
    if (!executed) return
    turn.handle.executedModel = executed
    const fromModel = request.model || this.metadataFor(request.seat).defaultModel
    const toModel = live.report.catalogModelOf(executed)
    if (toModel !== fromModel) this.emit('normalized', threadId, { type: 'model_rerouted', fromModel, toModel } satisfies NormalizedEvent)
  }

  private retireAfterTurn(live: LiveSession, threadId: string, turn: ActiveTurn, failure: AcpTurnFailure | null): void {
    if (failure?.sessionBroken) {
      if (live.place) this.places.forget(threadId, live.place)
      else this.brokenThreads.add(threadId)
      this.closeLive(live, `${this.agent.label} can no longer use this native session.`)
    } else if (turn.prompt.cancelIgnored) {
      this.closeLive(live, `${this.agent.label} did not stop the turn, so Solus restarted it.`)
    }
  }

  private silenceFailure(): AcpTurnFailure {
    const minutes = Math.max(1, Math.round((this.agent.promptInactivityMs ?? 0) / 60_000))
    return {
      message: `${this.agent.label} sent nothing for ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}, so Solus stopped the turn and restarted the agent. Send a message to continue.`,
      code: 'PROMPT_SILENT',
      usageLimit: null,
    }
  }

  private async awaitReply(live: LiveSession, turn: ActiveTurn): Promise<AcpStopReason | 'silent'> {
    try {
      return await turn.prompt.follow()
    } catch (error) {
      if (!(error instanceof AcpPromptSilentError)) throw error
      log.warn('acp_prompt_silent', { provider: this.id, sessionId: turn.handle.sessionId ?? null, threadId: live.threadId, silentMs: error.silentMs })
      return 'silent'
    } finally {
      if (live.threadId && !live.v2) this.permissions.clearPendingForSession(live.threadId)
    }
  }

  private async followPrompt(live: LiveSession, turn: ActiveTurn, request: AgentRunRequest, hasTools: boolean, sessionState?: AgentRunSessionState): Promise<TurnEnd> {
    const threadId = live.threadId!
    const signal = turn.handle.abortController.signal
    const checkpoint = request.persistence === 'session' && sessionState
      ? { sessionId: sessionState.sessionId, workTree: request.cwd, folders: () => this.sessionFolders?.checkpointTargets(sessionState.sessionId) ?? [] }
      : null
    const run: PromptRun = { outcome: this.agent.watchTurnOutcome?.(request, live.agentSessionId!), retired: undefined, capture: false }
    try {
      let stopReason: AcpStopReason = 'end_turn'
      let broken: Error | null = null
      try {
        stopReason = await turn.normalizer.followChildTranscripts(
          signal,
          () => this.promptTurn(live, turn, request, hasTools, checkpoint, run),
          (event) => this.emitChildEvent(turn, threadId, event),
        )
      } catch (error) {
        if (!run.capture) throw error
        broken = error instanceof Error ? error : new Error(String(error))
      }
      const stopped = stopReason === 'cancelled' || signal.aborted
      const failure = stopped || broken ? null : this.outcomeOf(run, stopReason)
      if (checkpoint && run.capture && !failure && stopReason !== 'refusal') {
        await this.captureCheckpoint(checkpoint, threadId, request, sessionState, stopped || !!broken)
      }
      return { stopReason, stopped, failure, broken }
    } finally {
      if (checkpoint) discardTurnCheckpoint(checkpoint.sessionId)
    }
  }

  private async promptTurn(live: LiveSession, turn: ActiveTurn, request: AgentRunRequest, hasTools: boolean, checkpoint: CheckpointTarget | null, run: PromptRun): Promise<AcpStopReason> {
    const signal = turn.handle.abortController.signal
    if (live.waitForMcp) await live.waitForMcp(signal)
    if (signal.aborted) return 'cancelled'
    live.waitForMcp = undefined
    if (checkpoint) await beginTurnCheckpoint(checkpoint)
    if (signal.aborted) return 'cancelled'
    run.capture = true
    turn.prompt.send(promptWithContext(live, turn, request, hasTools), request.imageAttachments, { attachments: request.fileAttachments, capabilities: live.promptCapabilities, model: currentModel(live) ?? (request.model || this.metadataFor(request.seat).defaultModel) })
    const reason = await this.continueOnce(live, turn, run, await this.awaitReply(live, turn))
    if (reason === 'silent') {
      run.retired = run.outcome?.retired ? run.outcome.retired() : run.outcome?.('end_turn') ?? null
      this.closeLive(live, `${this.agent.label} stopped answering, so Solus restarted it.`)
      return 'end_turn'
    }
    if (live.v2) return reason === 'end_turn' && request.persistence === 'session' && turn.childCards?.isWorking ? this.turnHold.follow(live, turn, request) : reason
    return reason === 'end_turn' && request.persistence === 'session' ? this.turnHold.afterPrompt(live, turn, request, run) : reason
  }

  private async continueOnce(live: LiveSession, turn: ActiveTurn, run: PromptRun, reason: AcpStopReason | 'silent'): Promise<AcpStopReason | 'silent'> {
    const outcome = run.outcome
    if (reason !== 'end_turn' || turn.handle.abortController.signal.aborted || !outcome?.continued) return reason
    const continueWith = outcome(reason)?.continueWith
    if (!continueWith) return reason
    run.outcome = outcome.continued()
    log.info('acp_turn_continued', { provider: this.id, sessionId: turn.handle.sessionId ?? null, threadId: live.threadId })
    turn.prompt.progress()
    turn.prompt.send(continueWith, undefined)
    return this.awaitReply(live, turn)
  }

  private outcomeOf(run: PromptRun, stopReason: AcpStopReason): AcpTurnFailure | null {
    if (run.retired === undefined) return run.outcome?.(stopReason) ?? null
    return run.retired === 'completed' ? null : run.retired ?? this.silenceFailure()
  }

  private async captureCheckpoint(checkpoint: CheckpointTarget, threadId: string, request: AgentRunRequest, sessionState: AgentRunSessionState | undefined, partial: boolean): Promise<void> {
    try {
      const changedFiles = await endTurnCheckpoint(checkpoint, {
        partial,
        userMessagePreview: request.prompt.slice(0, 80),
        traceId: sessionState?.turnTraceId,
      })
      if (changedFiles) this.emit('normalized', threadId, { type: 'session_changed_files_updated', paths: changedFiles } satisfies NormalizedEvent)
    } catch (error) {
      log.warn('acp_turn_checkpoint_failed', { provider: this.id, threadId, error: error instanceof Error ? error.message : String(error) })
    }
  }

  private newTurn(handle: RunHandle, request: AgentRunRequest, live: LiveSession): ActiveTurn {
    const handoffFiles = live.handoffFiles
    live.handoffFiles = []
    const normalizer = new AcpTurnNormalizer(this.agent.nameTool, this.agent.stepsTool ?? null, {
      planTool: request.permissionMode === 'plan' ? this.agent.planTool ?? null : null,
      childCalls: this.agent.childCalls?.(request, live.agentSessionId!) ?? null,
      failureNotice: this.agent.failureNotice ?? null,
    })
    const v2 = live.v2
    const turn: ActiveTurn = {
      handle,
      permissionMode: request.permissionMode,
      unattended: request.unattended === true,
      cwd: resolve(resolveHomePath(request.cwd)),
      readableRoots: [request.cwd, ...(request.additionalDirectories ?? [])].map((root) => resolve(resolveHomePath(root))),
      readableFiles: [...splitPromptFiles(request.prompt).paths, ...(request.fileAttachments ?? []).map((file) => file.path)].map((path) => resolve(resolveHomePath(path))).concat(handoffFiles),
      nativeAuto: request.permissionMode === 'auto' && currentMode(live) === 'auto',
      activityAt: 0,
      toolsByName: new Map(enabledAgentTools(request.tools).map((tool) => [tool.name, tool])),
      normalizer,
      childCards: v2 && new AcpChildCards(v2.children, normalizer, this.agent.nameTool, this.id),
      history: new TurnHistory(request.prompt),
      prompt: new AcpPrompt(live.connection, live.agentSessionId!, handle.abortController.signal, () => live.turn?.handle === handle, {
        v2: !!live.terminals,
        inactivityMs: this.agent.promptInactivityMs,
        cancelReleaseMs: this.cancelReleaseMs,
        opensWithoutPrompt: request.prompt === this.agentWorkPrompt,
        isPaused: () => this.requests.hasPending(live.threadId) || turn.normalizer.hasOpenTools(turn.releasedCommands),
      }),
      steers: new AcpSteerOrder(this.agent.steersAfterReply === true),
      releasedCommands: new Set(),
      rewaitedCommands: new Set(),
    }
    return turn
  }

  // ACP owns its terminals in a dedicated process and has no per-command stop.
  releaseIdleCommands(sessionId: string, personKey: string | null): void {
    for (const live of this.live.values()) {
      if (live.owner?.sessionId !== sessionId || (personKey !== null && live.owner.personKey !== personKey)) continue
      if (live.turn || live.agentWork.isWaiting || live.daemons.size || live.terminals?.hasOtherWork) continue
      if (live.commands.hasDetached || live.terminals?.hasCommands) this.closeLive(live)
    }
  }

  hasBackgroundTasks(threadId: string): boolean {
    return this.live.get(threadId)?.terminals?.hasCommands ?? false
  }

  backgroundCommandsForWait(threadId: string): Array<{ id: string; command: string }> | undefined {
    const live = this.live.get(threadId)
    if (!live?.turn || !this.agent.isBackgroundCommand || live.turn.handle.abortController.signal.aborted) return undefined
    return live.commands.waitable(live.turn).slice(0, 20)
  }

  setBackgroundCommandWaiting(threadId: string, taskId: string, waiting: boolean): string | null {
    const live = this.live.get(threadId)
    const turn = live?.turn
    if (!live || !turn || turn.handle.abortController.signal.aborted) return null
    const waitable = new Set(live.commands.waitable(turn).map(({ id }) => id))
    if (!waitable.size) return null
    const commandId = waitable.has(taskId) ? taskId : live.place && live.agentSessionId && this.agent.commandOfTask?.(live.place, live.agentSessionId, taskId)
    if (!commandId || !waitable.has(commandId)) return null
    live.commands.setWaiting(turn, commandId, waiting)
    return commandId
  }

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

  get agentWorkPrompt(): string {
    return `${this.agent.label} continued work it started earlier.`
  }

  private async takeAgentWork(live: LiveSession, threadId: string, turn: ActiveTurn, request: AgentRunRequest): Promise<void> {
    const signal = turn.handle.abortController.signal
    live.turn = turn
    live.agentWork.turnStarted()
    for (const update of live.agentWork.take()) this.pushTurnUpdate(live, turn, threadId, update)
    this.childWork.takeHeld(live)
    let failure: AcpTurnFailure | null = null
    let broken: Error | null = null
    let stopReason: AcpStopReason = 'end_turn'
    try {
      stopReason = await turn.normalizer.followChildTranscripts(signal, async () => {
        const followed = await this.turnHold.follow(live, turn, request, () => turn.prompt.hasSent)
        if (followed === 'cancelled' || !turn.prompt.hasSent) return followed
        const reason = await this.awaitReply(live, turn)
        if (reason !== 'silent') return reason === 'end_turn' && turn.childCards?.isWorking ? this.turnHold.follow(live, turn, request) : reason
        failure = this.silenceFailure()
        this.closeLive(live, `${this.agent.label} stopped answering, so Solus restarted it.`)
        return 'end_turn'
      }, (event) => this.emitChildEvent(turn, threadId, event))
    } catch (error) {
      broken = error instanceof Error ? error : new Error(String(error))
    }
    this.finishTurn(live, threadId, turn, request, { stopReason, stopped: stopReason === 'cancelled' || signal.aborted, failure, broken })
  }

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
      approve: async () => true,
      deferProxy: this.useDeferProxy(request),
    }, sessionId)
  }

  private async connectionFor(handle: RunHandle, request: AgentRunRequest, tools: RunToolAccess | null, sessionState?: AgentRunSessionState): Promise<LiveSession> {
    const conversation = request.conversation ?? { kind: 'start' }
    const resumeId = conversation.kind === 'resume' ? conversation.threadId : null
    const launch = await this.agent.launch(request)
    let live = resumeId ? this.live.get(resumeId) : undefined
    if (live?.turn) throw new Error('This session already has a running turn.')
    const toolsKey = tools ? listedToolNamesKey(enabledAgentTools(request.tools), this.useDeferProxy(request)) : ''
    const sessionChanged = request.prompt !== this.agentWorkPrompt && (live?.workspaceKey !== launch.workspaceKey || live?.toolsKey !== toolsKey)
    if (live && (sessionChanged || live.key !== launch.connectionKey || live.connection.isClosed)) {
      this.closeLive(live)
      live = undefined
    }
    if (!live) {
      sessionState?.reportStartupPhase?.(resumeId ? 'resuming' : 'starting')
      live = await this.open(request, launch, resumeId, sessionState?.sessionId, tools, toolsKey, { signal: handle.abortController.signal, timeoutMs: this.startupTimeoutMs })
    } else {
      trackAgentProcess(live.child, this.id, handle.sessionId)
    }
    this.clearIdle(live)
    return live
  }

  private endTurn(live: LiveSession, threadId: string, turn: ActiveTurn, persistence: AgentRunRequest['persistence'], cancelled = false): void {
    if (live.v2) this.childWork.endTurn(live, live.v2, turn, threadId, cancelled)
    for (const event of turn.normalizer.finish()) this.emitTurnEvent(turn, threadId, event)
    for (const text of turn.steers.drain()) turn.history.record({ type: 'user_message', text })
    live.turn = null
    turn.handle.toolCallCount = turn.normalizer.summary.toolCallCount + (turn.childCards?.toolCallCount ?? 0)
    if (persistence === 'session') {
      if (cancelled || live.connection.isClosed || turn.handle.abortController.signal.aborted) turn.releasedCommands.clear()
      this.history.append(threadId, live.commands.detach(turn.normalizer, turn.history, turn.releasedCommands))
      this.indexTurn(threadId)
      if (!live.connection.isClosed) this.armIdle(live)
    } else {
      this.closeLive(live)
    }
  }

  private indexTurn(threadId: string): void {
    try {
      this.indexMessages(threadId, this.history.load(threadId))
    } catch (error) {
      log.warn('acp_message_index_failed', { provider: this.id, threadId, error: error instanceof Error ? error.message : String(error) })
    }
  }

  private complete(handle: RunHandle, threadId: string, turn: ActiveTurn): void {
    const coverage = turn.prompt.usageCoverage
    if (coverage.reports > 0 && coverage.reports < coverage.owed) log.info('acp_turn_usage_partial', { provider: this.id, sessionId: handle.sessionId ?? null, threadId, ...coverage })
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

  private endStopped(handle: RunHandle, live: LiveSession, threadId: string): void {
    if (live.turn?.handle === handle) live.turn = null
    this.armIdle(live)
    this.finishRun(handle)
    handle._resolveRun()
    this.emit('exit', threadId, null, 'SIGINT', handle)
  }

  private async open(request: AgentRunRequest, launch: AcpAgentLaunch, resumeId: string | null, solusSessionId: string | undefined, tools: RunToolAccess | null, toolsKey: string, limits: AcpRequestLimits): Promise<LiveSession> {
    const cwd = resolveHomePath(request.cwd)
    const live = this.spawnLive(launch, cwd, this.reports.forSeat(request.seat))
    trackAgentProcess(live.child, this.id, request.persistence === 'session' ? solusSessionId : undefined)
    try {
      const initialize = await this.initialize(live, launch, limits)
      const mcpServers: JsonValue[] = tools && (this.agent.acceptsHttpMcp?.(initialize.parsed) ?? initialize.parsed.agentCapabilities?.mcpCapabilities?.http === true)
        ? [{ type: 'http', name: this.agent.mcpServerName, url: tools.url, headers: [{ name: 'Authorization', value: tools.authorization }] }]
        : []
      live.acceptsTools = mcpServers.length > 0
      live.toolsKey = toolsKey
      const systemPrompt = [request.systemPrompt, integrationInstructionBlock(request.integrationInstructions ?? [])].filter(Boolean).join('\n\n') || undefined
      const agentSessionId = resumeId
        ? await this.continueSession(live, initialize, launch, resumeId, request, cwd, mcpServers, systemPrompt, limits)
        : await this.newSession(live, initialize.raw, cwd, mcpServers, systemPrompt, limits)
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

  private spawnLive(launch: AcpAgentLaunch, cwd: string, report: AcpAgentReport): LiveSession {
    if (launch.tempRoot) sweepLeftoverTemp(launch.tempRoot, this.sweptTempRoots)
    const startedAt = Date.now()
    const waitForMcp = launch.waitForMcp
    const disconnected = waitForMcp ? new AbortController() : undefined
    const child: ChildProcess = this.spawnAgent(launch.file, launch.args, { cwd: resolveHomePath(cwd), env: launch.env })
    const live: LiveSession = {
      key: launch.connectionKey, workspaceKey: launch.workspaceKey, place: launch.place, threadId: null, agentSessionId: null, child, connection: null!, v2: null,
      configOptions: [], modes: null, promptCapabilities: undefined, report, handoffFiles: [], steersWithPrompt: false, turn: null, idleTimer: null,
      waitForMcp: waitForMcp && disconnected && ((signal) => waitForMcp(startedAt, AbortSignal.any([signal, disconnected.signal]))),
      toolsKey: '', acceptsTools: false, announcedIntegrations: new Set(), isOpen: false, agentWork: new AcpAgentWork(), heldSteps: [], daemons: new Set(),
      commands: new AcpBackgroundCommands(this.agent.isBackgroundCommand, this.agent.outlivesPrompt?.bind(this.agent)),
    }
    live.connection = new AcpConnection({ stdin: child.stdin!, stdout: child.stdout!, stderr: child.stderr }, {
      onNotification: (method, params) => this.onNotification(live, method, params),
      onRequest: (method, params, withdrawn) => this.onAgentRequest(live, method, params, withdrawn),
      onStderrLine: (line) => {
        log.debug('acp_agent_stderr', { provider: this.id, line: line.slice(0, 500) })
        if (!this.agent.isRuntimeFailure?.(line)) return
        log.warn('acp_runtime_failed', { provider: this.id, threadId: live.threadId })
        this.closeLive(live, `${this.agent.label} lost its local agent. Send a message to continue in a new agent process.`)
      },
      onClose: (error) => {
        if (live.terminals) live.turn?.prompt.disconnected(error)
        disconnected?.abort()
        this.onClosed(live)
      },
    })
    child.once('error', (error) => live.connection.close(`The ${this.agent.label} agent could not start: ${error.message}`))
    child.once('exit', (code, signal) => live.connection.close(`The ${this.agent.label} agent exited (${signal ?? `code ${code}`}).${stderrSummary(live.connection.recentStderr)}`))
    return live
  }

  private async initialize(live: LiveSession, launch: AcpAgentLaunch, limits: AcpRequestLimits = {}): ReturnType<typeof initializeAgent> {
    const initialize = await initializeAgent(this.agent, live, launch, limits)
    if (live.terminals) live.v2 = this.childWork.sessionFor(live)
    return initialize
  }

  private async newSession(live: LiveSession, initializeResult: JsonValue | undefined, cwd: string, mcpServers: JsonValue[], systemPrompt: string | undefined, limits: AcpRequestLimits = {}): Promise<string> {
    const meta = this.agent.sessionMeta(initializeResult, systemPrompt)
    const setup = parseSessionSetup(await live.connection.request('session/new', meta === undefined ? { cwd, mcpServers } : { cwd, mcpServers, _meta: meta }, limits), live.v2 !== null)
    if (!setup.sessionId) throw new Error(`${this.agent.label} started a session without an id.`)
    this.takeSetup(live, setup)
    live.v2?.open(setup.sessionId)
    return setup.sessionId
  }

  private async continueSession(live: LiveSession, initialize: { raw: JsonValue | undefined; parsed: AcpInitializeResult }, launch: AcpAgentLaunch, threadId: string, request: AgentRunRequest, cwd: string, mcpServers: JsonValue[], systemPrompt: string | undefined, limits: AcpRequestLimits): Promise<string> {
    const recorded = launch.place ? this.places.agentSession(threadId, launch.place) : undefined
    const broken = launch.place ? this.places.isForgotten(threadId, launch.place) : this.brokenThreads.has(threadId)
    if (!broken && (recorded || !launch.place || this.agent.hasThread?.(launch.place, threadId) !== false)) {
      try {
        return await this.resumeSession(live, initialize.parsed, recorded ?? threadId, cwd, mcpServers, limits)
      } catch (error) {
        if (!recorded || !(error instanceof AcpRequestError) || !(this.agent.isLostSession ?? isLostSession)(error)) throw error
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
    const agentSessionId = await this.newSession(live, initialize.raw, cwd, mcpServers, [systemPrompt, seed].filter(Boolean).join('\n\n'), limits)
    live.handoffFiles = handoff.transcriptFilePath ? [handoff.transcriptFilePath] : []
    this.brokenThreads.delete(threadId)
    return agentSessionId
  }

  private async resumeSession(live: LiveSession, { agentCapabilities: capabilities }: AcpInitializeResult, threadId: string, cwd: string, mcpServers: JsonValue[], limits: AcpRequestLimits): Promise<string> {
    const method = capabilities?.sessionCapabilities?.resume ? 'session/resume' : capabilities?.loadSession ? 'session/load' : null
    if (!method) throw new Error(`${this.agent.label} cannot continue a saved session.`)
    live.v2?.open(threadId)
    const setup = parseSessionSetup(await live.connection.request(method, { sessionId: threadId, cwd, mcpServers }, limits), live.v2 !== null)
    this.takeSetup(live, setup)
    return threadId
  }

  refreshModels(seat?: TurnSeat): Promise<void> {
    const key = catalogKeyOf(seat)
    let running = this.refreshing.get(key)
    if (!running) {
      running = this.readOfferedModels(seat).finally(() => { this.refreshing.delete(key) })
      this.refreshing.set(key, running)
    }
    return running
  }

  private async readOfferedModels(seat: TurnSeat | undefined): Promise<void> {
    const report = this.reports.forSeat(seat)
    const launch = await this.agent.launch({ seat })
    const memberHome = launch.place && seat?.launch?.user ? seat.launch.env.HOME : undefined
    const cwd = memberHome ?? (launch.place ? await mkdtemp(join(tmpdir(), 'solus-acp-probe-')) : homedir())
    const disposable = cwd !== memberHome && cwd !== homedir()
    const live = this.spawnLive(launch, cwd, report)
    let agentSessionId: string | null = null
    const timer = setTimeout(() => live.connection.close(`${this.agent.label} did not report its models within ${REFRESH_TIMEOUT_MS / 1000} seconds.`), REFRESH_TIMEOUT_MS)
    timer.unref?.()
    try {
      const initialize = await this.initialize(live, launch)
      agentSessionId = await this.newSession(live, initialize.raw, cwd, [], undefined)
      log.info('acp_models_refreshed', { provider: this.id, models: report.offeredModels().length })
    } catch (error) {
      if (report.refreshFailed(error instanceof Error ? error.message : String(error))) this.emit('models-reported')
      throw error
    } finally {
      clearTimeout(timer)
      await this.removeProbe(live, launch, agentSessionId, cwd, disposable)
    }
  }

  private async removeProbe(live: LiveSession, launch: AcpAgentLaunch, agentSessionId: string | null, cwd: string, disposable: boolean): Promise<void> {
    this.closeLive(live)
    if (live.child.exitCode === null && live.child.signalCode === null) await once(live.child, 'exit', { signal: AbortSignal.timeout(5_000) }).catch(() => {})
    if (agentSessionId && launch.place) await this.agent.removeProbeSession?.(launch.place, agentSessionId, cwd).catch(() => false)
    if (disposable) await rm(cwd, { recursive: true, force: true }).catch(() => {})
  }

  private takeSetup(live: LiveSession, setup: AcpSessionSetupResult): void {
    live.configOptions = setup.configOptions ?? []
    live.modes = setup.modes ?? null
    if (live.report.keepModels(modelsOffered(setup), live.promptCapabilities?.audio === true)) this.emit('models-reported')
  }

  private emitChildEvent(turn: ActiveTurn, threadId: string, event: NormalizedEvent): void {
    turn.activityAt = Date.now()
    this.emitTurnEvent(turn, threadId, event)
  }

  private emitTurnEvent(turn: ActiveTurn, threadId: string, event: NormalizedEvent): void {
    turn.history.record(event)
    this.emit('normalized', threadId, event)
  }

  private takeTerminalState(live: LiveSession, { sessionId, update }: z.infer<typeof sessionNotificationSchema>): boolean {
    if (update.sessionUpdate !== 'state_update' && update.sessionUpdate !== 'terminal_update') return false
    const event = live.terminals?.receive(sessionId, update)
    if (event?.sessionUpdate === 'state_update') live.turn?.prompt.state(event.state, event.stopReason)
    if (event && !live.turn && !live.terminals?.pending) this.armIdle(live)
    return true
  }

  private onNotification(live: LiveSession, method: string, params: JsonValue | undefined): void {
    if (method !== 'session/update') return
    const notification = sessionNotificationSchema.safeParse(params)
    if (!notification.success) return
    if (live.v2) {
      this.takeTerminalState(live, notification.data)
      return live.v2.receive(params)
    }
    const update = sessionUpdateSchema.safeParse(notification.data.update)
    if (!update.success) return
    if (takeSessionSetting(live, update.data) || notification.data.sessionId !== live.agentSessionId) return
    this.onRootUpdate(live, update.data)
  }

  private onRootUpdate(live: LiveSession, event: AcpSessionUpdate): void {
    if (live.v2 && takeSessionSetting(live, event)) return
    const turn = live.turn
    const threadId = live.threadId
    if (!threadId) return
    live.agentWork.note(event)
    const isTool = event.sessionUpdate === 'tool_call' || event.sessionUpdate === 'tool_call_update'
    if (isTool && this.routeToolUpdate(live, threadId, event)) return
    if (!turn) {
      if (live.isOpen && live.agentWork.hold(event)) this.emit('background-task-completed', threadId, this.agentWorkPrompt, 'background-command')
      return
    }
    live.agentWork.lastUpdateAt = Date.now()
    turn.prompt.progress()
    this.pushTurnUpdate(live, turn, threadId, event)
    if (isTool) live.commands.changed()
  }

  private pushTurnUpdate(live: LiveSession, turn: ActiveTurn, threadId: string, update: AcpSessionUpdate): void {
    if (update.sessionUpdate === 'tool_call_update' && turn.childCards?.coversLaunch(live.agentSessionId!, update)) return
    for (const text of turn.steers.observe(update)) turn.history.record({ type: 'user_message', text })
    for (const normalized of turn.normalizer.push(update)) this.emitTurnEvent(turn, threadId, normalized)
  }

  private routeToolUpdate(live: LiveSession, threadId: string, call: AcpToolCall): boolean {
    const ended = call.status === 'completed' || call.status === 'failed'
    if (ended && live.daemons.delete(call.toolCallId)) {
      if (!live.turn) this.armIdle(live)
    } else if (!ended && this.agent.startsDaemon?.(call)) {
      live.daemons.add(call.toolCallId)
    }
    const released = live.commands.update(call)
    if (!released) return false
    this.emitDetachedCommand(threadId, released)
    if (released.finished && !live.turn) {
      this.armIdle(live)
      this.wakeForAgentWork(live)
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

  private async onAgentRequest(live: LiveSession, method: string, params: JsonValue | undefined, withdrawn: AbortSignal): Promise<JsonValue> {
    if (method === 'session/request_permission') return live.v2 ? this.childWork.permission(live, live.v2, params, withdrawn) : this.answerPermission(live, requestPermissionSchema.parse(params), withdrawn)
    if (method === 'fs/read_text_file') return this.readTextFile(live, readTextFileSchema.parse(params))
    if (method === 'elicitation/create') return this.answerForm(live, params, withdrawn)
    throw methodNotFound(method)
  }

  private wakeForAgentWork(live: LiveSession): void {
    if (live.agentWork.wake()) this.emit('background-task-completed', live.threadId, this.agentWorkPrompt, 'background-command')
  }

  private async turnForRequest(live: LiveSession, agentSessionId: string): Promise<ActiveTurn | null> {
    const threadId = live.threadId
    const session = live.v2 ? live.v2.sessionFor(agentSessionId) : agentSessionId === live.agentSessionId ? 'root' : null
    if (!threadId || !session || (session !== 'root' && !live.turn && !live.v2?.foreground.isActive)) return null
    if (!live.turn && live.isOpen && !live.connection.isClosed) {
      this.wakeForAgentWork(live)
      await live.agentWork.whenTurnStarts(WAKE_TURN_START_MS)
    }
    const turn = live.turn
    if (!turn) return null
    turn.prompt.progress()
    for (const text of turn.steers.requested()) turn.history.record({ type: 'user_message', text })
    return turn
  }

  private async answerPermission(live: LiveSession, request: AcpPermissionRequest, withdrawn: AbortSignal): Promise<JsonValue> {
    const turn = await this.turnForRequest(live, request.sessionId)
    return turn && live.threadId ? this.requests.permission(turn, live.threadId, request, { withdrawn }) : CANCELLED_PERMISSION
  }

  private async answerForm(live: LiveSession, params: JsonValue | undefined, withdrawn: AbortSignal): Promise<JsonValue> {
    const request = elicitationRequestSchema.safeParse(params)
    const turn = request.success ? await this.turnForRequest(live, request.data.sessionId) : null
    return turn && live.threadId ? this.requests.form(turn, live.threadId, params, withdrawn) : { action: 'cancel' }
  }

  private fileAccess(turn: ActiveTurn): ClientFileAccess {
    const sessionId = turn.handle.sessionId
    return {
      cwd: resolveHomePath(turn.cwd),
      roots: turn.readableRoots,
      files: turn.readableFiles,
      isGranted: (path) => !!sessionId && (this.sessionFolders?.grantedFolderOf(sessionId, path) ?? null) !== null,
    }
  }

  private async readTextFile(live: LiveSession, request: z.infer<typeof readTextFileSchema>): Promise<JsonValue> {
    const turn = await this.turnForRequest(live, request.sessionId)
    if (!turn) throw new AcpRequestError('fs/read_text_file', -32602, `The file ${request.path} is outside the session folders.`)
    const content = await readClientTextFile(request, this.fileAccess(turn))
    if (this.agent.isClientRead && live.threadId) {
      for (const event of turn.normalizer.completeServedRead(request.path, this.agent.isClientRead, turn.cwd)) this.emitTurnEvent(turn, live.threadId, event)
    }
    return { content }
  }

  private onClosed(live: LiveSession): void {
    this.clearIdle(live)
    live.terminals?.close()
    live.commands.changed()
    if (live.threadId && this.live.get(live.threadId) === live) this.live.delete(live.threadId)
    if (live.threadId) {
      this.permissions.clearPendingForSession(live.threadId)
      for (const command of live.commands.failDetached()) this.emitDetachedCommand(live.threadId, command)
    }
  }

  private closeLive(live: LiveSession, reason = 'Solus closed the connection.'): void {
    live.connection.close(reason)
    stopChild(live.child)
  }

  private armIdle(live: LiveSession): void {
    this.clearIdle(live)
    live.idleTimer = setTimeout(() => {
      if (!live.turn && live.daemons.size === 0 && !live.commands.hasDetached && !live.terminals?.pending) this.closeLive(live)
    }, this.idleCloseMs)
    live.idleTimer.unref?.()
  }

  private clearIdle(live: LiveSession): void {
    if (live.idleTimer) clearTimeout(live.idleTimer)
    live.idleTimer = null
  }

  async steerSession(threadId: string, options: Pick<PromptOptions, 'prompt' | 'imageAttachments'> & Pick<AgentRunRequest, 'fileAttachments'> & { confirmReceipt?: boolean }): Promise<RunHandle | null> {
    const live = this.live.get(threadId)
    const turn = live?.turn
    if (!live || !turn?.prompt.canSteer || !live.steersWithPrompt) return null
    if (options.confirmReceipt && !await turn.prompt.join(options.prompt)) {
      log.info('acp_steer_not_received', { provider: this.id, sessionId: turn.handle.sessionId ?? null, threadId })
      // A turn that ends with an error does not start the queue. Once it is over, the caller starts a new turn instead.
      if (live.connection.isClosed) await turn.handle.runPromise.catch(() => {})
      return null
    }
    if (!turn.steers.hold(options.prompt)) turn.history.record({ type: 'user_message', text: options.prompt })
    for (const path of [...splitPromptFiles(options.prompt).paths, ...(options.fileAttachments ?? []).map((file) => file.path)]) turn.readableFiles.push(resolve(resolveHomePath(path)))
    if (!options.confirmReceipt) turn.prompt.send(options.prompt, options.imageAttachments, { attachments: options.fileAttachments, capabilities: live.promptCapabilities, model: currentModel(live) })
    log.info('acp_steer_sent', { provider: this.id, sessionId: turn.handle.sessionId ?? null, threadId })
    return turn.handle
  }

  keepHostEvent(threadId: string, event: NormalizedEvent): void {
    if (event.type !== 'agent_conversation_update') return
    this.live.get(threadId)?.turn?.history.record(event)
  }

  threadFiles(threadId: string): Promise<ThreadFile[]> {
    return this.archive.threadFiles(threadId)
  }

  importThread(request: ThreadImportRequest): Promise<ThreadImportResult> {
    return this.archive.importThread(request)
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
    const report = this.reports.forSeat(seat)
    return report.commands.length > 0 ? { ...commands, builtin: report.commands } : commands
  }

  async refreshPluginCommands(): Promise<void> {}

  shutdown(): void {
    for (const live of this.live.values()) this.closeLive(live)
  }

  protected override _errorMessage(exitCode: number | null): string {
    return `${this.agent.label} stopped${exitCode === null ? '' : ` with exit code ${exitCode}`}.`
  }
}
