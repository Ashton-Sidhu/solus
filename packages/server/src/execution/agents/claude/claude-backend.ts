import { routeClaudeTaskReplies } from './claude-subagent-protocol'
import type { PermissionMode } from '@solus/contracts/types'
import { isPermissionModeAbove } from '@solus/contracts/policy'
import { hostPolicies } from '../../../host/policy/host-policy-store'
import { privateProviderInstances } from '../../seats/provider-instances'
import { providerHistoryInstanceId, type ProviderRuntime } from '../../seats/provider-runtime'
import { captureActingScope } from '../../../connection-credentials/acting-scope'
import { historyFileRevision, ProviderHistoryPages } from '../history-page-cache'
import { claudeForkHistoryPath, withClaudeForkedSkills } from './claude-forked-skills'
import { readClaudeTranscriptGrowth } from './claude-transcript-growth'
import { loadClaudeFirstTurn, loadClaudeHistoryPage, loadClaudeHistoryPages } from './claude-history-page'
import { createInterface } from 'node:readline'
import { open, readdir, stat as fsStat } from 'node:fs/promises'
import { createReadStream, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { ModelInfo, Options, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { ClaudeAgent, claudeConfigDir, type ClaudeSeat } from './claude-agent'
import { reportedModelEffort, unlistedClaudeModelProfiles } from './claude-models'
import { HOST_LOGIN_SEAT } from '@solus/contracts/seats'
import { seatKey, type TurnSeat } from '../../seats/seat-manager'
import { TurnInputChannel } from './claude-turn-input'
import { bindRunTools } from '../tools/agent-tool-endpoint'
import { enabledAgentTools, type AgentTool } from '../tools/agent-tool'
import { PermissionManager } from './claude-permissions'
import { BaseAgentBackend } from '../base-backend'
import { encodePathAsFolder } from '../utils'
import { loadAllAnnotations } from '../../../plans/annotations'
import { ANY_ORGANIZATION } from '../../../admission/principal'
import {
  loadIndexedPlanContent,
  replaceIndexedPlansForProvider,
  type IndexedPlanInput,
} from '../../../plans/plan-index'
import { activeThreadOf } from '../../../data/sessions/session-lineage'
import { createLogger } from '../../../logger'
import { resolveHomePath } from '../../../platform/paths'
import { listTaskFolders } from '../../../git/task-folder-store'
import { beginTurnCheckpoint, endTurnCheckpoint } from '../../../git/turn-checkpoints'
import { sameHostPath } from '@solus/contracts/host-path'
import type { AgentBackend, ProviderPageRequest, RunHandle, TranscriptGrowth, TranscriptMark } from '../agent-backend'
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
} from '@solus/contracts/types'
import type { ClaudeRunResult } from './claude-agent'
import { isScheduleTaskId } from './scheduled-wakes'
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

function claudeModelId(baseModel: string, contextWindow: number | null | undefined, customProfile?: ModelProfile): string {
  const offersLongContext = (customProfile ?? claudeProfiles[baseModel])?.contextWindows.includes(1_000_000) ?? false
  return contextWindow === 1_000_000 && offersLongContext ? `${baseModel}[1m]` : baseModel
}

type TurnBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } }

function buildUserMessage(
  text: string,
  images: Array<{ mimeType: string; dataUrl: string }> | undefined,
): SDKUserMessage {
  return {
    type: 'user',
    message: { role: 'user', content: imageContent(text, images) ?? text },
    parent_tool_use_id: null,
  } as SDKUserMessage
}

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
  return content.some((b) => b.type === 'image') ? content : null
}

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
    backgroundCompactionOff: runtime.backgroundCompactionOff,
    idleCompaction: runtime.idleCompaction,
    launchArgs: runtime.launchArgs,
    environmentOverrides: runtime.launch.env,
  }
}

const SOLUS_TOOL_TIMEOUT_MS = 65 * 60 * 1000

function canDefaultToClaudeChrome(request: AgentRunRequest): boolean {
  if (request.persistence !== 'session' || request.bare || request.operation || request.providerRuntime?.launch.user) return false
  if (request.conversation && request.conversation.kind !== 'start') return false
  return enabledAgentTools(request.tools.filter(tool => tool.name === 'browser_status')).length > 0
}

export function claudeAllowedTools(tools: AgentTool[]): string[] {
  return enabledAgentTools(tools).filter((agentTool) => !agentTool.requiresApproval).map((agentTool) => `mcp__solus__${agentTool.name}`)
}

export function claudeMcpAppTools(tools: AgentTool[]): ReadonlySet<string> {
  return new Set(tools.filter((agentTool) => agentTool.hasMcpApp).map((agentTool) => `mcp__solus__${agentTool.name}`))
}

