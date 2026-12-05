import { routeClaudeTaskReplies } from './claude-subagent-protocol'
import type { PermissionMode } from '@solus/contracts/types'
import { isPermissionModeAbove } from '@solus/contracts/policy'
import { hostPolicies } from '../../../host/policy/host-policy-store'
import { privateProviderInstances } from '../../seats/provider-instances'
import { providerHistoryInstanceId, type ProviderRuntime } from '../../seats/provider-runtime'
import { captureActingScope } from '../../../connection-credentials/acting-scope'
import { historyFileRevision, ProviderHistoryPages } from '../history-page-cache'
import { claudeForkHistoryPath, withClaudeForkedSkills } from './claude-forked-skills'
import { loadClaudeFirstTurn, loadClaudeHistoryPage } from './claude-history-page'
import { createInterface } from 'node:readline'
import { open, readdir, stat as fsStat } from 'node:fs/promises'
import { createReadStream, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { ModelInfo, Options, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { ClaudeAgent, claudeConfigDir, type ClaudeSeat } from './claude-agent'
import { reportedModelEffort, unlistedClaudeModelProfiles } from './claude-models'
import type { TurnSeat } from '../../seats/seat-manager'
import { TurnInputChannel } from './claude-turn-input'
import { bindRunTools } from '../tools/agent-tool-endpoint'
import { enabledAgentTools, type AgentTool } from '../tools/agent-tool'
import { PermissionManager } from './claude-permissions'
import { BaseAgentBackend } from '../base-backend'
import { encodePathAsFolder } from '../utils'
import { loadAllAnnotations } from '../../../plans/annotations'
import { ANY_ORGANIZATION } from '../../../admission/principal'
import {
  isPlanIndexComplete,
  listIndexedPlans,
  loadIndexedPlanContent,
  replaceIndexedPlansForProvider,
  type IndexedPlanInput,
} from '../../../plans/plan-index'
import { activeThreadOf } from '../../../data/sessions/session-lineage'
import { createLogger } from '../../../logger'
import { recordOtelDuration } from '../../../otel'
import { resolveHomePath } from '../../../platform/paths'
import { listTaskFolders } from '../../../git/task-folder-store'
import { beginTurnCheckpoint, endTurnCheckpoint } from '../../../git/turn-checkpoints'
import { sameHostPath } from '@solus/contracts/host-path'
import type { AgentBackend, ProviderPageRequest, RunHandle } from '../agent-backend'
import type { ThreadFile } from '../../../sync/sessions/session-archive-writer'
import type { ThreadImportRequest, ThreadImportResult } from '../thread-import'
import { importClaudeThread } from './claude-thread-import'
import type { AgentRunRequest, AgentRunSessionState } from '../agent-runner'
import type { SessionFolderGate } from '../session-folder-gate'
import { MODEL_PROFILES, SOLUS_WORKTREE_ENCODED_MARKER, providerModelsFor } from '@solus/contracts/types'
import type {
  AgentId,
  ModelProfile,
  AgentMetadata,
  AgentSlashCommand,
  AgentUsageLimits,
  IpcContext,
  NormalizedEvent,
  PlanDescriptor,
  PluginCommandsResult,
  PromptOptions,
  SessionMeta,
} from '@solus/contracts/types'
import type { ClaudeRunResult } from './claude-agent'
import type { SessionLoadMessage, SessionPreviewResult } from '@solus/contracts/session-history'
import {
  parseJsonlLine,
  claudeHistoryRows,
  claudeForkResponses,
  findClaudeForkResumeId,
  resolveClaudeSessionFilePath,
  claudeThreadFiles,
} from './claude-session-helpers'
import {
  _planListCache,
  _planScanInFlight,
  scanPlansInDir,
  annotateScanned,
  groupBySession,
  type AnnotatedPlan,
  type ScannedPlan,
} from './claude-plan-helpers'
import { _pluginCmdCache, PLUGIN_CMD_TTL, resolvePluginCommands } from './claude-plugin-helpers'
import { solusPluginsDir } from '../plugins'
import { runBounded } from '../../../lib/concurrency'
import { getIndexedSession } from '../../../db/session-indexer'
import { ClaudeCommandDiscovery } from './claude-command-discovery'
import { claudeAppSaver } from './claude-mcp-apps'
import { runtimeInstructions } from '../runtime-instructions'

const claudeProfiles = MODEL_PROFILES['claude-code'] ?? {}

const CLAUDE_METADATA: Omit<AgentMetadata, 'models' | 'defaultModel'> = {
  id: 'claude-code',
  label: 'Claude Code',
  capabilities: {
    planMode: true,
    permissions: true,
    terminalResume: true,
    transport: 'claude-sdk/stream-json',
  },
}

const log = createLogger('ClaudeBackend', 'claude-backend.ts')

/**
 * The model id the SDK is asked for. `[1m]` is a variant only some models have,
 * so the window alone cannot select it: a stale 1M riding a 200K model (a
 * restored tab, a switched model) asks for a variant that does not exist and
 * Claude answers `400 The long context beta is not yet available`, killing the
 * turn before it starts.
 */
function claudeModelId(baseModel: string, contextWindow: number | null | undefined, customProfile?: ModelProfile): string {
  const offersLongContext = (customProfile ?? claudeProfiles[baseModel])?.contextWindows.includes(1_000_000) ?? false
  return contextWindow === 1_000_000 && offersLongContext ? `${baseModel}[1m]` : baseModel
}

type TurnBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } }

/**
 * A user message for a turn — the opening one, or one steered into a turn that
 * is already running. Images become real content blocks; the base64 bytes
 * already live in memory (from the renderer preview), so this never touches the
 * filesystem and can't throw.
 */
function buildUserMessage(
  text: string,
  images: Array<{ mimeType: string; dataUrl: string }> | undefined,
): SDKUserMessage {
  // SAFETY: imageContent constructs only Anthropic text and base64 image content blocks.
  return {
    type: 'user',
    message: { role: 'user', content: imageContent(text, images) ?? text },
    parent_tool_use_id: null,
  } as SDKUserMessage
}

/** Content blocks for a turn carrying images, or null for a plain text turn. */
function imageContent(
  text: string,
  images: Array<{ mimeType: string; dataUrl: string }> | undefined,
): TurnBlock[] | null {
  if (!images || images.length === 0) return null

  const content: TurnBlock[] = []
  if (text) content.push({ type: 'text', text })
  for (const img of images) {
    const m = img.dataUrl.match(/^data:(.+?);base64,(.+)$/)
    if (!m) continue
    content.push({ type: 'image', source: { type: 'base64', media_type: img.mimeType || m[1], data: m[2] } })
  }
  // Every dataUrl was malformed — fall back to the plain text turn.
  return content.some((b) => b.type === 'image') ? content : null
}

/** The Claude half of a seat: the config directory and, for a token seat, the token. */
export function claudeSeatOf(seat: TurnSeat): ClaudeSeat {
  const claudeSeat: ClaudeSeat = { home: seat.home }
  if (seat.seat.kind === 'host-login') claudeSeat.isHostLogin = true
  if (seat.envToken) claudeSeat.envToken = seat.envToken
  if (seat.launch) {
    claudeSeat.env = seat.launch.env
    if (seat.launch.user) claudeSeat.user = seat.launch.user
  }
  return claudeSeat
}

export function claudeSeatForRun(seat?: TurnSeat | null, runtime?: ProviderRuntime): ClaudeSeat | undefined {
  if (!runtime) return seat ? claudeSeatOf(seat) : undefined
  return {
    ...(seat ? claudeSeatOf(seat) : { home: runtime.homePath ?? '' }),
    envToken: runtime.homePath ? undefined : seat?.envToken,
    binaryPath: runtime.binaryPath,
    autoCompactWindow: runtime.autoCompactWindow,
    autoMemoryOff: runtime.autoMemoryOff,
    idleCompaction: runtime.idleCompaction,
    launchArgs: runtime.launchArgs,
    environmentOverrides: runtime.launch.env,
  }
}

/** A Solus tool call may wait an hour (request_secret); the limit stays above that. */
const SOLUS_TOOL_TIMEOUT_MS = 65 * 60 * 1000

/** The Solus tools Claude calls without asking. A tool that requires approval is left to the session's permission mode. */
export function claudeAllowedTools(tools: AgentTool[]): string[] {
  return enabledAgentTools(tools).filter((agentTool) => !agentTool.requiresApproval).map((agentTool) => `mcp__solus__${agentTool.name}`)
}

interface ClaudeRunHandle extends RunHandle {
  /** The turn's open input stream — steering pushes into it while the run is live. */
  input: TurnInputChannel
  /** Stops one background task on the run's query; absent until the query starts. */
  stopTask?: (taskId: string) => Promise<boolean>
}

export class ClaudeBackend extends BaseAgentBackend<ClaudeRunHandle> implements AgentBackend {
  readonly id: AgentId = 'claude-code'
  /** Read per call: the host replaces the model list when GitHub publishes a new one. */
  get metadata(): AgentMetadata {
    const listed = { ...CLAUDE_METADATA, ...providerModelsFor('claude-code') }
    const unlisted = unlistedClaudeModelProfiles(this.reportedModels)
    if (!Object.keys(unlisted).length) return listed
    return {
      ...listed,
      models: [...listed.models, ...Object.entries(unlisted).map(([id, { label }]) => ({ id, label }))],
      modelProfiles: { ...MODEL_PROFILES['claude-code'], ...unlisted },
    }
  }
  /** The models the host's Claude Code reports; read once a client or a run needs Claude. */
  private reportedModels: ModelInfo[] = []
  private reportedModelsRead: Promise<void> | null = null
  readonly permissions = new PermissionManager()

  private agent = new ClaudeAgent()
  private commandDiscovery = new ClaudeCommandDiscovery(
    (target) => this.agent.supportedCommands(target),
    PLUGIN_CMD_TTL,
  )

  constructor() {
    super()
    this.permissions.onPermissionEvent = (sessionId, event) => {
      const handle = sessionId ? this.activeRuns.get(sessionId) : this.pendingRuns[0]
      if (handle) handle.sawPermissionRequest = true
      // Use handle.agentSessionId (promoted after session_init) over the closure sessionId,
      // which is null for fresh sessions and would cause the control-plane to drop the event.
      this.emit('normalized', handle?.agentSessionId ?? sessionId, event)
    }
  }