interface ClaudeRunHandle extends RunHandle {
  permissionMode: PermissionMode
  input: TurnInputChannel
  stopTask?: (taskId: string) => Promise<boolean>
  /** Running sub-agents' names by Claude's agent id, which is their task id. */
  subagents: Map<string, string>
}

export class ClaudeBackend extends BaseAgentBackend<ClaudeRunHandle> implements AgentBackend {
  readonly id: AgentId = 'claude-code'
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
      this.emit('normalized', handle?.agentSessionId ?? sessionId, event)
    }
  }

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
      rl.on('error', () => resolve())
    })
    return findClaudeForkResumeId(lines)
  }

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
    const canUseTool = this.permissions.createCanUseTool(sessionRef, request.unattended, ceiling, sessionState?.sessionId, () => ({
      mode: handle.permissionMode,
      folders: [request.cwd, ...request.additionalDirectories ?? []].map(resolveHomePath),
    }), (agentId) => handle.subagents.get(agentId))
    const onElicitation = this.permissions.createOnElicitation(sessionRef, request.unattended)

    let _resolveRun!: () => void
    let _rejectRun!: (err: Error) => void
    const runPromise = new Promise<void>((res, rej) => { _resolveRun = res; _rejectRun = rej })

    const handle: ClaudeRunHandle = {
      agentSessionId: conversation.kind === 'resume' ? sessionId : null,
      sessionId: sessionState?.sessionId,
      persistence: request.persistence,
      permissionMode: uiMode,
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
      subagents: new Map(),
    }

    const workTree = request.cwd
    const model = claudeModelId(request.model || this.metadata.defaultModel, request.contextWindow, request.model ? request.providerRuntime?.modelProfiles?.[request.model] : undefined)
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
      if (checkpointTarget) handle.input.waitBeforeFirst(beginTurnCheckpoint(checkpointTarget))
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
        mcpAppTools: claudeMcpAppTools(request.tools),
        defaultToClaudeChrome: canDefaultToClaudeChrome(request),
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
              project: request.project,
              projectInstructions: request.projectInstructions,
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
        environment: request.environment,
        outputSchema: request.outputSchema,
        persistSession: request.persistence === 'session',
        abortController,
        onMcpApp: request.persistence === 'session' ? claudeAppSaver(() => handle.sessionId) : undefined,
        cliSkip: request.cliSkip,
        startupOwner: seatKey(request.seat?.seat ?? HOST_LOGIN_SEAT),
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
        if (evt.type === 'background_task_started' && evt.lineageTask?.kind === 'subagent') handle.subagents.set(evt.taskId, evt.lineageTask.title)
        else if (evt.type === 'background_task_settled') handle.subagents.delete(evt.taskId)
        applyPermissionMode(evt, ceiling, handle)

        this.emit('normalized', handle.agentSessionId, evt)
      }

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
      log.error('run_errored', {
        sessionId: sessionId ?? 'pending',
        error: err?.message,
        cwd,
        cwdExists: existsSync(cwd),
        pluginsDir: solusPluginsDir(),
        pluginsDirExists: existsSync(solusPluginsDir()),
      })
      this.emit('error', sessionId, err instanceof Error ? err : new Error(String(err)), handle)
      this.finishRun(handle)
      handle._rejectRun(err instanceof Error ? err : new Error(String(err)))
    }
  }

  override cancelSession(sessionId: string): boolean {
    log.info('cancel_session', { sessionId })
    return super.cancelSession(sessionId)
  }

  async steerSession(
    sessionId: string,
    options: Pick<PromptOptions, 'prompt' | 'imageAttachments'> & { requireReady?: boolean },
  ): Promise<RunHandle | null> {
    const handle = this.activeRuns.get(sessionId)
    if (!handle || (options.requireReady && (handle.abortController.signal.aborted || !handle.input.waitingForInput))) return null
    const accepted = handle.input.push({
      ...buildUserMessage(options.prompt, options.imageAttachments),
      priority: 'next',
    })
    return accepted ? handle : null
  }

  async stopBackgroundTask(sessionId: string, taskId: string): Promise<boolean | 'missing'> {
    const handle = this.activeRuns.get(sessionId)
    if (!handle?.stopTask || !await handle.stopTask(taskId)) return 'missing'
    if (isScheduleTaskId(taskId)) this.emit('normalized', handle.agentSessionId, { type: 'background_task_settled', taskId, status: 'killed' })
    return true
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
      rl.on('error', () => resolve())
    })
    return withClaudeForkedSkills(filePath, routeClaudeTaskReplies(messages))
  }

  async loadSessionGrowth(sessionId: string, projectPath: string | undefined, since: TranscriptMark | null): Promise<TranscriptGrowth | null> {
    const filePath = this.sessionFilePath(sessionId, projectPath)
    if (!filePath || existsSync(claudeForkHistoryPath(filePath))) return null
    const growth = await readClaudeTranscriptGrowth(filePath, since)
    if (growth && !since) routeClaudeTaskReplies(growth.messages)
    return growth
  }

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
        if (from > 0) {
          const nl = text.indexOf('\n')
          text = nl >= 0 ? text.slice(nl + 1) : ''
        }
        const messages: SessionLoadMessage[] = []
        for (const line of text.split('\n')) {
          if (!line) continue
          for (const row of claudeHistoryRows(line)) messages.push(row)
        }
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
      const runningPage = this.isSessionRunning(sessionId) && before === undefined
      if (!cachePage) {
        const page = await loadClaudeHistoryPage(filePath, turnLimit, before)
        messageCount = page.messages.length
        return { ...page, messages: claudeForkResponses(page.messages, runningPage) }
      }
      let revision = await claudePageRevision(filePath)
      if (!revision) {
        this.resolvedSessionPaths.delete(located.cacheKey)
        filePath = this.sessionFilePath(sessionId, projectPath)
        if (!filePath) return { messages: [], before: null }
        this.resolvedSessionPaths.set(located.cacheKey, filePath)
        revision = await claudePageRevision(filePath)
      }
      const key = JSON.stringify([filePath, turnLimit, before, runningPage])
      revisionMs = performance.now() - locatedAt
      const resolvedPath = filePath
      const companionTurnLimit = before === undefined && turnLimit > 5 ? 5 : null
      let companionPage: { key: string; page: { messages: SessionLoadMessage[]; before: string | null } } | null = null
      const { page: result, hit } = await this.historyPages.readOrLoad(
        key,
        revision,
        () => claudePageRevision(resolvedPath),
        async () => {
          if (before === undefined && turnLimit > 1) {
            const limits = companionTurnLimit === null ? [turnLimit] : [companionTurnLimit, turnLimit]
            const pages = await loadClaudeHistoryPages(resolvedPath, limits, !runningPage)
            const small = companionTurnLimit === null ? undefined : pages.get(companionTurnLimit)
            const full = pages.get(turnLimit) ?? { messages: [], before: null }
            if (small) {
              companionPage = {
                key: JSON.stringify([resolvedPath, companionTurnLimit, undefined, runningPage]),
                page: { ...small, messages: claudeForkResponses(small.messages, runningPage) },
              }
            }
            return { ...full, messages: claudeForkResponses(full.messages, runningPage) }
          }
          const page = await loadClaudeHistoryPage(resolvedPath, turnLimit, before)
          return { ...page, messages: claudeForkResponses(page.messages, runningPage) }
        },
        () => (this.isSessionRunning(sessionId) && before === undefined) === runningPage,
      )
      if (!hit && companionPage && revision && (this.isSessionRunning(sessionId) && before === undefined) === runningPage) {
        const companion: { key: string; page: { messages: SessionLoadMessage[]; before: string | null } } = companionPage
        if (revision === await claudePageRevision(resolvedPath)) {
          this.historyPages.save(companion.key, revision, companion.page)
        }
      }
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
    const cacheKey = `${allProjects ? 'all' : projectPath || process.cwd()}`

    const projectsRoot = join(homedir(), '.claude', 'projects')
    if (!existsSync(projectsRoot)) {
      if (allProjects) await replaceIndexedPlansForProvider('claude-code', [])
      return []
    }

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
      return descriptors
    })()
    _planScanInFlight.set(cacheKey, scan)
    try {
      return await scan
    } finally {
      _planScanInFlight.delete(cacheKey)
    }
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
      rl.on('error', () => resolve())
    })
    return content
  }

  async listPluginCommands(workingDirectory: string, ctx?: IpcContext, seat?: TurnSeat): Promise<PluginCommandsResult> {
    const claudeSeat = seat ? claudeSeatOf(seat) : undefined
    const configDir = claudeConfigDir(claudeSeat)
    const cacheKey = `claude-code:${configDir}:${workingDirectory}`
    let result = _pluginCmdCache.get(cacheKey)
    if (!result) {
      result = await resolvePluginCommands(workingDirectory, configDir)
      _pluginCmdCache.set(cacheKey, result)
    }

    if (!ctx) return result
    this.readReportedModels()
    const builtin = await this.builtinCommands(ctx, claudeSeat, configDir).catch((e) => {
      log.warn('builtin_commands_failed', {
        error: e instanceof Error ? e.message : String(e),
        cwd: resolveHomePath(ctx.session.workingDirectory),
        cwdExists: existsSync(ctx.session.workingDirectory),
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

function applyPermissionMode(event: NormalizedEvent, ceiling: PermissionMode | null, handle: ClaudeRunHandle): void {
  if (event.type !== 'permission_mode_changed') return
  handle.permissionMode = event.permissionMode
  if (!isPermissionModeAbove(event.permissionMode, ceiling)) return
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