  /** Resolve the current path without touching the index on the normal path. */
  private sessionFilePath(sessionId: string, projectPath?: string): string | null {
    const personKey = captureActingScope()?.personKey
    const privateHome = personKey ? privateProviderInstances().threadHome(personKey, 'claude-code', sessionId) : undefined
    return resolveClaudeSessionFilePath(
      join(privateHome ?? claudeConfigDir(), 'projects'),
      sessionId,
      projectPath || process.cwd(),
      () => {
        const indexedSession = getIndexedSession(sessionId)
        return indexedSession?.provider === 'claude-code'
          ? indexedSession.projectPath
          : undefined
      },
    )
  }

  private async forkResumeId(sessionId: string, projectPath: string): Promise<string | null> {
    const filePath = this.sessionFilePath(sessionId, projectPath)
    if (!filePath) return null
    const lines: string[] = []
    await new Promise<void>((resolve) => {
      const rl = createInterface({ input: createReadStream(filePath) })
      rl.on('line', (line: string) => lines.push(line))
      rl.on('close', () => resolve())
      // An unreadable transcript (another user's file) reads as empty; it never crashes the server.
      rl.on('error', () => resolve())
    })
    return findClaudeForkResumeId(lines)
  }

  /** Read the models Claude Code reports, once per process. Clients learn of a
   *  changed list as they do of a new published one. A failed read is tried
   *  again on the next call. */
  private readReportedModels(): void {
    if (this.reportedModelsRead) return
    this.reportedModelsRead = this.agent.reportedModels().then((models) => {
      this.reportedModels = models
      if (Object.keys(unlistedClaudeModelProfiles(models)).length) this.emit('models-reported')
    }).catch((error) => {
      this.reportedModelsRead = null
      log.warn('claude_model_list_failed', { error: error instanceof Error ? error.message : String(error) })
    })
  }

  /** SDK-reported built-in commands for a working directory and model, fetched via a
   *  short-lived streaming query (the only mode that exposes `supportedCommands`)
   *  and serialized across cache misses. No persistent session is kept. */
  private builtinCommands(ctx: IpcContext, seat: ClaudeSeat | undefined, configDir: string): Promise<AgentSlashCommand[]> {
    const cwd = resolveHomePath(ctx.session.workingDirectory)
    const model = claudeModelId(ctx.statusBar.model, ctx.session.contextWindow)
    return this.commandDiscovery.get({ cwd, model, seat, configDir })
  }

  useSessionFolders(folders: SessionFolderGate): void {
    this.permissions.folders = folders
  }

  startRun(request: AgentRunRequest, sessionState?: AgentRunSessionState): RunHandle {
    this.readReportedModels()
    // A person's custom model keeps its own profile, applied with the provider instance.
    const reported = request.model && !request.providerRuntime?.modelProfiles?.[request.model]
      ? unlistedClaudeModelProfiles(this.reportedModels)[request.model]
      : undefined
    const reasoningEffort = reported ? reportedModelEffort(reported, request.reasoningEffort) : request.reasoningEffort
    const providerPrompt = request.prompt
    const abortController = new AbortController()
    const conversation = request.conversation ?? { kind: 'start' }
    const sessionId = conversation.kind === 'fork' ? conversation.sourceThreadId : conversation.kind === 'resume' ? conversation.threadId : null
    const uiMode = request.permissionMode
    const sessionRef = { current: conversation.kind === 'resume' ? sessionId : null }
    const ceiling = hostPolicies().forWork(request.organizationId).ceiling()?.value ?? null
    const canUseTool = this.permissions.createCanUseTool(sessionRef, request.unattended, ceiling, sessionState?.sessionId)
    const onElicitation = this.permissions.createOnElicitation(sessionRef, request.unattended)

    let _resolveRun!: () => void
    let _rejectRun!: (err: Error) => void
    const runPromise = new Promise<void>((res, rej) => { _resolveRun = res; _rejectRun = rej })

    const handle: ClaudeRunHandle = {
      // The source is only a branch input; the fork has no provider id yet.
      agentSessionId: conversation.kind === 'resume' ? sessionId : null,
      sessionId: sessionState?.sessionId,
      persistence: request.persistence,
      startedAt: Date.now(),
      toolCallCount: 0,
      sawPermissionRequest: false,
      permissionDenials: [],
      abortController,
      runPromise,
      _resolveRun,
      _rejectRun,
      input: new TurnInputChannel(
        buildUserMessage(providerPrompt, request.imageAttachments),
        providerPrompt,
      ),
    }

    const workTree = request.cwd
    // `||`, not `??`: an unset model reaches a backend as the empty string as
    // readily as null, and an empty id is never a model — it leaves the SDK to
    // pick the CLI's own default instead of ours.
    const model = claudeModelId(request.model || this.metadata.defaultModel, request.contextWindow, request.model ? request.providerRuntime?.modelProfiles?.[request.model] : undefined)
    // The run's tools are served over the host's MCP endpoint (plans/035 §9).
    const toolAccess = request.tools.length > 0 ? bindRunTools({
      tools: request.tools,
      context: {
        provider: 'claude-code',
        cwd: resolveHomePath(request.cwd),
        sessionId: () => handle.sessionId,
        abortSignal: abortController.signal,
        emit: (event) => this.emit('normalized', handle.agentSessionId, event),
      },
      permissionMode: () => uiMode,
      // Claude asks through canUseTool before it calls a tool that is not in allowedTools.
      approve: async () => true,
    }) : null
    handle.releaseTools = toolAccess?.release
    const mcpServers: Options['mcpServers'] = toolAccess
      ? { solus: { type: 'http', url: toolAccess.url, headers: { Authorization: toolAccess.authorization }, timeout: SOLUS_TOOL_TIMEOUT_MS } }
      : undefined

    this.pendingRuns.push(handle)
    void (async () => {
      const checkpointTarget = request.persistence === 'session' && sessionState
        ? { sessionId: sessionState.sessionId, workTree, folders: () => this.permissions.folders?.checkpointTargets(sessionState.sessionId) ?? [] }
        : null
      const resumeSessionAt = conversation.kind === 'fork'
        ? conversation.pointId ?? (conversation.excludeLatestTurn && sessionId
          ? await this.forkResumeId(sessionId, request.cwd)
          : null)
        : null
      if (checkpointTarget) await beginTurnCheckpoint(checkpointTarget)
      const { events, result, stopTask } = this.agent.run({
        prompt: handle.input,
        cwd: resolveHomePath(request.cwd),
        sessionId,
        solusSessionId: sessionState?.sessionId,
        forkSession: conversation.kind === 'fork',
        resumeSessionAt: resumeSessionAt ?? undefined,
        model,
        reasoningEffort,
        disableReasoning: !!reported && !reasoningEffort,
        fastMode: request.fastMode,
        permissionMode: uiMode,
        additionalDirectories: request.additionalDirectories,
        mcpServers,
        allowedTools: claudeAllowedTools(request.tools),
        // The user's instructions, then the host facts Codex also gets.
        systemPromptAppend: [
          request.systemPrompt,
          runtimeInstructions(
            {
              harness: 'Claude Code',
              model,
              reasoningEffort: reasoningEffort ?? 'default',
              workingDirectory: request.cwd,
              delegationInstructions: request.delegationInstructions,
              hasDefaultWorkerModel: request.hasDefaultWorkerModel,
              codebase: request.codebase,
            },
            request.tools,
            request.integrationInstructions,
          ),
        ].filter(Boolean).join('\n\n'),
        maxTurns: request.maxTurns,
        maxBudgetUsd: request.maxBudgetUsd,
        bare: request.bare,
        canUseTool,
        onElicitation,
        seat: claudeSeatForRun(request.seat, request.providerRuntime),
        persistSession: request.persistence === 'session',
        abortController,
        onMcpApp: request.persistence === 'session' ? claudeAppSaver(() => handle.sessionId) : undefined,
        cliSkip: request.cliSkip,
        reportStartupPhase: sessionState?.reportStartupPhase,
        onTurnComplete: checkpointTarget
          ? (facts) => endTurnCheckpoint(checkpointTarget, { ...facts, traceId: sessionState?.turnTraceId })
          : undefined,
      })
      handle.stopTask = stopTask

      await this._runLoop(handle, events, result, sessionRef, workTree, request)
    })().catch((err: any) => {
      const sessionId = handle.agentSessionId
      log.error('run_start_failed', { sessionId: sessionId ?? 'pending', error: err?.message })
      // Emit before finishRun: a run that failed before session_init has no
      // agentSessionId, so the SessionRuntime can only find its session through
      // the pending handles — which finishRun empties. See _runLoop's catch.
      this.emit('error', sessionId, err instanceof Error ? err : new Error(String(err)), handle)
      this.finishRun(handle)
      handle._rejectRun(err instanceof Error ? err : new Error(String(err)))
    })
    return handle
  }

  private async _runLoop(
    handle: ClaudeRunHandle,
    events: AsyncIterable<NormalizedEvent>,
    result: Promise<ClaudeRunResult>,
    sessionRef: { current: string | null },
    cwd: string,
    request: AgentRunRequest,
  ): Promise<void> {
    // Checked at start by `AgentRunner.run`; the same ceiling bounds any mode the run switches to.
    const ceiling = hostPolicies().forWork(request.organizationId).ceiling()?.value ?? null
    try {
      for await (const evt of events) {
        if (evt.type === 'session_init') {
          this.promoteToActive(handle, evt.sessionId)
          const scope = captureActingScope()
          if (request.providerRuntime && scope?.personKey && request.persistence !== 'ephemeral') {
            const runtime = request.providerRuntime
            const instanceId = providerHistoryInstanceId(runtime.historyReference, scope.personKey)
            const home = runtime.homePath ?? claudeConfigDir(request.seat ? claudeSeatOf(request.seat) : undefined)
            try {
              privateProviderInstances().recordThreadHome(scope.personKey, 'claude-code', evt.sessionId, instanceId, home)
            } catch (error) {
              log.warn('provider_thread_home_record_failed', { sessionId: evt.sessionId, error: error instanceof Error ? error.message : String(error) })
            }
          }
          sessionRef.current = evt.sessionId
        }
        stopAboveCeiling(evt, ceiling, handle)

        this.emit('normalized', handle.agentSessionId, evt)
      }

      // The event stream is done but `exit` is only emitted once `result`
      // settles. If it never does, the run stops being tracked with no exit and
      // the watchdog collects it 30s later; this line and `run_complete` bracket
      // that window, so an unpaired one names the stall.
      log.info('run_stream_ended', { sessionId: handle.agentSessionId ?? 'pending' })
      const final = await result
      handle.agentSessionId = final.sessionId
      handle.toolCallCount = final.toolCallCount
      handle.permissionDenials = final.permissionDenials
      handle.executedModel = final.executedModel
      const sessionId = handle.agentSessionId
      this.finishRun(handle)
      log.info('run_complete', { sessionId, denials: handle.permissionDenials.length })
      handle._resolveRun()
      this.emit('exit', sessionId, final.signal === 'SIGINT' ? null : 0, final.signal, handle)
    } catch (err: any) {
      const sessionId = handle.agentSessionId
      // `cwdExists: false` here means the SDK's "binary … failed to launch" is
      // really a spawn ENOENT on the working directory — a worktree that went
      // away under a live session, not a broken Claude install.
      log.error('run_errored', {
        sessionId: sessionId ?? 'pending',
        error: err?.message,
        cwd,
        cwdExists: existsSync(cwd),
        pluginsDir: solusPluginsDir(),
        pluginsDirExists: existsSync(solusPluginsDir()),
      })
      // Emit before finishRun. With no session_init there is no agentSessionId,
      // so the SessionRuntime resolves the failed session through the backend's
      // pending handles; finishRun removes this handle from them, and the error
      // then reaches no session at all. The record is left behind for the run
      // watchdog, which reports it as `exit null` with the real reason lost.
      this.emit('error', sessionId, err instanceof Error ? err : new Error(String(err)), handle)
      this.finishRun(handle)
      handle._rejectRun(err instanceof Error ? err : new Error(String(err)))
    }
  }

  override cancelSession(sessionId: string): boolean {
    log.info('cancel_session', { sessionId })
    return super.cancelSession(sessionId)
  }

  /**
   * Push a message into the turn that is already running, so the model picks it
   * up at its next decision point and keeps going in the same turn.
   *
   * `priority: 'next'` is what makes this steering rather than an interrupt: the
   * in-flight request runs to completion and the message is read at the next
   * decision point, so the model keeps its partial work and folds the new
   * instruction into it. `'now'` instead aborts the request outright — the
   * partial response is discarded and `[Request interrupted by user]` is written
   * into the transcript, which reads to the model as "stop and do this instead".
   */
  async steerSession(
    sessionId: string,
    options: Pick<PromptOptions, 'prompt' | 'imageAttachments'>,
  ): Promise<RunHandle | null> {
    const handle = this.activeRuns.get(sessionId)
    if (!handle) return null
    // The turn can settle between the control-plane's busy check and this push.
    // A refused push means its agent loop will never read the message, so the
    // caller keeps the prompt for the next turn.
    const accepted = handle.input.push({
      ...buildUserMessage(options.prompt, options.imageAttachments),
      priority: 'next',
    })
    return accepted ? handle : null
  }

  /** Stop one background task the live query is running. The turn is not
   *  interrupted: the SDK settles the task and resumes the agent with it. */
  async stopBackgroundTask(sessionId: string, taskId: string): Promise<boolean | 'missing'> {
    const stopTask = this.activeRuns.get(sessionId)?.stopTask
    return stopTask && await stopTask(taskId) ? true : 'missing'
  }

  async loadSession(sessionId: string, projectPath?: string, limit?: number): Promise<SessionLoadMessage[]> {
    const filePath = this.sessionFilePath(sessionId, projectPath)
    if (!filePath) return []

    if (limit && limit > 0) return this.loadSessionWindow(filePath, limit)

    const messages: SessionLoadMessage[] = []
    await new Promise<void>((resolve) => {
      const rl = createInterface({ input: createReadStream(filePath) })
      rl.on('line', (line: string) => {
        for (const row of claudeHistoryRows(line)) messages.push(row)
      })
      rl.on('close', () => resolve())
      // An unreadable transcript (another user's file) reads as empty; it never crashes the server.
      rl.on('error', () => resolve())
    })
    return withClaudeForkedSkills(filePath, routeClaudeTaskReplies(messages))
  }


  /**
   * Read only the tail of a transcript: enough bytes to yield the last `limit`
   * messages without parsing the whole (potentially multi-MB) file. Grows the
   * read window until it captures more than `limit` messages or reaches the start
   * of the file. A returned length of exactly `limit` signals to the caller that
   * older messages exist on disk (they can be fetched later via an unbounded load).
   */
  private async loadSessionWindow(filePath: string, limit: number): Promise<SessionLoadMessage[]> {
    const TAIL_WINDOW_BYTES = 512 * 1024
    const fh = await open(filePath, 'r')
    try {
      const { size } = await fh.stat()
      if (size === 0) return []
      let windowBytes = Math.min(size, TAIL_WINDOW_BYTES)
      while (true) {
        const from = size - windowBytes
        const buf = Buffer.allocUnsafe(windowBytes)
        await fh.read(buf, 0, windowBytes, from)
        let text = buf.toString('utf8')
        // When we start mid-file the first line is a fragment of a larger JSON
        // object — drop everything up to the first newline.
        if (from > 0) {
          const nl = text.indexOf('\n')
          text = nl >= 0 ? text.slice(nl + 1) : ''
        }
        const messages: SessionLoadMessage[] = []
        for (const line of text.split('\n')) {
          if (!line) continue
          for (const row of claudeHistoryRows(line)) messages.push(row)
        }
        // Enough to fill the window, or we've already read the whole file.
        if (messages.length > limit || from <= 0) {
          return withClaudeForkedSkills(filePath, routeClaudeTaskReplies(messages)).slice(-limit)
        }
        windowBytes = Math.min(size, windowBytes * 4)
      }
    } finally {
      await fh.close()
    }
  }

  private readonly historyPages = new ProviderHistoryPages()
  private readonly resolvedSessionPaths = new Map<string, string>()

  private cachedSessionFilePath(sessionId: string, projectPath?: string) {
    const personKey = captureActingScope()?.personKey ?? ''
    const cacheKey = `${personKey}\0${sessionId}\0${projectPath ?? ''}`
    const cached = this.resolvedSessionPaths.get(cacheKey)
    if (cached) return { cacheKey, filePath: cached }
    const resolved = this.sessionFilePath(sessionId, projectPath)
    if (resolved) {
      this.resolvedSessionPaths.set(cacheKey, resolved)
      if (this.resolvedSessionPaths.size > 512) {
        const oldest = this.resolvedSessionPaths.keys().next().value
        if (oldest !== undefined) this.resolvedSessionPaths.delete(oldest)
      }
    }
    return { cacheKey, filePath: resolved }
  }

  async loadSessionPage(request: ProviderPageRequest) {
    const { sessionId, projectPath, turnLimit, before, cachePage = false } = request
    const startedAt = performance.now()
    const located = this.cachedSessionFilePath(sessionId, projectPath)
    let filePath = located.filePath
    const locatedAt = performance.now()
    let revisionMs = 0
    let cache: 'off' | 'hit' | 'miss' = 'off'
    let messageCount = 0
    try {
      if (!filePath) return { messages: [], before: null }
      // The newest page of a running session has no fork controls.
      const runningPage = this.isSessionRunning(sessionId) && before === undefined
      if (!cachePage) {
        const page = await loadClaudeHistoryPage(filePath, turnLimit, before)
        messageCount = page.messages.length
        return { ...page, messages: claudeForkResponses(page.messages, runningPage) }
      }
      // A run only appends to the file, and each write changes its revision: a page stays
      // correct for one revision while the session runs too. The run is part of the key.
      let revision = await claudePageRevision(filePath)
      if (!revision) {
        // Cached path moved or vanished; re-resolve once from disk.
        this.resolvedSessionPaths.delete(located.cacheKey)
        filePath = this.sessionFilePath(sessionId, projectPath)
        if (!filePath) return { messages: [], before: null }
        this.resolvedSessionPaths.set(located.cacheKey, filePath)
        revision = await claudePageRevision(filePath)
      }
      const key = JSON.stringify([filePath, turnLimit, before, runningPage])
      revisionMs = performance.now() - locatedAt
      const resolvedPath = filePath
      const { page: result, hit } = await this.historyPages.readOrLoad(
        key,
        revision,
        () => claudePageRevision(resolvedPath),
        async () => {
          const page = await loadClaudeHistoryPage(resolvedPath, turnLimit, before)
          return { ...page, messages: claudeForkResponses(page.messages, runningPage) }
        },
        () => (this.isSessionRunning(sessionId) && before === undefined) === runningPage,
      )
      cache = hit ? 'hit' : 'miss'
      messageCount = result.messages.length
      return result
    } finally {
      log.info('claude_history_page_profile', {
        sessionId, olderPage: before !== undefined, turnLimit, cache, messageCount, found: !!filePath,
        locateMs: locatedAt - startedAt, revisionMs, durationMs: performance.now() - startedAt,
      })
    }
  }

  async threadFiles(threadId: string, projectPath?: string): Promise<ThreadFile[]> {
    const filePath = this.sessionFilePath(threadId, projectPath)
    return filePath ? claudeThreadFiles(filePath, threadId) : []
  }

  async importThread(request: ThreadImportRequest): Promise<ThreadImportResult> {
    const personKey = captureActingScope()?.personKey
    const privateHome = personKey ? privateProviderInstances().threadHome(personKey, 'claude-code', request.threadId) : undefined
    const home = request.providerRuntime?.homePath ?? privateHome ?? claudeConfigDir(request.seat ? claudeSeatOf(request.seat) : undefined)
    return importClaudeThread(request, home)
  }

  async loadSessionFirstTurn(sessionId: string, projectPath?: string): Promise<SessionLoadMessage[]> {
    const filePath = this.sessionFilePath(sessionId, projectPath)
    return filePath ? loadClaudeFirstTurn(filePath) : []
  }

  async loadSessionPreview(sessionId: string, projectPath?: string): Promise<SessionPreviewResult> {
    const filePath = this.sessionFilePath(sessionId, projectPath)
    if (!filePath) return { head: [], tail: [], totalMessages: 0 }

    const HEAD_PREVIEW_BYTES = 16384
    const TAIL_PREVIEW_BYTES = 8192
    const MAX_HEAD_MESSAGES = 4

    const fh = await open(filePath, 'r')
    try {
      const fileStat = await fh.stat()
      if (fileStat.size < 100) return { head: [], tail: [], totalMessages: 0 }

      const headSize = Math.min(HEAD_PREVIEW_BYTES, fileStat.size)
      const headBuf = Buffer.allocUnsafe(headSize)
      await fh.read(headBuf, 0, headSize, 0)

      const headLines = headBuf.toString('utf8').split('\n').filter(Boolean)
      const head: SessionLoadMessage[] = []
      let totalLines = 0
      for (const line of headLines) {
        totalLines++
        if (head.length >= MAX_HEAD_MESSAGES) continue
        const msg = parseJsonlLine(line)
        if (msg && (msg.role === 'user' || msg.role === 'assistant')) head.push(msg)
      }

      const tail: SessionLoadMessage[] = []
      const tailStart = Math.max(headSize, fileStat.size - TAIL_PREVIEW_BYTES)
      if (tailStart < fileStat.size) {
        const tailSize = fileStat.size - tailStart
        const tailBuf = Buffer.allocUnsafe(tailSize)
        await fh.read(tailBuf, 0, tailSize, tailStart)

        const tailLines = tailBuf.toString('utf8').split('\n').filter(Boolean)
        for (let i = tailLines.length - 1; i >= 0; i--) {
          const msg = parseJsonlLine(tailLines[i])
          if (msg && msg.role === 'assistant') {
            tail.push(msg)
            break
          }
        }
      }

      const avgLineSize = headSize / Math.max(totalLines, 1)
      const totalMessages = avgLineSize > 0 ? Math.round(fileStat.size / avgLineSize) : totalLines

      return { head, tail, totalMessages }
    } finally {
      await fh.close()
    }
  }

  async listPlans(projectPath: string | undefined, allProjects: boolean): Promise<PlanDescriptor[]> {
    if (await isPlanIndexComplete('claude-code')) {
      return listIndexedPlans(ANY_ORGANIZATION, 'claude-code', projectPath, allProjects)
    }
    const cacheKey = `${allProjects ? 'all' : projectPath || process.cwd()}`

    const projectsRoot = join(homedir(), '.claude', 'projects')
    if (!existsSync(projectsRoot)) {
      if (allProjects) await replaceIndexedPlansForProvider('claude-code', [])
      return []
    }

    // Dedup concurrent cold plan scans of the same scope, exactly as listSessions
    // does. Multiple clients can request the same scan at once. Share one scan;
    // later callers await it.
    const inFlight = _planScanInFlight.get(cacheKey)
    if (inFlight) return inFlight

    const scan = (async () => {
      const annotationIndex = await loadAllAnnotations(ANY_ORGANIZATION)
      const allScanned: AnnotatedPlan[] = []
      const indexedPlans: IndexedPlanInput[] = []
      const collect = (scanned: ScannedPlan[]) => {
        for (const plan of scanned) {
          allScanned.push(annotateScanned(plan, annotationIndex))
          indexedPlans.push({
            provider: 'claude-code',
            sessionId: plan.sessionId,
            threadId: plan.threadId,
            planToolUseId: plan.planToolUseId,
            projectPath: plan.projectPath,
            cwd: resolveHomePath(plan.cwd),
            timestamp: plan.timestamp,
            title: plan.title,
            excerpt: plan.excerpt,
            planFilePath: plan.planFilePath,
            content: plan.content,
            derivedStatus: plan.derivedStatus,
          })
        }
      }

      if (allProjects) {
        const dirs = await readdir(projectsRoot)
        const tasks = dirs.map((dir) => async () => {
          const full = join(projectsRoot, dir)
          try {
            if (!(await fsStat(full)).isDirectory()) return
          } catch {
            return
          }
          const fallbackCwd = dir.startsWith('-') ? dir.replaceAll('-', '/') : dir
          collect(await scanPlansInDir(full, dir, fallbackCwd))
        })
        await runBounded(tasks, 8)
      } else {
        const cwd = projectPath || process.cwd()
        const encodedPath = encodePathAsFolder(cwd)
        const mainDir = join(projectsRoot, encodedPath)
        collect(await scanPlansInDir(mainDir, encodedPath, cwd))

        const worktreePrefix = encodedPath + SOLUS_WORKTREE_ENCODED_MARKER
        // The folder of a task folder session is not below its project: the record of the task folder names the project.
        const taskFolderDirs = new Set(listTaskFolders()
          .filter((taskFolder) => sameHostPath(taskFolder.primaryRepositoryPath, cwd))
          .map((taskFolder) => encodePathAsFolder(taskFolder.primaryPath)))
        const worktreeDirs = (await readdir(projectsRoot)).filter((d: string) => d.startsWith(worktreePrefix) || taskFolderDirs.has(d))
        const tasks = worktreeDirs.map((wt) => async () => {
          collect(await scanPlansInDir(join(projectsRoot, wt), wt, cwd))
        })
        await runBounded(tasks, 8)
      }

      const descriptors = groupBySession(allScanned)
      descriptors.sort((a, b) => b.timestamp - a.timestamp)
      if (allProjects) await replaceIndexedPlansForProvider('claude-code', indexedPlans)
      _planListCache.set(cacheKey, descriptors)
      return descriptors
    })()
    _planScanInFlight.set(cacheKey, scan)
    try {
      return await scan
    } finally {
      _planScanInFlight.delete(cacheKey)
    }
  }

  invalidatePlanCache(sessionId: string): void {
    _planListCache.invalidateWhere(
      (_key, descriptors) => descriptors.some((descriptor) => descriptor.sessionId === sessionId),
    )
  }

  async loadPlanContent(sessionId: string, projectPath: string, planToolUseId: string): Promise<string | null> {
    const indexed = await loadIndexedPlanContent(ANY_ORGANIZATION, 'claude-code', sessionId, planToolUseId)
    if (indexed !== null) return indexed
    const filePath = this.sessionFilePath(activeThreadOf(sessionId) ?? sessionId, projectPath)
    if (!filePath) return null

    let content: string | null = null
    await new Promise<void>((resolve) => {
      const rl = createInterface({ input: createReadStream(filePath) })
      rl.on('line', (line: string) => {
        if (content) return
        try {
          const obj = JSON.parse(line)
          if (obj.type !== 'assistant') return
          const blocks = obj.message?.content
          if (!Array.isArray(blocks)) return
          for (const block of blocks) {
            if (block?.type === 'tool_use' && block?.name === 'ExitPlanMode' && block.id === planToolUseId) {
              content = block.input?.plan || ''
              rl.close()
              return
            }
          }
        } catch {}
      })
      rl.on('close', () => resolve())
      // An unreadable transcript (another user's file) reads as empty; it never crashes the server.
      rl.on('error', () => resolve())
    })
    return content
  }

  async listPluginCommands(workingDirectory: string, ctx?: IpcContext, seat?: TurnSeat): Promise<PluginCommandsResult> {
    // The caller's own `~/.claude`: a member's skills are in their home, not the host's.
    const claudeSeat = seat ? claudeSeatOf(seat) : undefined
    const configDir = claudeConfigDir(claudeSeat)
    const cacheKey = `claude-code:${configDir}:${workingDirectory}`
    let result = _pluginCmdCache.get(cacheKey)
    if (!result) {
      result = await resolvePluginCommands(workingDirectory, configDir)
      _pluginCmdCache.set(cacheKey, result)
    }

    // Built-in commands come live from the warm session — fetched fresh (not
    // cached) so the session is warmed and the list reflects the current tab.
    if (!ctx) return result
    this.readReportedModels()
    const builtin = await this.builtinCommands(ctx, claudeSeat, configDir).catch((e) => {
      // The SDK reports a spawn ENOENT as "the binary exists but failed to
      // launch", naming the executable even when it is the working directory
      // that is missing. Record the directory so the two cannot be confused.
      log.warn('builtin_commands_failed', {
        error: e instanceof Error ? e.message : String(e),
        cwd: resolveHomePath(ctx.session.workingDirectory),
        cwdExists: existsSync(ctx.session.workingDirectory),
        // Every query passes this as a local plugin root, and in dev it is a
        // symlink into whichever build wrote it last. A dangling one raises the
        // same errno family the SDK renders as "the binary failed to launch".
        pluginsDir: solusPluginsDir(),
        pluginsDirExists: existsSync(solusPluginsDir()),
      })
      return []
    })
    return { ...result, builtin }
  }

  async refreshPluginCommands(): Promise<void> {
    _pluginCmdCache.clear()
    this.commandDiscovery.clear()
  }

  async readUsageLimits(seat?: TurnSeat, runtime?: ProviderRuntime): Promise<AgentUsageLimits | null> {
    const claudeSeat: ClaudeSeat | undefined = runtime
      ? {
          home: runtime.homePath ?? seat?.home ?? homedir(),
          binaryPath: runtime.binaryPath,
          launchArgs: runtime.launchArgs,
          env: runtime.launch.env,
          user: runtime.launch.user,
          isHostLogin: !runtime.homePath && (!seat || seat.seat.kind === 'host-login'),
          envToken: runtime.homePath ? undefined : seat?.envToken,
        }
      : seat
        ? claudeSeatOf(seat)
        : undefined
    const report = await this.agent.readUsageReport(claudeSeat)
    if (!report) return null
    return {
      provider: this.id,
      ...report,
      fetchedAt: Date.now(),
      stale: false,
    }
  }
}

/** A mode the run switched to above the policy's ceiling ends the run (plans/030 §6.3). */
function stopAboveCeiling(event: NormalizedEvent, ceiling: PermissionMode | null, handle: ClaudeRunHandle): void {
  if (event.type !== 'permission_mode_changed' || !isPermissionModeAbove(event.permissionMode, ceiling)) return
  log.warn('permission_mode_above_ceiling', { sessionId: handle.agentSessionId, permissionMode: event.permissionMode, ceiling })
  handle.abortController.abort()
}

async function claudePageRevision(filePath: string): Promise<string | null> {
  const [main, forks] = await Promise.all([
    historyFileRevision(filePath),
    historyFileRevision(claudeForkHistoryPath(filePath)),
  ])
  return main === null ? null : JSON.stringify([main, forks])
}
