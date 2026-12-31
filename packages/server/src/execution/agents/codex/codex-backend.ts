import type { ProviderStartupPhase } from '@solus/contracts/provider-startup'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { RUNNING_SERVER_PROVIDER_ENV, RUNNING_SERVER_SESSION_ENV } from '@solus/contracts/running-servers'
import { instanceRuntime, providerHistoryInstanceId, type ProviderRuntime } from '../../seats/provider-runtime'
import { privateProviderInstances } from '../../seats/provider-instances'
import { captureActingScope, requireActingScope, withActingScope, type ActingScope } from '../../../connection-credentials/acting-scope'
import { asyncQuestionStore } from '../../../data/sessions/async-questions'
import { sameHostPath, trimTrailingSeparators } from '@solus/contracts/host-path'
import { historyFileRevision, ProviderHistoryPages } from '../history-page-cache'
import { historyPageTurnId, historyPageWholeTurnId, loadCodexHistoryPage } from './codex-history-page'
import { readCodexHistoryFind } from './codex-history-find'
import { BaseAgentBackend } from '../base-backend'
import { randomUUID } from 'node:crypto'
import type { AgentTool } from '../tools/agent-tool'
import { loadCodexTurns, loadCodexTurnWindow } from './codex-turns'
import { rememberCodexModels } from './listed-models'
import { loadCodexHistory, type CodexItemsListParams, type CodexItemsListResponse } from './codex-history'
import { reconcileCodexSubagentHistory } from './codex-subagent-history'
import { CodexAppServerClient, CodexRpcError, getCodexAppServerClient } from './codex-agent'
import { CodexProcessUpdate, type CodexReleaseUpdate } from './codex-process-update'
import { readCodexSkipConfig } from './codex-cli-skip'
import { codexAsyncCompaction } from './codex-background-compaction'
import { watchCommandStops } from '../../../host/running-servers/command-stops'
import { codexAudioInput } from './codex-audio'
import { listCodexModels, unlistedCodexModelProfiles } from './codex-models'
import { readCodexManagedModes } from './codex-requirements'
import { managedPermissionMode } from '@solus/contracts/managed-permission-modes'
import type { Model } from './generated/v2/Model'
import { isCodexSound, saveCodexSound } from './codex-sound'
import { seatKey, type SeatManager, type TurnSeat } from '../../seats/seat-manager'
import { HOST_LOGIN_SEAT } from '@solus/contracts/seats'
import { CodexThreadWriters } from '../../../data/sessions/codex-thread-writers'
import { encodePathAsFolder } from '../utils'
import { stripAttachedFileLines } from '@solus/contracts/injected-context'
import { createLogger, isDebugEnabled } from '../../../logger'
import { resolveHomePath } from '../../../platform/paths'
import { loadAllAnnotations } from '../../../plans/annotations'
import { ANY_ORGANIZATION } from '../../../admission/principal'
import {
  loadIndexedPlanContent,
  replaceIndexedPlansForProvider,
  replaceIndexedPlansForThread,
  type IndexedPlanInput,
} from '../../../plans/plan-index'
import { activeThreadOf } from '../../../data/sessions/session-lineage'
import { beginTurnCheckpoint, endTurnCheckpoint, type CheckpointTarget } from '../../../git/turn-checkpoints'
import type { ThreadFile } from '../../../sync/sessions/session-archive-writer'
import type { ThreadImportRequest, ThreadImportResult } from '../thread-import'
import { importCodexThread } from './codex-thread-import'
import { codexThreadFiles } from './codex-thread-files'
import type { AgentBackend, ProviderPageRequest, RunHandle } from '../agent-backend'
import { type AgentRunRequest, type AgentRunSessionState } from '../agent-runner'
import type { SessionFolderGate } from '../session-folder-gate'
import type { GoalHoldGate } from '../goal-hold-gate'
import type {
  AgentId,
  AgentMetadata,
  AgentUsageLimits,
  NormalizedEvent,
  PermissionMode,
  PlanDescriptor,
  PluginCommandsResult,
  IpcContext,
  PromptOptions,
  SessionMeta,
  SessionIndexUpdatedEvent,
  ThreadGoal,
  ThreadGoalSetRequest,
  UsageWindow,
} from '@solus/contracts/types'
import type { HistoryFindRequest, ProviderHistoryPage, SessionLoadMessage, SessionPreviewResult } from '@solus/contracts/session-history'
import { providerModelsFor } from '@solus/contracts/types'
import { MemoryCache } from '@solus/contracts/cache'
import {
  cacheIndexedSessions,
  getCodexSessionIndexWatermark,
  getCodexSessionsWithMessages,
  getIndexedCodexSessionTimestamps,
  indexSessionMessages,
  setCodexSessionIndexWatermark,
} from '../../../db/session-indexer'
import {
  CodexTurnNormalizer,
  normalizeThreadGoal,
} from './codex-event-normalizer'
import { runtimeInstructions } from '../runtime-instructions'
import { enabledAgentTools } from '../tools/agent-tool'
import type {
  CodexThreadGoalClearResponse,
  CodexThreadGoalResponse,
  CodexThreadListResponse,
  CodexThreadStartParams,
  CodexThreadReadResponse,
  CodexThreadResumeParams,
  CodexThreadResumeResponse,
  CodexThreadStartResponse,
  CodexTurnStartParams,
  CodexTurnStartResponse,
  CodexTurnSteerParams,
  CodexTurnSteerResponse,
  JsonRpcNotification,
  JsonRpcRequest,
} from './codex-protocol'
import {
  CodexPermissionResponder,
  codexQuestionId,
  approvalPaths,
  autoApprovalResponse,
  denialResponse,
  normalizeMcpElicitationRequest,
  normalizeQuestionItems,
  permissionToolName,
  permissionDescription,
  permissionOptions,
} from './codex-permissions'
import {
  approvalPolicyFor,
  approvalsReviewerFor,
  codexSpawnedThreadLinks,
  codexForkCutoffTurnId,
  codexTurnToMessages,
  codexTurnsToMessages,
  groupCodexPlansBySession,
  isInterruptedTurnStatus,
  isNormalStreamingTextNotification,
  isSolusWorktreePath,
  sandboxPolicyFor,
  scanCodexPlans,
  scanCodexThreadActivityTimestamp,
  toEpochMs,
  toIsoTimestamp,
  isCodexRelease,
  type CodexThreadSummary,
  type CodexTurnHistory,
  type ScannedCodexPlan,
  codexBackgroundCommandWake,
  codexSubagentWake,
} from './codex-utils'
import { bindRunTools, type RunToolAccess, type ToolArguments } from '../tools/agent-tool-endpoint'
import { mcpStartup } from '../../../integrations/mcp-startup'
import { codexSolusServers, isSolusMcpServer, solusApprovalScope, solusToolApproval, SolusCallItems, type SolusApprovalScope } from './codex-solus-tools'
import { CodexLoadedThreads, codexToolsDigest, hasRunEnvironment, unloadThread, withEnvironmentDigest } from './codex-loaded-threads'
import { CodexNativeChildren, type ChildStop, type ChildTurn, type SettledChild } from './codex-native-children'
import type { Turn } from './generated/v2/Turn'
import type { UserInput } from './generated/v2/UserInput'
import { z } from 'zod'
import type { ThreadCompactStartParams } from './generated/v2/ThreadCompactStartParams'

const log = createLogger('CodexBackend', 'codex-backend.ts')

const steerTurnBoundarySchema = z.object({
  codexErrorInfo: z.object({ activeTurnNotSteerable: z.unknown() }),
})

function optionalString<T>(value: T): string | undefined {
  const parsed = z.string().safeParse(value)
  return parsed.success ? parsed.data : undefined
}

function isSteerTurnBoundaryError(error: Error): boolean {
  if (!(error instanceof CodexRpcError)) return false
  if (steerTurnBoundarySchema.safeParse(error.data).success) return true
  return /expected turn .*no longer active|active turn .*not steerable/i.test(error.message)
}

function isThreadNotLoadedError(error: Error): error is CodexRpcError {
  return error instanceof CodexRpcError && /thread not loaded/i.test(error.message)
}

async function withUnarchivedThread(client: CodexAppServerClient, threadId: string, send: () => Promise<CodexThreadStartResponse>): Promise<CodexThreadStartResponse> {
  try {
    return await send()
  } catch (error) {
    if (!(error instanceof CodexRpcError) || !/session \S+ is archived/i.test(error.message)) throw error
    log.info('codex_thread_unarchived', { sessionId: threadId })
    await client.request('thread/unarchive', { threadId })
    return send()
  }
}

const TOOL_LIST_CHANGES_SINCE_MINOR = 164
const THREAD_CONFIG = { 'features.concurrent_reasoning_summaries': true } as const

async function bareThreadConfig(client: CodexAppServerClient, cwd: string, webAccess: boolean): Promise<NonNullable<CodexThreadStartParams['config']>> {
  const config: NonNullable<CodexThreadStartParams['config']> = {
    project_doc_max_bytes: 0,
    'features.plugins': false,
    'features.apps': false,
    'skills.include_instructions': false,
    include_permissions_instructions: false,
    include_environment_context: false,
    include_apps_instructions: false,
    'features.shell_tool': false,
    'features.unified_exec': false,
    'features.view_image': false,
    'features.image_generation': false,
    'features.goals': false,
    'features.sleep_tool': false,
    web_search: webAccess ? 'live' : 'disabled',
  }
  try {
    const servers = (await client.request('config/read', { cwd: resolveHomePath(cwd) })).config.mcp_servers
    if (servers instanceof Object && !Array.isArray(servers)) {
      for (const name of Object.keys(servers)) config[`mcp_servers.${name}.enabled`] = false
    }
  } catch (err) {
    log.warn('bare_config_read_failed', { error: err instanceof Error ? err.message : String(err) })
  }
  return config
}

const CODEX_INDEX_READ_CONCURRENCY = 6
const CODEX_PLAN_SCAN_CONCURRENCY = 6

async function runWithConcurrency<T>(items: T[], limit: number, task: (item: T) => Promise<void>): Promise<void> {
  let cursor = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++
      await task(items[index])
    }
  })
  await Promise.all(workers)
}

const SEAT_CLIENT_IDLE_MS = 15 * 60_000
const SEAT_CLIENT_CAP = 8
const THREAD_IDLE_UNLOAD_MS = 10 * 60_000
const GOAL_REQUEST_TIMEOUT_MS = 10_000
const NEXT_GOAL_TURN_TIMEOUT_MS = 5_000
const BACKGROUND_COMMAND_CHECK_MS = 10_000
const STOP_CONFIRM_TIMEOUT_MS = 15_000

function isBackgroundTerminalThreadGone(cause: unknown): boolean {
  return cause instanceof CodexRpcError && /^thread not (found|loaded)\b/i.test(cause.message)
}

async function listBackgroundTerminalItems(client: CodexAppServerClient, threadId: string): Promise<Set<string>> {
  const liveItems = new Set<string>()
  let cursor: string | undefined
  try {
    do {
      const page = await client.request<
        { data: { itemId: string }[]; nextCursor: string | null },
        { threadId: string; cursor?: string }
      >('thread/backgroundTerminals/list', { threadId, cursor }, 10_000)
      for (const terminal of page.data) liveItems.add(terminal.itemId)
      cursor = page.nextCursor ?? undefined
    } while (cursor)
  } catch (error) {
    if (!isBackgroundTerminalThreadGone(error)) throw error
    liveItems.clear()
  }
  return liveItems
}

interface SeatClient {
  client: CodexAppServerClient
  historyReference?: string
  activeRuns: number
  idleTimer: ReturnType<typeof setTimeout> | null
}

const STATIC_CODEX_METADATA: Omit<AgentMetadata, 'models' | 'defaultModel'> = {
  id: 'codex',
  label: 'Codex',
  capabilities: {
    planMode: true,
    permissions: true,
    terminalResume: false,
    transport: 'codex-app-server',
  },
}

interface RunningCommand {
  threadId: string
  processId: string | null
  client: CodexAppServerClient
  command?: string
  isBackground: boolean
  waiting?: boolean
  isStopping?: boolean
  wasMissing?: boolean
}

type CodexRunHandle = RunHandle & {
  model: string
  client: CodexAppServerClient
  threadId: string | null
  turnId: string | null
  startedTurnId?: string
  reportStartupPhase?: (phase: ProviderStartupPhase) => void
  startupPhase?: ProviderStartupPhase
  mcpRun?: ReturnType<typeof mcpStartup.run>
  pendingMcp?: Map<string, Map<string, 'ready' | 'failed' | 'needs-auth'>>
  startingMcpServers?: Map<string, Set<string>>
  shouldRetryInterruptOnStart?: boolean
  permissionMode: PermissionMode
  interrupted: boolean
  lostAppServer?: boolean
  normalizer: CodexTurnNormalizer
  checkpoint: CheckpointTarget | null
  cwd: string
  skillFolders: string[]
  pendingSounds?: Promise<void>[]
  userMessagePreview: string
  turnTraceId: string | undefined
  toolAccess: RunToolAccess | null
  solusCalls: SolusCallItems
  approvalScope?: SolusApprovalScope
  persistent: boolean
  isCompaction: boolean
  stopTimer?: ReturnType<typeof setTimeout>
  goalResume?: Promise<void>
  endedTurnId?: string
  continuesAfterTurn?: Promise<boolean>
  actingScope: ActingScope | null
}

/** The gap after a run's turn, where Codex can start a goal turn before Solus decides who owns it. */
interface GoalGap {
  client: CodexAppServerClient
  endedTurnId: string
  nextTurnId: string | null
  isHeld: boolean
  messages: JsonRpcNotification[]
  onNextTurn: (() => void) | null
}

type CodexPrompt = Pick<AgentRunRequest, 'prompt' | 'imageAttachments' | 'fileAttachments'>
type CodexImageAttachment = NonNullable<PromptOptions['imageAttachments']>[number]

export class CodexBackend extends BaseAgentBackend<CodexRunHandle> implements AgentBackend {
  readonly id: AgentId = 'codex'
  get metadata(): AgentMetadata {
    return this.metadataFor(undefined)
  }

  metadataFor(seat: TurnSeat | undefined): AgentMetadata {
    const catalog = this.catalogs.get(seatKey(seat?.seat ?? HOST_LOGIN_SEAT))
    const models = catalog?.models ?? []
    const audioInput = models.filter(model => model.inputModalities?.includes('audio')).map(model => model.id)
    const managedPermissionModes = catalog?.managedModes
    const listed = {
      ...STATIC_CODEX_METADATA,
      ...providerModelsFor('codex'),
      capabilities: { ...STATIC_CODEX_METADATA.capabilities, audioInput, ...(managedPermissionModes && { managedPermissionModes }) },
    }
    const unlisted = unlistedCodexModelProfiles(models)
    return Object.keys(unlisted).length ? { ...listed, modelProfiles: unlisted } : listed
  }
  private readonly catalogs = new Map<string, { models?: Model[]; managedModes?: PermissionMode[]; read?: Promise<void> }>()
  private readonly managedModes = new Map<CodexAppServerClient, Promise<PermissionMode[] | undefined>>()
  readonly permissions: CodexPermissionResponder

  private client = getCodexAppServerClient()
  private seatClients = new Map<string, SeatClient>()
  private readonly processUpdate = new CodexProcessUpdate(
    () => [this.client, ...this.seatClients.values().map((entry) => entry.client)],
    (client) => this.hasProcessWork(client),
  )
  private readonly threadWriters = new CodexThreadWriters()
  private readerSeats: Pick<SeatManager, 'readerSeat' | 'homeFor'> | null = null
  private readonly idleThreads = new Map<CodexAppServerClient, Map<string, ReturnType<typeof setTimeout>>>()
  private readonly loadedThreads = new CodexLoadedThreads()
  private sessionByTurn = new Map<string, string>()
  private readonly turnOwners = new Map<string, CodexRunHandle>()
  private readonly unansweredStops = new Map<string, CodexAppServerClient>()
  private stopConfirmTimeoutMs = STOP_CONFIRM_TIMEOUT_MS
  private sessionByItem = new Map<string, string>()
  private readonly runningCommands = new Map<string, RunningCommand>()
  private backgroundCommandCheck: ReturnType<typeof setTimeout> | null = null
  private sessionByChildThread = new Map<string, string>()
  private readonly nativeChildren = new CodexNativeChildren({
    emit: (sessionId, event) => this.emit('normalized', sessionId, event),
    settled: (child) => this.onChildSettled(child),
    interrupt: (turn) => void this.requestInterrupt(turn).then((result) => {
      if (result !== 'sent') this.nativeChildren.abandonStop(turn.threadId)
    }),
  })
  private fileChangesByItem = new Map<string, unknown[]>()
  private sessionFolders: SessionFolderGate | null = null
  private goalHolds: GoalHoldGate | null = null
  private readonly goalGaps = new Map<string, GoalGap>()
  private fileChangeTurnByItem = new Map<string, string>()
  private planListCache = new MemoryCache<string, PlanDescriptor[]>({ ttlMs: 60_000, maxEntries: 64 })
  private sessionIndexRefresh: Promise<void> | null = null
  private sessionIndexRefreshTimer: ReturnType<typeof setTimeout> | null = null
  private readonly clientNumbers = new WeakMap<CodexAppServerClient, number>()
  private nextClientNumber = 0
  private readonly stopWatchingCommandStops: () => void

  constructor() {
    super()
    this.stopWatchingCommandStops = watchCommandStops((commandId) => {
      const command = this.runningCommands.get(commandId)
      if (!command) return
      const previous = command.isStopping
      command.isStopping = true
      return () => { command.isStopping = previous }
    })
    this.permissions = new CodexPermissionResponder()
    this.attachClient(this.client)
  }

  private askToolApproval(handle: CodexRunHandle, tool: AgentTool, input: ToolArguments, toolUseId: string | undefined): Promise<boolean> {
    if (handle.permissionMode === 'full-access') return Promise.resolve(true)
    const sessionId = handle.threadId
    if (!sessionId) return Promise.resolve(false)
    handle.sawPermissionRequest = true
    const questionId = `solus-tool-${randomUUID()}`
    return new Promise((resolve) => {
      this.permissions.add(questionId, { id: questionId, method: 'item/tool/call', params: {}, sessionId, execute: async (approved: boolean) => resolve(approved) }, handle.client)
      const toolInput = z.record(z.string(), z.json()).safeParse(input ?? {})
      this.emit('normalized', sessionId, {
        type: 'permission_request',
        questionId,
        toolName: tool.name,
        toolUseId,
        toolDescription: tool.description,
        toolInput: toolInput.success ? toolInput.data : {},
        options: [
          { id: 'accept', label: 'Allow', kind: 'allow' },
          { id: 'decline', label: 'Deny', kind: 'deny' },
        ],
      })
    })
  }

  private questionIdFor(client: CodexAppServerClient, requestId: string | number): string {
    let clientNumber = this.clientNumbers.get(client)
    if (clientNumber === undefined) {
      clientNumber = this.nextClientNumber++
      this.clientNumbers.set(client, clientNumber)
    }
    return codexQuestionId(clientNumber, requestId)
  }

  private attachClient(client: CodexAppServerClient): void {
    client.on('notification', (msg: JsonRpcNotification) => this.onNotification(msg, client))
    client.on('server-request', (msg: JsonRpcRequest) => this.onServerRequest(msg, client))
    client.on('error', (err: Error) => {
      this.failActiveRuns(client, err)
      for (const handle of this.pendingRuns) {
        if (handle.client !== client) continue
        handle._rejectRun(err)
        this.emit('error', null, err, handle)
      }
    })
    client.on('exit', () => {
      this.loadedThreads.clientGone(client)
      this.managedModes.delete(client)
      for (const [itemId, command] of this.runningCommands) {
        if (command.client === client) this.settleBackgroundCommand(itemId, command, 'killed')
      }
      this.nativeChildren.releaseClient(client)
      for (const [threadId, owner] of this.unansweredStops) {
        if (owner === client) this.unansweredStops.delete(threadId)
      }
      const exitErr = new Error('Codex app-server exited')
      this.failActiveRuns(client, exitErr)
      for (const handle of this.pendingRuns) {
        if (handle.client !== client) continue
        handle._rejectRun(exitErr)
        this.emit('error', handle.agentSessionId, exitErr, handle)
      }
    })
  }

  private failActiveRuns(client: CodexAppServerClient, error: Error): void {
    for (const [sessionId, handle] of this.activeRuns) {
      if (handle.client !== client) continue
      handle.lostAppServer = true
      this.forgetRoutingForSession(sessionId)
      if (handle.turnId) this.turnOwners.delete(handle.turnId)
      this.emit('error', sessionId, error, handle)
      this.finishRun(handle)
      handle._rejectRun(error)
    }
    this.clearIdleThreads(client)
  }

  private clientFor(seat: TurnSeat | undefined, runtime?: ProviderRuntime): CodexAppServerClient {
    if (!runtime && (!seat || seat.seat.kind === 'host-login')) return this.client
    const key = runtime?.key ?? seatKey(seat?.seat ?? HOST_LOGIN_SEAT)
    const existing = this.seatClients.get(key)
    if (existing) return existing.client
    if (this.seatClients.size >= SEAT_CLIENT_CAP) {
      const idle = [...this.seatClients.entries()].find(([, entry]) => entry.activeRuns === 0
        && !this.processUpdate.isHolding(entry.client) && !this.hasProcessWork(entry.client))
      if (!idle) throw new Error('Too many Codex seats are active on this host. Try again in a moment.')
      this.stopSeatClient(idle[0])
    }
    // Codex refuses to start when CODEX_HOME names a missing folder, and the host's own ~/.codex may not exist yet.
    const seatHome = seat?.seat.kind === 'host-login' ? undefined : seat?.home
    const client = new CodexAppServerClient({ codexHome: runtime?.homePath ?? seatHome, launch: runtime?.launch ?? seat?.launch, binaryPath: runtime?.binaryPath, launchArgs: runtime?.launchArgs })
    this.processUpdate.hold(client)
    this.attachClient(client)
    const entry: SeatClient = { client, historyReference: runtime?.historyReference, activeRuns: 0, idleTimer: null }
    this.seatClients.set(key, entry)
    this.armSeatIdle(key, entry)
    log.info('seat_app_server_started', { seat: key, pool: this.seatClients.size })
    return client
  }

  useReaderSeats(seats: Pick<SeatManager, 'readerSeat' | 'homeFor'>): void {
    this.readerSeats = seats
  }

  private async readerFor(threadId: string, options: { startSeatClient: boolean }): Promise<CodexAppServerClient> {
    const key = this.threadWriters.get(threadId)
    if (key?.startsWith('private-instance:')) return this.privateInstanceReader(key, options.startSeatClient)
    if (!key || key === seatKey(HOST_LOGIN_SEAT)) return this.client
    const running = this.seatClients.get(key)
    if (running) return running.client
    if (!options.startSeatClient || !this.readerSeats) return this.client
    try {
      const seat = await this.readerSeats.readerSeat(key, 'codex')
      if (seat) return this.clientFor(seat)
      log.warn('codex_history_reader_fallback', { sessionId: threadId, reason: 'seat_gone' })
    } catch (error) {
      log.warn('codex_history_reader_fallback', { sessionId: threadId, reason: error instanceof Error ? error.message : String(error) })
    }
    return this.client
  }

  private async privateInstanceReader(reference: string, startSeatClient: boolean): Promise<CodexAppServerClient> {
    const scope = requireActingScope('private provider history')
    if (!scope.personKey) throw new Error('Sign in to read private provider history.')
    const instanceId = providerHistoryInstanceId(reference, scope.personKey)
    const running = [...this.seatClients.values()].find((entry) => entry.historyReference === reference)
    if (running) return running.client
    if (!startSeatClient) throw new Error('Open this private provider session to load its preview.')
    if (!this.readerSeats) throw new Error('Private provider history is unavailable on this host.')
    const instance = privateProviderInstances().lookup(scope.personKey, instanceId)
    if (instance.provider !== 'codex') throw new Error('This history requires a Codex provider instance.')
    const home = this.readerSeats.homeFor(scope.identity.seat, 'codex')
    const runtime = instanceRuntime(instance, await scope.identity.launchOptions(), 0, home)
    runtime.homePath ??= home
    return this.clientFor(undefined, runtime)
  }

  private holdSeatClient(seat: TurnSeat | undefined, runPromise: Promise<void>, runtime?: ProviderRuntime): void {
    if (!seat && !runtime) return
    const key = runtime?.key ?? seatKey(seat?.seat ?? HOST_LOGIN_SEAT)
    const entry = this.seatClients.get(key)
    if (!entry) return
    entry.activeRuns += 1
    if (entry.idleTimer) { clearTimeout(entry.idleTimer); entry.idleTimer = null }
    void runPromise.finally(() => {
      entry.activeRuns = Math.max(0, entry.activeRuns - 1)
      if (entry.activeRuns === 0) this.armSeatIdle(key, entry)
    }).catch(() => {})
  }

  private armSeatIdle(userId: string, entry: SeatClient): void {
    if (entry.idleTimer) clearTimeout(entry.idleTimer)
    entry.idleTimer = setTimeout(() => {
      if (this.seatClients.get(userId) !== entry) return
      if (entry.activeRuns > 0 || this.processUpdate.isHolding(entry.client) || this.hasProcessWork(entry.client)) {
        this.armSeatIdle(userId, entry)
        return
      }
      this.stopSeatClient(userId)
    }, SEAT_CLIENT_IDLE_MS)
    entry.idleTimer.unref?.()
  }

  private stopSeatClient(userId: string): void {
    const entry = this.seatClients.get(userId)
    if (!entry) return
    if (entry.idleTimer) clearTimeout(entry.idleTimer)
    this.seatClients.delete(userId)
    this.managedModes.delete(entry.client)
    this.clearIdleThreads(entry.client)
    entry.client.shutdown()
    log.info('seat_app_server_stopped', { userId, pool: this.seatClients.size })
  }

  private armThreadIdle(client: CodexAppServerClient, threadId: string): void {
    this.clearThreadIdle(client, threadId)
    let timers = this.idleThreads.get(client)
    if (!timers) {
      timers = new Map()
      this.idleThreads.set(client, timers)
    }
    const timer = setTimeout(() => {
      this.clearThreadIdle(client, threadId)
      void this.unloadIdleThread(client, threadId)
    }, THREAD_IDLE_UNLOAD_MS)
    timer.unref?.()
    timers.set(threadId, timer)
  }

  private clearThreadIdle(client: CodexAppServerClient, threadId: string): void {
    const timers = this.idleThreads.get(client)
    const timer = timers?.get(threadId)
    if (!timers || !timer) return
    clearTimeout(timer)
    timers.delete(threadId)
    if (timers.size === 0) this.idleThreads.delete(client)
  }

  private clearIdleThreads(client: CodexAppServerClient): void {
    for (const timer of this.idleThreads.get(client)?.values() ?? []) clearTimeout(timer)
    this.idleThreads.delete(client)
  }

  private async unloadIdleThread(client: CodexAppServerClient, threadId: string): Promise<void> {
    const runs = [...this.activeRuns.values(), ...this.pendingRuns]
    if (runs.some((run) => run.client === client && run.threadId === threadId)) return
    if (this.hasBackgroundTasks(threadId)) return
    try {
      const { status } = await client.request('thread/unsubscribe', { threadId })
      this.loadedThreads.unloaded(client, threadId)
      log.info('codex_thread_unloaded', { sessionId: threadId, status })
    } catch (error) {
      log.warn('codex_thread_unload_failed', { sessionId: threadId, error: error instanceof Error ? error.message : String(error) })
    }
  }

  private async reloadForNewTools(handle: CodexRunHandle, threadId: string, threadDigest: string): Promise<void> {
    const loadedWith = this.loadedThreads.digestOf(handle.client, threadId)
    if (loadedWith === undefined || loadedWith === threadDigest) return
    const changesEnvironment = hasRunEnvironment(loadedWith) || hasRunEnvironment(threadDigest)
    if (this.hasBackgroundTasks(threadId)) {
      if (changesEnvironment) throw new Error('The background work of an earlier turn still runs, so this turn cannot get its own environment. Stop that work, then send the prompt again.')
      log.info('codex_thread_tools_kept', { sessionId: threadId, reason: 'background_tasks' })
      return
    }
    try {
      const closed = await unloadThread(handle.client, threadId)
      if (!closed && changesEnvironment) throw new Error('Codex did not close the earlier turn, so this turn cannot get its own environment. Send the prompt again.')
      this.loadedThreads.unloaded(handle.client, threadId)
      log.info('codex_thread_reloaded_for_tools', { sessionId: threadId, closed, known: loadedWith !== null })
    } catch (error) {
      log.warn('codex_thread_reload_failed', { sessionId: threadId, error: error instanceof Error ? error.message : String(error) })
      if (changesEnvironment) throw error
    }
  }

  useGoalHolds(holds: GoalHoldGate): void {
    this.goalHolds = holds
  }

  private isInTurn(handle: CodexRunHandle): boolean {
    return !!handle.turnId && handle.endedTurnId !== handle.turnId && !handle.interrupted && !handle.isCompaction
  }

  /**
   * Codex starts the next goal turn in the milliseconds after a turn ends. The run takes that turn over,
   * so its events, approvals, and Stop work as in the first turn. When the goal must wait, this pauses it
   * and stops that turn, because a turn without a run has no owner.
   */
  private async continuesGoal(handle: CodexRunHandle, endedTurnId: string): Promise<boolean> {
    const { threadId, sessionId, client } = handle
    const holds = this.goalHolds
    if (!holds || !threadId || !sessionId || !handle.persistent || handle.isCompaction) return false
    const gap: GoalGap = { client, endedTurnId, nextTurnId: null, isHeld: false, messages: [], onNextTurn: null }
    this.goalGaps.set(threadId, gap)
    try {
      await handle.goalResume
      const goal = await this.readGoal(client, threadId)
      const pause = goal?.status === 'active' ? await holds.pauseAfterTurn(sessionId, goal) : null
      if (goal?.status === 'active' && !pause && await this.takesOverNextTurn(handle, threadId, gap)) return true
      if (goal?.status === 'active') await this.holdGoal(handle, threadId, gap, pause?.waitsForPullRequest ?? false)
    } catch (error) {
      holds.release(threadId)
      log.warn('codex_goal_hold_failed', { sessionId, error: error instanceof Error ? error.message : String(error) })
    }
    if (!gap.isHeld && this.goalGaps.get(threadId) === gap) this.goalGaps.delete(threadId)
    return false
  }

  private async holdGoal(handle: CodexRunHandle, threadId: string, gap: GoalGap, waitsForPullRequest: boolean): Promise<void> {
    const { client } = handle
    // A person can pause the goal while the run waits for its next turn.
    const goal = await this.readGoal(client, threadId)
    if (goal?.status !== 'active') return
    if (!handle.interrupted) this.goalHolds?.hold(goal, waitsForPullRequest)
    await client.request('thread/goal/set', { threadId, status: 'paused' }, GOAL_REQUEST_TIMEOUT_MS)
    gap.isHeld = true
    if (gap.nextTurnId) await this.requestInterrupt({ client, sessionId: threadId, threadId, turnId: gap.nextTurnId })
  }

  private nextGoalTurn(gap: GoalGap, signal: AbortSignal): Promise<string | null> {
    if (signal.aborted) return Promise.resolve(null)
    if (gap.nextTurnId) return Promise.resolve(gap.nextTurnId)
    return new Promise((resolve) => {
      const settle = () => {
        clearTimeout(timer)
        signal.removeEventListener('abort', settle)
        gap.onNextTurn = null
        resolve(signal.aborted ? null : gap.nextTurnId)
      }
      const timer = setTimeout(settle, NEXT_GOAL_TURN_TIMEOUT_MS)
      signal.addEventListener('abort', settle)
      gap.onNextTurn = settle
    })
  }

  private async takesOverNextTurn(handle: CodexRunHandle, threadId: string, gap: GoalGap): Promise<boolean> {
    // Codex does not continue a goal in plan mode.
    if (handle.permissionMode === 'plan') return false
    const turnId = await this.nextGoalTurn(gap, handle.abortController.signal)
    if (!turnId || this.activeRuns.get(threadId) !== handle) return false
    this.goalGaps.delete(threadId)
    handle.turnId = turnId
    this.turnOwners.set(turnId, handle)
    log.info('codex_goal_continued', { sessionId: handle.sessionId, turnId })
    for (const msg of gap.messages) this.onNotification(msg, gap.client)
    return true
  }

  /** A host that stopped during a goal turn leaves the goal active, and Codex continues it as soon as the thread loads. */
  private async holdUnownedGoal(handle: CodexRunHandle, threadId: string): Promise<void> {
    const holds = this.goalHolds
    if (!holds || !handle.persistent) return
    try {
      const goal = await this.readGoal(handle.client, threadId)
      if (goal?.status !== 'active') return
      holds.hold(goal, false)
      await handle.client.request('thread/goal/set', { threadId, status: 'paused' }, GOAL_REQUEST_TIMEOUT_MS)
    } catch (error) {
      log.warn('codex_goal_hold_failed', { sessionId: handle.sessionId, error: error instanceof Error ? error.message : String(error) })
    }
  }

  private async resumeHeldGoal(handle: CodexRunHandle, threadId: string): Promise<void> {
    const { client } = handle
    try {
      const goal = await this.readGoal(client, threadId)
      if (goal?.status === 'paused') {
        if (handle.abortController.signal.aborted) return
        await client.request('thread/goal/set', { threadId, status: 'active' }, GOAL_REQUEST_TIMEOUT_MS)
      }
      this.goalHolds?.release(threadId)
      if (goal?.status === 'paused' && handle.abortController.signal.aborted) {
        await client.request('thread/goal/set', { threadId, status: 'paused' }, GOAL_REQUEST_TIMEOUT_MS)
      }
    } catch (error) {
      log.warn('codex_goal_resume_failed', { sessionId: handle.sessionId, error: error instanceof Error ? error.message : String(error) })
    }
  }

  private async readGoal(client: CodexAppServerClient, threadId: string): Promise<ThreadGoal | null> {
    return normalizeThreadGoal((await client.request('thread/goal/get', { threadId }, GOAL_REQUEST_TIMEOUT_MS)).goal)
  }

  private isGoalGapTurn(msg: JsonRpcNotification, params: any, client: CodexAppServerClient): boolean {
    const threadId = optionalString(params?.threadId)
    const turnId = optionalString(params?.turnId) ?? optionalString(params?.turn?.id)
    const gap = threadId ? this.goalGaps.get(threadId) : undefined
    if (!threadId || !turnId || !gap || gap.client !== client || gap.endedTurnId === turnId) return false
    if (msg.method === 'turn/started') {
      gap.nextTurnId = turnId
      if (gap.isHeld) void this.requestInterrupt({ client, sessionId: threadId, threadId, turnId })
    }
    if (!gap.isHeld) gap.messages.push(msg)
    gap.onNextTurn?.()
    return true
  }

  useSessionFolders(folders: SessionFolderGate): void {
    this.sessionFolders = folders
    this.permissions.onAcceptedForSession = (req) => {
      const handle = req.sessionId ? this.activeRuns.get(req.sessionId) : undefined
      const paths = handle?.sessionId ? this.approvalPathsOf(req.method, req.params, handle) : null
      if (handle?.sessionId && paths) folders.attachAllowed(handle.sessionId, paths)
    }
  }

  private writesInSessionFolders(handle: CodexRunHandle | undefined, method: string, params: any): boolean {
    const folders = this.sessionFolders
    const sessionId = handle?.sessionId
    if (!handle || !folders || !sessionId || (handle.permissionMode !== 'accept-edits' && handle.permissionMode !== 'auto')) return false
    const paths = this.approvalPathsOf(method, params, handle)
    return !!paths && paths.every((path) => folders.grantedFolderOf(sessionId, path) !== null)
  }

  private approvalPathsOf(method: string, params: any, handle: CodexRunHandle): string[] | null {
    const itemId = optionalString(params?.itemId)
    return approvalPaths(method, params, itemId ? this.fileChangesByItem.get(itemId) : undefined, resolveHomePath(handle.cwd))
  }

  startRun(request: AgentRunRequest, sessionState?: AgentRunSessionState): RunHandle {
    const conversation = request.conversation ?? { kind: 'start' }
    if (request.operation === 'compact') {
      if (conversation.kind !== 'resume' || !conversation.threadId) {
        throw new Error('Send a first message before you compact this session.')
      }
      if (this.isSessionRunning(conversation.threadId) || this.pendingRuns.some((run) => run.threadId === conversation.threadId)) {
        throw new Error('Wait for the current turn to finish before you compact this session.')
      }
    }
    const abortController = new AbortController()
    const client = this.clientFor(request.seat, request.providerRuntime)
    let handle!: CodexRunHandle
    const solusCalls = new SolusCallItems()
    const toolAccess = request.tools.length > 0 ? bindRunTools({
      tools: request.tools,
      context: {
        provider: 'codex',
        cwd: resolveHomePath(request.cwd),
        sessionId: () => handle?.sessionId,
        abortSignal: abortController.signal,
        emit: (event) => this.emit('normalized', handle?.agentSessionId ?? null, event),
      },
      permissionMode: () => handle.permissionMode,
      approve: (tool, input, toolUseId) => this.askToolApproval(handle, tool, input, toolUseId),
      toolUseIdOf: (toolName, input) => solusCalls.claim(toolName, JSON.stringify(input ?? {})),
      toolChanges: request.toolChanges,
    }, sessionState?.sessionId) : null

    let _resolveRun!: () => void
    let _rejectRun!: (err: Error) => void
    const runPromise = new Promise<void>((res, rej) => { _resolveRun = res; _rejectRun = rej })

    handle = {
      mcpRun: request.bare ? undefined : mcpStartup.run(seatKey(request.seat?.seat ?? HOST_LOGIN_SEAT), 'codex', resolveHomePath(request.cwd)),
      agentSessionId: conversation.kind === 'resume' ? conversation.threadId : null,
      sessionId: sessionState?.sessionId,
      persistence: request.persistence,
      client,
      model: this.resolveModel(request.model),
      threadId: conversation.kind === 'fork' ? conversation.sourceThreadId : conversation.kind === 'resume' ? conversation.threadId : null,
      turnId: null,
      reportStartupPhase: sessionState?.reportStartupPhase,
      startedAt: Date.now(),
      toolCallCount: 0,
      sawPermissionRequest: false,
      permissionDenials: [],
      abortController,
      runPromise,
      _resolveRun,
      _rejectRun,
      permissionMode: request.permissionMode,
      interrupted: false,
      normalizer: new CodexTurnNormalizer({ planMode: request.permissionMode === 'plan' }),
      checkpoint: request.persistence === 'session' && request.operation !== 'compact' && sessionState
        ? { sessionId: sessionState.sessionId, workTree: request.cwd, folders: () => this.sessionFolders?.checkpointTargets(sessionState.sessionId) ?? [] }
        : null,
      cwd: resolveHomePath(request.cwd),
      skillFolders: (request.additionalDirectories ?? []).map(resolveHomePath).filter((path) => basename(path) !== '.git'),
      userMessagePreview: request.prompt.slice(0, 80),
      turnTraceId: sessionState?.turnTraceId,
      toolAccess,
      solusCalls,
      releaseTools: toolAccess?.release,
      persistent: request.persistence === 'session',
      isCompaction: request.operation === 'compact',
      actingScope: captureActingScope(),
    }

    if (handle.threadId) this.clearThreadIdle(client, handle.threadId)
    this.pendingRuns.push(handle)
    this.holdSeatClient(request.seat, runPromise, request.providerRuntime)
    void this.run(handle, request)
    return handle
  }

  private async run(
    handle: CodexRunHandle,
    requested: AgentRunRequest,
  ): Promise<void> {
    try {
      const request = await this.withManagedMode(handle, requested)
      const conversation = request.conversation ?? { kind: 'start' }
      let threadId = handle.threadId
      const model = handle.model
      const reasoningEffort = request.reasoningEffort ?? 'high'
      const tools = enabledAgentTools(request.tools)
      const developerInstructions = [
        request.systemPrompt?.trim(),
        runtimeInstructions({
          harness: 'Codex',
          model,
          reasoningEffort,
          workingDirectory: request.cwd,
          delegationInstructions: request.delegationInstructions,
          hasDefaultWorkerModel: request.hasDefaultWorkerModel,
          project: request.project,
          projectInstructions: request.projectInstructions,
        }, tools, request.integrationInstructions),
      ].filter(Boolean).join('\n\n')
      const [cliSkipConfig, asyncCompaction] = await Promise.all([
        readCodexSkipConfig(handle.client, handle.cwd, request),
        codexAsyncCompaction(handle.client, handle.cwd, !!request.providerRuntime?.backgroundCompactionOff),
      ])
      for (const name of handle.mcpRun?.disabled() ?? []) cliSkipConfig[`mcp_servers.${name}.enabled`] = false
      const config: NonNullable<CodexThreadStartParams['config']> = {
        ...THREAD_CONFIG,
        'features.async_compaction': asyncCompaction,
        [`shell_environment_policy.set.${RUNNING_SERVER_SESSION_ENV}`]: handle.sessionId ?? '',
        [`shell_environment_policy.set.${RUNNING_SERVER_PROVIDER_ENV}`]: 'codex',
      }
      const takesToolChanges = isCodexRelease(handle.client.version, TOOL_LIST_CHANGES_SINCE_MINOR)
      if (takesToolChanges) config['features.mcp_tool_list_changed'] = true
      for (const [name, value] of Object.entries(request.environment ?? {})) config[`shell_environment_policy.set.${name}`] = value
      const approvalScope = solusApprovalScope(request, handle.actingScope?.personKey, tools)
      const approvalTools = approvalScope?.project.tools
      const toolsDigest = handle.toolAccess ? codexToolsDigest(tools, request.integrationInstructions, cliSkipConfig, approvalTools) : ''
      const threadDigest = withEnvironmentDigest(toolsDigest, request.environment)
      if (handle.toolAccess) Object.assign(config, codexSolusServers(handle.toolAccess, tools, toolsDigest, approvalTools))
      const threadConfig: CodexThreadStartParams = {
        model,
        serviceTier: request.fastMode ? 'fast' : null,
        cwd: resolveHomePath(request.cwd),
        approvalPolicy: approvalPolicyFor(request.permissionMode),
        approvalsReviewer: approvalsReviewerFor(request.permissionMode),
        experimentalRawEvents: false,
        persistExtendedHistory: request.persistence === 'session',
        ephemeral: request.persistence === 'ephemeral',
        config: request.bare ? { ...config, ...await bareThreadConfig(handle.client, handle.cwd, request.bare.webAccess) } : { ...config, ...cliSkipConfig },
      }
      threadConfig.developerInstructions = developerInstructions

      if (threadId && !(conversation.kind === 'fork' && conversation.pointId)) await this.forceStopUnansweredTurn(threadId)

      if (handle.reportStartupPhase || handle.mcpRun) handle.startingMcpServers = new Map()
      let response: CodexThreadStartResponse
      if (conversation.kind === 'fork' && threadId) {
        const sourceThreadId = threadId
        let lastTurnId = conversation.pointId
        if (!lastTurnId && conversation.excludeLatestTurn) {
          const turns = await this.readThreadTurns(handle.client, threadId)
          const activeTurnId = this.activeRuns.get(threadId)?.turnId ?? null
          lastTurnId = codexForkCutoffTurnId(turns, activeTurnId)
        }
        response = await withUnarchivedThread(handle.client, sourceThreadId, () => handle.client.request<CodexThreadStartResponse>('thread/fork', {
          threadId: sourceThreadId,
          lastTurnId,
          developerInstructions,
          config: { ...config, ...cliSkipConfig },
        }))
        threadId = response.thread.id
        this.loadedThreads.loadedWith(handle.client, threadId, threadDigest)
      } else if (!threadId) {
        response = await handle.client.request<CodexThreadStartResponse>('thread/start', { ...threadConfig, reasoning_effort: reasoningEffort })
        threadId = response.thread.id
        this.loadedThreads.loadedWith(handle.client, threadId, threadDigest)
      } else {
        const resumedThreadId = threadId
        if (!handle.isCompaction) await this.reloadForNewTools(handle, resumedThreadId, threadDigest)
        const wasLoaded = this.loadedThreads.digestOf(handle.client, resumedThreadId) !== undefined
        if (!wasLoaded) await this.holdUnownedGoal(handle, resumedThreadId)
        response = await withUnarchivedThread(handle.client, resumedThreadId, async () => {
          this.reportStartup(handle, 'resuming')
          try {
            return await handle.client.request<CodexThreadResumeResponse, CodexThreadResumeParams>('thread/resume', handle.isCompaction ? { threadId: resumedThreadId, excludeTurns: true } : {
              threadId: resumedThreadId,
              excludeTurns: true,
              ...threadConfig,
            })
          } finally {
            this.reportStartup(handle, handle.startingMcpServers?.get(resumedThreadId)?.size ? 'mcp' : 'waiting')
          }
        })
        threadId = response.thread.id || threadId
        if (handle.isCompaction) this.loadedThreads.loadedUnknown(handle.client, threadId)
        else if (!wasLoaded) this.loadedThreads.loadedWith(handle.client, threadId, threadDigest)
      }

      if (request.persistence !== 'ephemeral') {
        try {
          this.threadWriters.record(threadId, request.providerRuntime?.historyReference ?? seatKey(request.seat?.seat ?? HOST_LOGIN_SEAT))
        } catch (error) {
          log.warn('codex_thread_writer_record_failed', { sessionId: threadId, error: error instanceof Error ? error.message : String(error) })
        }
      }

      if (toolsDigest && this.loadedThreads.digestOf(handle.client, threadId) === threadDigest) handle.approvalScope = approvalScope
      handle.threadId = threadId
      if (takesToolChanges && !handle.isCompaction) {
        const loadedThreadId = threadId
        // The thread no longer holds the tools of its digest, so the next turn must reload it.
        handle.toolAccess?.followToolChanges(() => this.loadedThreads.loadedWith(handle.client, loadedThreadId, null))
      }
      for (const [name, status] of handle.pendingMcp?.get(threadId) ?? []) handle.mcpRun?.report(name, status)
      handle.pendingMcp = undefined
      const startingServers = handle.startingMcpServers?.get(threadId)
      handle.startingMcpServers?.clear()
      if (startingServers?.size) {
        handle.startingMcpServers?.set(threadId, startingServers)
        this.reportStartup(handle, 'mcp')
      }
      this.promoteToActive(handle, threadId)

      if (!handle.isCompaction || !handle.abortController.signal.aborted) {
        this.emitThreadSessionInit(threadId, threadId, model, response)
        this.announceManagedMode(threadId, requested, request)
      }

      if (handle.isCompaction) {
        if (handle.abortController.signal.aborted) {
          this.finishRun(handle)
          handle._resolveRun()
          this.emit('exit', threadId, null, 'SIGINT', handle)
          return
        }
        this.goalGaps.delete(threadId)
        const params: ThreadCompactStartParams = { threadId }
        await handle.client.request('thread/compact/start', params)
        return
      }

      const [, summary, input] = await Promise.all([
        handle.checkpoint ? beginTurnCheckpoint(handle.checkpoint) : Promise.resolve(),
        handle.client.request('config/read', { cwd: resolveHomePath(request.cwd) })
          .then(response => response?.config?.model_reasoning_summary ?? 'auto' as const)
          .catch(() => 'auto' as const),
        this.buildTurnInput(handle, request),
      ])

      if (handle.lostAppServer) return
      if (handle.abortController.signal.aborted) {
        this.finishRun(handle)
        handle._resolveRun()
        this.emit('exit', threadId, null, 'SIGINT', handle)
        return
      }

      const isPlanMode = request.permissionMode === 'plan' && !request.unattended
      const collaborationMode = isPlanMode ? 'plan' : 'default'
      const collaborationReasoningEffort = isPlanMode ? 'medium' : reasoningEffort
      const turnParams: CodexTurnStartParams = {
        threadId,
        input,
        cwd: resolveHomePath(request.cwd),
        approvalPolicy: approvalPolicyFor(request.permissionMode),
        approvalsReviewer: approvalsReviewerFor(request.permissionMode),
        sandboxPolicy: sandboxPolicyFor(request.permissionMode, (request.additionalDirectories ?? []).map(resolveHomePath)),
        model,
        serviceTier: request.fastMode ? 'fast' : null,
        summary,
        reasoning_effort: reasoningEffort,
        collaborationMode: { mode: collaborationMode, settings: {
          model,
          reasoning_effort: collaborationReasoningEffort,
        }}
      }
      if (request.outputSchema) turnParams.outputSchema = JSON.parse(JSON.stringify(request.outputSchema))
      this.goalGaps.delete(threadId)
      const turn = await handle.client.request<CodexTurnStartResponse>('turn/start', turnParams)
      const turnId = turn.turn.id
      const owner = this.turnOwners.get(turnId)
      if (owner && owner !== handle && owner.client === handle.client && owner.threadId === threadId) {
        log.warn('turn_start_turn_mismatch', { sessionId: threadId, turnId })
        throw new Error(`Codex answered with turn ${turnId}, which an earlier run started. Stop the session, then send the prompt again.`)
      }

      this.finishStartup(handle)
      handle.turnId = turnId
      this.turnOwners.set(turnId, handle)
      this.sessionByTurn.set(turnId, threadId)
      if (handle.abortController.signal.aborted) this.requestTurnInterrupt(handle)
      if (this.goalHolds?.isHeld(threadId)) handle.goalResume = this.resumeHeldGoal(handle, threadId)
    } catch (err: any) {
      if (handle.lostAppServer) return
      const sessionId = handle.agentSessionId
      if (sessionId) this.forgetRoutingForSession(sessionId)
      if (handle.turnId) this.turnOwners.delete(handle.turnId)
      const failure = err instanceof Error ? err : new Error(String(err))
      this.emit('error', sessionId, failure, handle)
      this.finishRun(handle)
      handle._rejectRun(failure)
    }
  }

  private emitThreadSessionInit(
    sessionId: string,
    threadId: string,
    model: string,
    response?: CodexThreadStartResponse,
  ): void {
    this.emit('normalized', sessionId, {
      type: 'session_init',
      sessionId: threadId,
      model: response?.model || model,
      skills: [],
    } satisfies NormalizedEvent)
  }

  override cancelSession(sessionId: string): boolean {
    let isStoppingWork = false
    for (const [itemId, command] of this.runningCommands) {
      if (command.threadId !== sessionId) continue
      void this.stopCommand(itemId, command)
      isStoppingWork = true
    }
    for (const turn of this.nativeChildren.runningTurnsOf(sessionId)) {
      void this.requestInterrupt(turn)
      isStoppingWork = true
    }
    for (const stop of this.nativeChildren.stopsOf(sessionId)) {
      void this.stopChild(stop)
      isStoppingWork = true
    }
    const handle = this.activeRuns.get(sessionId)
    if (!handle) return isStoppingWork
    if (handle.interrupted) {
      this.settleUnansweredStop(handle, true)
      return true
    }
    handle.abortController.abort()
    handle.interrupted = true
    handle.normalizer.interrupt()
    this.requestTurnInterrupt(handle)
    handle.stopTimer = setTimeout(() => this.settleUnansweredStop(handle, false), this.stopConfirmTimeoutMs)
    handle.stopTimer.unref?.()
    return true
  }

  private requestTurnInterrupt(handle: CodexRunHandle): void {
    const { threadId, turnId } = handle
    if (!threadId || !turnId) return
    const hadStarted = handle.startedTurnId === turnId
    handle.client.request('turn/interrupt', { threadId, turnId }, 10_000).catch((error: Error) => {
      if (!hadStarted && error.message === 'no active turn to interrupt' && this.activeRuns.get(threadId) === handle) {
        if (handle.startedTurnId === turnId) this.requestTurnInterrupt(handle)
        else handle.shouldRetryInterruptOnStart = true
        return
      }
      log.warn('turn_interrupt_failed', { sessionId: threadId, turnId, error: error.message })
    })
  }

  private reportStartup(handle: CodexRunHandle, phase: ProviderStartupPhase): void {
    if (!handle.reportStartupPhase || handle.startupPhase === phase || handle.abortController.signal.aborted) return
    handle.startupPhase = phase
    handle.reportStartupPhase(phase)
  }

  private finishStartup(handle: CodexRunHandle): void {
    if (!handle.startingMcpServers) return
    handle.startingMcpServers = undefined
    this.reportStartup(handle, 'waiting')
  }

  private onTurnStarted(handle: CodexRunHandle, turnId: string): void {
    if (handle.turnId && handle.turnId !== turnId) return
    handle.startedTurnId = turnId
    this.finishStartup(handle)
    if (handle.isCompaction && !handle.turnId) {
      handle.turnId = turnId
      this.turnOwners.set(turnId, handle)
      if (handle.interrupted) this.requestTurnInterrupt(handle)
    } else if (handle.shouldRetryInterruptOnStart && handle.turnId === turnId) {
      handle.shouldRetryInterruptOnStart = false
      this.requestTurnInterrupt(handle)
    }
  }

  private settleUnansweredStop(handle: CodexRunHandle, isForced: boolean): void {
    clearTimeout(handle.stopTimer)
    const threadId = handle.threadId
    if (!threadId || this.activeRuns.get(threadId) !== handle) return
    log.warn(isForced ? 'codex_stop_forced' : 'codex_stop_unanswered', { sessionId: threadId, turnId: handle.turnId, timeoutMs: this.stopConfirmTimeoutMs })
    this.unansweredStops.set(threadId, handle.client)
    if (isForced) void this.forceStopUnansweredTurn(threadId)
    const finish = () => this.finishCompletedTurn(handle, [], true, null, 'SIGINT', handle.turnId)
    void (handle.actingScope ? withActingScope(handle.actingScope, finish) : finish())
  }

  private async forceStopUnansweredTurn(threadId: string): Promise<void> {
    const client = this.unansweredStops.get(threadId)
    if (!client) return
    this.unansweredStops.delete(threadId)
    try {
      const { status } = await client.request('thread/unsubscribe', { threadId })
      this.loadedThreads.unloaded(client, threadId)
      log.info('codex_stopped_thread_unloaded', { sessionId: threadId, status })
    } catch (error) {
      log.warn('codex_stopped_thread_unload_failed', { sessionId: threadId, error: error instanceof Error ? error.message : String(error) })
    }
  }

  async steerSession(
    sessionId: string,
    options: CodexPrompt & { requireReady?: boolean },
  ): Promise<RunHandle | null> {
    const handle = this.activeRuns.get(sessionId)
    if (!handle?.threadId || !handle.turnId || handle.isCompaction) return null

    const expectedTurnId = handle.turnId
    const params: CodexTurnSteerParams = {
      threadId: handle.threadId,
      expectedTurnId,
      input: await this.buildTurnInput(handle, options),
    }
    // Codex accepts skill items on turn/steer but only loads their instructions on turn/start.
    if (params.input.some(item => item.type === 'skill')) return null

    if (options.requireReady && (handle.abortController.signal.aborted || this.activeRuns.get(sessionId) !== handle
      || handle.turnId !== expectedTurnId || handle.isCompaction)) return null
    try {
      const response = await handle.client.request<CodexTurnSteerResponse>('turn/steer', params)
      if (response.turnId !== expectedTurnId) {
        log.warn('steer_turn_mismatch', { turnId: response.turnId, expectedTurnId })
        if (options.requireReady) throw new Error('The provider did not confirm the expected turn. Check the session before retrying.')
        return null
      }
      log.info('steer_accepted', { sessionId, expectedTurnId })
      return handle
    } catch (error) {
      if (error instanceof Error && isSteerTurnBoundaryError(error)) {
        log.info('steer_rejected', { sessionId, error: error instanceof Error ? error.message : String(error) })
        return null
      }
      throw error
    }
  }

  protected override finishRun(handle: CodexRunHandle): void {
    clearTimeout(handle.stopTimer)
    const pendingIndex = this.pendingRuns.indexOf(handle)
    if (pendingIndex !== -1) this.pendingRuns.splice(pendingIndex, 1)
    super.finishRun(handle)
    if (handle.threadId) this.armThreadIdle(handle.client, handle.threadId)
  }

  protected override _errorMessage(_exitCode: number | null): string {
    return 'Codex run failed'
  }

  private hasProcessWork(client: CodexAppServerClient): boolean {
    return !client.canStopForUpdate
      || this.activeRuns.values().some((run) => run.client === client)
      || this.pendingRuns.some((run) => run.client === client)
      || this.unansweredStops.values().some((owner) => owner === client)
      || this.runningCommands.values().some((command) => command.client === client)
      || this.nativeChildren.hasWorkOn(client)
      || this.permissions.hasPendingOn(client)
  }

  async activateRelease(update: CodexReleaseUpdate): Promise<void> {
    await this.processUpdate.activate(update)
    this.catalogs.clear()
    this.managedModes.clear()
    if (this.client.hasStarted) void this.refreshModels()
  }

  shutdown(): void {
    this.processUpdate.stop()
    this.stopWatchingCommandStops()
    if (this.backgroundCommandCheck) clearTimeout(this.backgroundCommandCheck)
    this.backgroundCommandCheck = null
    this.runningCommands.clear()
    if (this.sessionIndexRefreshTimer) {
      clearTimeout(this.sessionIndexRefreshTimer)
      this.sessionIndexRefreshTimer = null
    }
    for (const userId of Array.from(this.seatClients.keys())) this.stopSeatClient(userId)
    this.clearIdleThreads(this.client)
    this.nativeChildren.clear()
    this.client.shutdown()
  }

  forgetModels(seat: TurnSeat): void {
    if (this.catalogs.delete(seatKey(seat.seat))) this.emit('models-reported')
  }

  refreshModels(seat?: TurnSeat): Promise<void> {
    const key = seatKey(seat?.seat ?? HOST_LOGIN_SEAT)
    const catalog = this.catalogs.get(key) ?? {}
    if (catalog.read) return catalog.read
    this.catalogs.set(key, catalog)
    catalog.read = Promise.resolve().then(() => {
      const client = this.clientFor(seat)
      this.managedModes.delete(client)
      return Promise.all([listCodexModels(client, false, 5000), this.managedModesOf(client)])
    }).then(([models, managedModes]) => {
      if (this.catalogs.get(key) !== catalog) return
      catalog.models = models
      catalog.managedModes = managedModes
      if (key === seatKey(HOST_LOGIN_SEAT)) rememberCodexModels(models)
      this.emit('models-reported')
    }).catch(error => {
      if (this.catalogs.get(key) === catalog) {
        this.catalogs.delete(key)
        if (catalog.models) this.emit('models-reported')
      }
      log.warn('codex_model_list_failed', { error: error instanceof Error ? error.message : String(error) })
    }).finally(() => { catalog.read = undefined })
    return catalog.read
  }

  private managedModesOf(client: CodexAppServerClient): Promise<PermissionMode[] | undefined> {
    let read = this.managedModes.get(client)
    if (!read) {
      read = readCodexManagedModes(client)
      this.managedModes.set(client, read)
    }
    return read
  }

  private async withManagedMode(handle: CodexRunHandle, request: AgentRunRequest): Promise<AgentRunRequest> {
    const permissionMode = managedPermissionMode(request.permissionMode, await this.managedModesOf(handle.client))
    if (permissionMode === request.permissionMode) return request
    log.info('codex_permission_mode_lowered', { sessionId: handle.sessionId, requested: request.permissionMode, permissionMode })
    handle.permissionMode = permissionMode
    handle.normalizer = new CodexTurnNormalizer({ planMode: permissionMode === 'plan' })
    return { ...request, permissionMode }
  }

  private announceManagedMode(threadId: string, requested: AgentRunRequest, request: AgentRunRequest): void {
    if (request.permissionMode === requested.permissionMode) return
    this.emit('normalized', threadId, { type: 'permission_mode_changed', permissionMode: request.permissionMode })
  }

  private async refreshSessionIndex(): Promise<void> {
    if (this.sessionIndexRefresh) return this.sessionIndexRefresh
    this.sessionIndexRefresh = this.refreshSessionIndexOnce()
    try {
      await this.sessionIndexRefresh
    } finally {
      this.sessionIndexRefresh = null
    }
  }

  requestSessionIndexRefresh(): void {
    if (!this.client.hasStarted) return
    if (!this.catalogs.has(seatKey(HOST_LOGIN_SEAT))) void this.refreshModels()
    if (this.sessionIndexRefreshTimer) return
    this.sessionIndexRefreshTimer = setTimeout(() => {
      this.sessionIndexRefreshTimer = null
      void this.refreshSessionIndex().catch((err) => {
        log.warn('session_index_refresh_failed', { error: err instanceof Error ? err.message : String(err) })
      })
    }, 2000)
    this.sessionIndexRefreshTimer.unref?.()
  }

  private async refreshSessionIndexOnce(): Promise<void> {
    const watermark = getCodexSessionIndexWatermark()
    const changedThreads: CodexThreadSummary[] = []
    let newestTimestamp = watermark ?? 0
    let cursor: string | null | undefined = null

    do {
      const response: CodexThreadListResponse = await this.client.request('thread/list', {
        cursor,
        limit: 100,
        sortKey: 'updated_at',
        sortDirection: 'desc',
        useStateDbOnly: true,
      })
      let oldestTimestamp = Number.POSITIVE_INFINITY
      for (const thread of response.data ?? []) {
        const timestamp = toEpochMs(thread.updatedAt ?? thread.createdAt)
        newestTimestamp = Math.max(newestTimestamp, timestamp)
        oldestTimestamp = Math.min(oldestTimestamp, timestamp)
        if (watermark === null || timestamp >= watermark) changedThreads.push(thread)
      }
      cursor = response.nextCursor
      if (watermark !== null && oldestTimestamp < watermark) break
    } while (cursor)

    const candidates = changedThreads.filter((thread) => thread.id && thread.cwd)
    const candidateIds = candidates.map((thread) => thread.id!)
    const indexedTimestamps = getIndexedCodexSessionTimestamps(candidateIds)
    const withMessages = getCodexSessionsWithMessages(candidateIds)
    const sessions = await Promise.all(
      candidates
        .filter((thread) => {
          const indexedTimestamp = indexedTimestamps.get(thread.id!)
          return indexedTimestamp === undefined ||
            toEpochMs(thread.updatedAt ?? thread.createdAt) > indexedTimestamp ||
            !withMessages.has(thread.id!)
        })
        .map((thread) => this.threadToSessionMeta(thread, thread.cwd!, { scanActivity: false })),
    )
    if (sessions.length > 0) {
      await cacheIndexedSessions(sessions)
      const threadsById = new Map(candidates.map((thread) => [thread.id!, thread]))
      const planAnnotations = await loadAllAnnotations(ANY_ORGANIZATION)
      await runWithConcurrency(sessions, CODEX_INDEX_READ_CONCURRENCY, async (session) => {
        try {
          const thread = threadsById.get(session.sessionId)
          if (thread) {
            const plans = await scanCodexPlans(thread, planAnnotations)
            await replaceIndexedPlansForThread('codex', session.sessionId, plans.map(indexedCodexPlan))
          }
          const turns = await this.readThreadTurns(this.client, session.sessionId)
          const messages: SessionLoadMessage[] = []
          this.appendCodexTurnMessages(messages, turns)
          indexSessionMessages(
            session.sessionId,
            messages.filter((message) =>
              (message.role === 'user' || message.role === 'assistant') &&
              message.content.trim(),
            ),
          )
        } catch (err) {
          log.warn('message_index_failed', {
            sessionId: session.sessionId,
            error: err instanceof Error ? err.message : String(err),
          })
        }
      })
    }
    if (newestTimestamp > 0) setCodexSessionIndexWatermark(newestTimestamp)
    if (sessions.length === 0) return

    this.emit('session-index-updated', {
      provider: 'codex',
      projectPaths: [...new Set(sessions.map((session) => session.cwd))],
      sessionIds: sessions.map((session) => session.sessionId),
    } satisfies SessionIndexUpdatedEvent)
  }

  private async threadToSessionMeta(
    thread: CodexThreadSummary,
    projectPath?: string,
    options: { scanActivity?: boolean } = {},
  ): Promise<SessionMeta> {
    if (thread.id && thread.path) {
      const writerKey = this.threadWriters.get(thread.id)
      if (!writerKey?.startsWith('private-instance:')) {
        this.rememberHistoryFilePath(writerKey ?? '', thread.id, thread.path)
      }
    }
    const cwd = resolveHomePath(thread.cwd || projectPath || process.cwd())
    const normalizedCwd = trimTrailingSeparators(cwd)
    const activityTimestamp = options.scanActivity === false
      ? null
      : await scanCodexThreadActivityTimestamp(thread)
    const lastTimestamp = activityTimestamp
      ? new Date(activityTimestamp).toISOString()
      : toIsoTimestamp(thread.updatedAt ?? thread.createdAt)
    const preview = stripAttachedFileLines(thread.preview ?? '').trim() || null
    const name = thread.name?.trim() || preview
    return {
      provider: 'codex',
      sessionId: thread.id!,
      slug: name,
      firstMessage: preview,
      lastTimestamp,
      size: 0,
      cwd,
      projectPath: encodePathAsFolder(normalizedCwd),
      isWorktree: isSolusWorktreePath(normalizedCwd),
    }
  }

  private readThreadTurns(client: CodexAppServerClient, sessionId: string): Promise<Turn[]> {
    return this.readLoadedThread(client, sessionId, () => loadCodexTurns(client, sessionId))
  }

  private async readLoadedThread<T>(client: CodexAppServerClient, sessionId: string, read: () => Promise<T>, onResume?: () => void): Promise<T> {
    try {
      return await read()
    } catch (error) {
      if (!(error instanceof Error) || !isThreadNotLoadedError(error)) throw error
      onResume?.()
      await client.request<CodexThreadResumeResponse, CodexThreadResumeParams>('thread/resume', { threadId: sessionId, excludeTurns: true })
      this.loadedThreads.loadedUnknown(client, sessionId)
      this.armThreadIdle(client, sessionId)
      return read()
    }
  }

  async threadFiles(threadId: string): Promise<ThreadFile[]> {
    const client = await this.readerFor(threadId, { startSeatClient: false })
    const response = await client.request<CodexThreadReadResponse>('thread/read', { threadId, includeTurns: false })
    return codexThreadFiles(response.thread.path)
  }

  async importThread(request: ThreadImportRequest): Promise<ThreadImportResult> {
    if (this.isSessionRunning(request.threadId)) throw new Error('Cannot import a running Codex thread')
    this.forgetHistoryFilePath(request.threadId)
    const client = request.providerRuntime ? this.clientFor(request.seat, request.providerRuntime)
      : request.seat ? this.clientFor(request.seat)
        : await this.readerFor(request.threadId, { startSeatClient: true })
    const home = request.providerRuntime?.homePath ?? client.codexHome ?? request.seat?.home ?? join(homedir(), '.codex')
    return importCodexThread(request, home, client)
  }

  async loadSession(sessionId: string, _projectPath?: string, limit?: number): Promise<SessionLoadMessage[]> {
    const client = await this.readerFor(sessionId, { startSeatClient: true })
    const turns = await this.readThreadTurns(client, sessionId)
    const messages = await loadCodexHistory(sessionId, turns,
      (params) => client.request<CodexItemsListResponse, CodexItemsListParams>('thread/items/list', params),
      limit)
    await reconcileCodexSubagentHistory(messages, (threadId) => this.readThreadTurns(client, threadId))
    asyncQuestionStore.restoreAnswers(sessionId, messages)
    return messages
  }

  private readonly historyPages = new ProviderHistoryPages()
  private readonly historyFilePaths = new Map<string, string>()

  private historyCacheScope(threadId: string): string | null {
    const writerKey = this.threadWriters.get(threadId)
    if (!writerKey?.startsWith('private-instance:')) return writerKey ?? ''
    const scope = requireActingScope('private provider history')
    if (!scope.personKey) throw new Error('Sign in to read private provider history.')
    providerHistoryInstanceId(writerKey, scope.personKey)
    return `${scope.personKey}\0${writerKey}`
  }

  private rememberHistoryFilePath(scope: string | null, sessionId: string, path: string): void {
    if (scope === null) return
    const key = `${scope}\0${sessionId}`
    this.historyFilePaths.delete(key)
    this.historyFilePaths.set(key, path)
    if (this.historyFilePaths.size > 512) {
      const oldest = this.historyFilePaths.keys().next().value
      if (oldest !== undefined) this.historyFilePaths.delete(oldest)
    }
  }

  private forgetHistoryFilePath(sessionId: string): void {
    const suffix = `\0${sessionId}`
    for (const key of this.historyFilePaths.keys()) {
      if (key.endsWith(suffix)) this.historyFilePaths.delete(key)
    }
  }

  private async resolveHistoryFile(
    client: CodexAppServerClient,
    sessionId: string,
    cacheScope: string | null,
  ) {
    if (this.isSessionRunning(sessionId)) return null
    const knownPath = cacheScope !== null ? this.historyFilePaths.get(`${cacheScope}\0${sessionId}`) : undefined
    if (knownPath) {
      const revision = await historyFileRevision(knownPath)
      if (revision) return { path: knownPath, revision }
      this.historyFilePaths.delete(`${cacheScope}\0${sessionId}`)
    }
    return this.historyFile(client, sessionId)
  }

  private async historyFile(client: CodexAppServerClient, threadId: string) {
    if (this.isSessionRunning(threadId)) return null
    try {
      const { thread } = await client.request<CodexThreadReadResponse, { threadId: string; includeTurns: boolean }>('thread/read', { threadId, includeTurns: false })
      if (thread.id !== threadId || !thread.path || (thread.status?.type !== 'idle' && thread.status?.type !== 'notLoaded')) return null
      const revision = await historyFileRevision(thread.path)
      return revision ? { path: thread.path, revision } : null
    } catch {
      return null
    }
  }

  async loadSessionPage(request: ProviderPageRequest) {
    const { sessionId, turnLimit, before, cachePage = false, compactTurns } = request
    const beforeTurnId = historyPageTurnId(before)
    return this.readHistoryPage(sessionId, (client) => loadCodexTurnWindow(client, sessionId, beforeTurnId, turnLimit), turnLimit, before, cachePage, compactTurns)
  }

  async findSessionHistory(sessionId: string, request: HistoryFindRequest, before: string) {
    const endTurnId = historyPageWholeTurnId(before)
    if (!endTurnId) return undefined
    const client = await this.readerFor(sessionId, { startSeatClient: true })
    const turns = await this.readThreadTurns(client, sessionId)
    const result = await readCodexHistoryFind(sessionId, request, endTurnId, turns,
      params => client.request<CodexItemsListResponse, CodexItemsListParams>('thread/items/list', params))
    if (result?.kind === 'window') {
      await this.reconcileCodexChildrenIfPresent(sessionId, result.page.messages, client)
      asyncQuestionStore.restoreAnswers(sessionId, result.page.messages)
    }
    return result
  }

  async loadSessionFirstTurn(sessionId: string): Promise<SessionLoadMessage[]> {
    return (await this.readHistoryPage(sessionId, async (client) => (await loadCodexTurns(client, sessionId)).slice(0, 1), 1)).messages
  }

  private async readCachedHistoryPage(
    sessionId: string,
    cacheScope: string | null,
    turnLimit: number,
    before: string | undefined,
    compactTurns: boolean,
  ): Promise<ProviderHistoryPage | null> {
    if (cacheScope === null || this.isSessionRunning(sessionId)) return null
    const cachedPath = this.historyFilePaths.get(`${cacheScope}\0${sessionId}`)
    if (!cachedPath) return null
    const revision = await historyFileRevision(cachedPath)
    const fastKey = JSON.stringify([sessionId, cachedPath, turnLimit, before, compactTurns])
    return this.historyPages.readShared(fastKey, revision)
  }

  private async reconcileCodexChildrenIfPresent(
    sessionId: string,
    messages: SessionLoadMessage[],
    existingClient?: CodexAppServerClient,
  ): Promise<void> {
    if (!messages.some((message) => message.isSubagent && message.subagentType === 'codex' && message.toolInput)) return
    const client = existingClient ?? await this.readerFor(sessionId, { startSeatClient: true })
    await reconcileCodexSubagentHistory(messages, (threadId) => this.readThreadTurns(client, threadId))
  }

  private async readHistoryPage(sessionId: string, readTurns: (client: CodexAppServerClient) => Promise<CodexTurnHistory[]>, turnLimit: number, before?: string, cachePage = false, compactTurns = false) {
    const startedAt = performance.now()
    let stage = 'reader'
    let stageStartedAt = startedAt
    const stages: { stage: string; durationMs: number }[] = []
    const nextStage = (next: string) => {
      const now = performance.now()
      stages.push({ stage, durationMs: now - stageStartedAt })
      stage = next
      stageStartedAt = now
    }
    let itemRequests = 0
    let itemRequestMs = 0
    let turnCount = 0
    let messageCount = 0
    let succeeded = false
    let resumed = false
    let cacheHit = false
    try {
      const cacheScope = cachePage ? this.historyCacheScope(sessionId) : null
      const fastCached = cachePage ? await this.readCachedHistoryPage(sessionId, cacheScope, turnLimit, before, compactTurns) : null
      if (fastCached) {
        cacheHit = true
        messageCount = fastCached.messages.length
        nextStage('children')
        await this.reconcileCodexChildrenIfPresent(sessionId, fastCached.messages)
        nextStage('answers')
        asyncQuestionStore.restoreAnswers(sessionId, fastCached.messages)
        succeeded = true
        return fastCached
      }
      const client = await this.readerFor(sessionId, { startSeatClient: true })
      nextStage('turns')
      const source = cachePage ? this.resolveHistoryFile(client, sessionId, cacheScope) : null
      const [file, turns] = await Promise.all([source, this.readLoadedThread(client, sessionId, () => readTurns(client), () => { resumed = true })])
      turnCount = turns.length
      nextStage('items')
      const cacheable = file && turns.every(turn => (turn.itemsView === 'summary' || turn.itemsView === 'notLoaded') && turn.id && ['completed', 'failed', 'interrupted'].includes(turn.status ?? ''))
      const key = cacheable ? JSON.stringify([sessionId, file.path, turnLimit, before, compactTurns]) : null
      const readItem = async (params: CodexItemsListParams) => {
        const requestedAt = performance.now()
        itemRequests++
        try {
          return await client.request<CodexItemsListResponse, CodexItemsListParams>('thread/items/list', params)
        } finally {
          itemRequestMs += performance.now() - requestedAt
        }
      }
      const loadPage = () => loadCodexHistoryPage(sessionId, turns, readItem, turnLimit, before, compactTurns)
      const { page, hit } = key && file
        ? await this.historyPages.readOrLoad(
            key,
            file.revision,
            () => historyFileRevision(file.path),
            loadPage,
            () => !this.isSessionRunning(sessionId),
          )
        : { page: await loadPage(), hit: false }
      cacheHit = hit
      if (key && file && !this.isSessionRunning(sessionId)) this.rememberHistoryFilePath(cacheScope, sessionId, file.path)
      messageCount = page.messages.length
      nextStage('children')
      await this.reconcileCodexChildrenIfPresent(sessionId, page.messages, client)
      nextStage('answers')
      asyncQuestionStore.restoreAnswers(sessionId, page.messages)
      succeeded = true
      return page
    } finally {
      const finalStage = stage
      nextStage('done')
      log.info('codex_history_page_profile', {
        sessionId, olderPage: before !== undefined, turnLimit, turnCount, messageCount,
        itemRequests, itemRequestMs, stages, succeeded, resumed, cacheHit,
        failedStage: succeeded ? undefined : finalStage,
        durationMs: performance.now() - startedAt,
      })
    }
  }

  async loadSessionPreview(sessionId: string): Promise<SessionPreviewResult> {
    const client = await this.readerFor(sessionId, { startSeatClient: false })
    const turns = await this.readThreadTurns(client, sessionId)
    const messages = codexTurnsToMessages(turns)
      .filter((message) => message.role !== 'reasoning')
    return { head: messages.slice(0, 4), tail: messages.slice(-1), totalMessages: messages.length }
  }

  private appendCodexTurnMessages(messages: SessionLoadMessage[], turns: CodexTurnHistory[]): void {
    for (const turn of turns) {
      messages.push(...codexTurnToMessages(turn))
    }
  }

  async listPlans(projectPath: string | undefined, allProjects: boolean): Promise<PlanDescriptor[]> {
    const cacheKey = allProjects ? 'all' : projectPath || process.cwd()
    return this.planListCache.getOrLoad(cacheKey, async () => {
      const projectRoot = projectPath === undefined ? undefined : trimTrailingSeparators(projectPath)
      const threads = await this.listAllThreads(allProjects ? undefined : projectRoot)
      const annotations = await loadAllAnnotations(ANY_ORGANIZATION)
      const scanned: ScannedCodexPlan[] = []

      const candidates = threads.filter((thread) => {
        if (!thread.id) return false
        if (allProjects || !projectRoot) return true
        return thread.cwd !== undefined && sameHostPath(thread.cwd, projectRoot)
      })
      await runWithConcurrency(candidates, CODEX_PLAN_SCAN_CONCURRENCY, async (thread) => {
        scanned.push(...await scanCodexPlans(thread, annotations))
      })

      if (allProjects) {
        await replaceIndexedPlansForProvider('codex', scanned.map(indexedCodexPlan))
      }
      return groupCodexPlansBySession(scanned)
    })
  }

  invalidatePlanCache(sessionId: string): void {
    this.planListCache.invalidateWhere(
      (_key, descriptors) => descriptors.some((descriptor) => descriptor.sessionId === sessionId),
    )
  }

  async loadPlanContent(sessionId: string, projectPath: string, planToolUseId: string): Promise<string | null> {
    const indexed = await loadIndexedPlanContent(ANY_ORGANIZATION, 'codex', sessionId, planToolUseId)
    if (indexed !== null) return indexed
    const threadId = activeThreadOf(sessionId) ?? sessionId
    const threads = await this.listAllThreads(trimTrailingSeparators(projectPath))
    const thread = threads.find((candidate) => candidate.id === threadId)
    if (!thread) return null
    const plans = await scanCodexPlans(thread, {})
    return plans.find((plan) => plan.planToolUseId === planToolUseId)?.planContent ?? null
  }

  async getThreadGoal(threadId: string): Promise<ThreadGoal | null> {
    const client = await this.readerFor(threadId, { startSeatClient: true })
    const response = await client.request<CodexThreadGoalResponse>('thread/goal/get', { threadId })
    return normalizeThreadGoal(response.goal)
  }

  async setThreadGoal(request: ThreadGoalSetRequest): Promise<ThreadGoal> {
    const client = await this.readerFor(request.threadId, { startSeatClient: true })
    const run = this.activeRuns.get(request.threadId)
    if (request.status === 'active' && run?.continuesAfterTurn && !await run.continuesAfterTurn) await run.runPromise.catch(() => {})
    // Codex starts a turn at once when a goal becomes active outside a turn, so the goal waits for the next run.
    const waitsForRun = request.status === 'active' && !!this.goalHolds && !(run && this.isInTurn(run))
    const response = await client.request('thread/goal/set', { ...request, status: waitsForRun ? 'paused' : request.status })
    const goal = normalizeThreadGoal(response.goal)
    if (!goal) throw new Error('Codex thread/goal/set returned an invalid goal')
    if (waitsForRun) {
      this.goalHolds?.hold(goal, false)
      const started = this.activeRuns.get(request.threadId)
      if (started && this.isInTurn(started)) started.goalResume = this.resumeHeldGoal(started, request.threadId)
    }
    return goal
  }

  async clearThreadGoal(threadId: string): Promise<boolean> {
    const client = await this.readerFor(threadId, { startSeatClient: true })
    const response = await client.request<CodexThreadGoalClearResponse>('thread/goal/clear', { threadId })
    return response.cleared === true
  }

  async listPluginCommands(workingDirectory: string, _ctx?: IpcContext, seat?: TurnSeat): Promise<PluginCommandsResult> {
    return this.clientFor(seat).skills.list(workingDirectory)
  }

  async refreshPluginCommands(): Promise<void> {
    await Promise.all([this.client.skills.refresh(), ...this.seatClients.values().map(({ client }) => client.skills.refresh())])
  }

  async readUsageLimits(seat?: TurnSeat, runtime?: ProviderRuntime): Promise<AgentUsageLimits> {
    const client = this.clientFor(seat, runtime)
    const account = await client.request('account/read', { refreshToken: false })
    const accountEmail = account.account?.type === 'chatgpt' ? account.account.email ?? null : null
    const isSignedOut = account.account === null && account.requiresOpenaiAuth
    if (account.account?.type === 'apiKey' || account.account?.type === 'amazonBedrock' || isSignedOut) {
      return {
        provider: this.id,
        accountEmail,
        fiveHour: null,
        weekly: null,
        planType: null,
        usageMode: isSignedOut ? 'signed_out' : 'api',
        fetchedAt: Date.now(),
        stale: false,
      }
    }

    const response = await client.request('account/rateLimits/read', {})
    const snapshot = response.rateLimits
    const reason = snapshot?.rateLimitReachedType
    const spend = snapshot?.individualLimit
    const blockedBy = reason === 'workspace_owner_credits_depleted' || reason === 'workspace_member_credits_depleted'
      ? 'workspace_credits'
      : reason === 'workspace_owner_usage_limit_reached' || reason === 'workspace_member_usage_limit_reached'
        ? 'workspace_limit'
        : snapshot?.spendControlReached ? 'spend_limit' : reason === 'rate_limit_reached' ? 'rate_limit' : undefined
    const windowOf = (durationMins: number): UsageWindow | null => {
      const match = [snapshot?.primary, snapshot?.secondary]
        .find((window) => window?.windowDurationMins === durationMins)
      if (!match) return null
      return {
        usedPercent: match.usedPercent,
        resetsAt: match.resetsAt === null ? null : match.resetsAt * 1000,
        resetsLabel: null,
      }
    }
    return {
      provider: this.id,
      accountEmail,
      fiveHour: windowOf(300),
      weekly: windowOf(10080),
      planType: snapshot?.planType ?? (account.account?.type === 'chatgpt' ? account.account.planType : null),
      blockedBy,
      spendLimit: spend && Number.isFinite(spend.remainingPercent)
        ? { usedPercent: 100 - spend.remainingPercent, resetsAt: spend.resetsAt > 0 ? spend.resetsAt * 1000 : null, resetsLabel: null }
        : null,
      usageMode: 'subscription',
      fetchedAt: Date.now(),
      stale: false,
    }
  }

  private onNotification(msg: JsonRpcNotification, client: CodexAppServerClient): void {
    const params = msg.params || {}
    let sessionId = this.sessionIdFor(params)
    this.logRawProviderMessage('notification', msg, sessionId, params)

    if (msg.method === 'mcpServer/startupStatus/updated') {
      const { threadId, name, status } = msg.params
      if (!threadId) return
      const active = this.activeRuns.get(threadId)
      const candidates = active ? [active] : this.pendingRuns
      for (const handle of candidates) {
        const serversByThread = handle.startingMcpServers
        if ((!serversByThread && !active) || handle.client !== client || handle.isCompaction
          || (handle.threadId && handle.threadId !== threadId)) continue
        if (handle.mcpRun && !isSolusMcpServer(name) && (status === 'failed' || status === 'ready')) {
          const result = status === 'failed' && msg.params.failureReason === 'reauthenticationRequired' ? 'needs-auth' : status
          if (handle.threadId === threadId) handle.mcpRun.report(name, result)
          else {
            const pending = handle.pendingMcp ??= new Map()
            const results = pending.get(threadId) ?? new Map<string, 'ready' | 'failed' | 'needs-auth'>()
            results.set(name, result)
            pending.set(threadId, results)
          }
        }
        if (!serversByThread) continue
        let servers = serversByThread.get(threadId)
        if (status === 'starting') {
          if (!servers) serversByThread.set(threadId, servers = new Set())
          servers.add(name)
        } else {
          servers?.delete(name)
        }
        if (handle.threadId !== threadId || handle.startupPhase === 'resuming') continue
        if (servers?.size) this.reportStartup(handle, 'mcp')
        else if (handle.startupPhase === 'mcp') this.reportStartup(handle, 'waiting')
      }
      return
    }

    if (msg.method === 'skills/changed') {
      void client.skills.refresh()
      return
    }

    if (msg.method === 'serverRequest/resolved') {
      const requestId = params?.requestId ?? params?.id
      const resolved = requestId === undefined || requestId === null
        ? null
        : this.permissions.resolveServerRequest(this.questionIdFor(client, requestId))
      if (resolved) {
        this.emit('normalized', resolved.sessionId, {
          type: 'permission_resolved',
          questionId: resolved.questionId,
        } satisfies NormalizedEvent)
      }
      return
    }

    if (this.completesBackgroundCommand(msg.method, params)) return
    if (this.deliversDetachedChild(msg)) return
    if (this.isEarlierRunTurn(msg.method, params, client)) return
    if (this.isGoalGapTurn(msg, params, client)) return

    if (!sessionId && msg.method === 'error' && this.activeRuns.size === 1) {
      sessionId = this.activeRuns.keys().next().value || null
    }
    if (!sessionId && msg.method === 'account/rateLimits/updated') {
      this.emitAccountRateLimitUpdate(params, client)
      return
    }
    if (!sessionId) return

    const handle = this.activeRuns.get(sessionId)
    this.rememberSessionRouting(params, sessionId)
    if (handle) this.nativeChildren.observeRootRunEvent(msg, { sessionId, client, normalizer: handle.normalizer }, handle.threadId)
    if (msg.method === 'turn/started' && handle?.threadId === msg.params.threadId && handle.client === client) {
      this.onTurnStarted(handle, msg.params.turn.id)
    }
    if (msg.method === 'item/started') handle?.solusCalls.noteStarted(msg.params)
    if (msg.method === 'item/started' && params?.item?.type === 'commandExecution' && optionalString(params?.threadId) === sessionId) {
      this.runningCommands.set(params.item.id, {
        threadId: sessionId,
        processId: optionalString(params.item.processId) ?? null,
        command: optionalString(params.item.command)?.trim().slice(0, 240) || undefined,
        client,
        isBackground: false,
      })
    }

    if (msg.method === 'thread/started') return

    this.cacheFileChanges(params)
    const wasInterrupted = !!handle?.interrupted || isInterruptedTurnStatus(params?.turn?.status)

    if (handle && msg.method === 'item/completed' && msg.params.item.type === 'mcpToolCall' && isCodexSound(msg.params.item)) {
      const { signal } = handle.abortController
      const saved = saveCodexSound(msg.params.item, signal).then(() => {
        if (signal.aborted || this.activeRuns.get(sessionId) !== handle) return
        for (const event of handle.normalizer.push(msg)) this.emit('normalized', sessionId, event)
      })
      handle.pendingSounds ??= []
      handle.pendingSounds.push(saved)
      return
    }

    const normalized = handle?.normalizer.push({ method: msg.method, params }) ?? []
    if (handle) {
      handle.toolCallCount = handle.normalizer.summary.toolCallCount
      const eventThreadId = optionalString(params?.threadId)
      for (const event of normalized) {
        if (event.type === 'model_rerouted' && (!eventThreadId || eventThreadId === handle.threadId)) handle.executedModel = event.toModel
      }
    }

    if (msg.method === 'turn/completed') {
      const eventThreadId = optionalString(params?.threadId)
      const isChildTurn = !!handle && !!eventThreadId && eventThreadId !== handle.threadId
      if (isChildTurn) {
        for (const event of normalized) this.emit('normalized', sessionId, event)
        return
      }
      if (handle?.persistent) this.requestSessionIndexRefresh()
      const sawRateLimit = handle?.normalizer.summary.sawRateLimit ?? false
      const exitCode = params?.turn?.status === 'failed' && !sawRateLimit ? 1 : wasInterrupted ? null : 0
      const exitSignal = wasInterrupted ? 'SIGINT' : null
      if (handle) {
        if (handle.turnId) this.turnOwners.delete(handle.turnId)
        void this.endTurn(
          handle,
          normalized,
          wasInterrupted,
          exitCode,
          exitSignal,
          params?.turnId || params?.turn?.id,
        )
        return
      }
      this.clearFileChangesForTurn(params?.turnId || params?.turn?.id)
      this.permissions.clearPendingForSession(sessionId)
      this.emit('exit', sessionId, exitCode, exitSignal, handle)
      return
    }

    for (const event of normalized) this.emit('normalized', sessionId, event)
  }

  private isStaleReroute(threadId: string, turnId: string | undefined, client: CodexAppServerClient): boolean {
    const active = this.activeRuns.get(threadId)
    if (!active) return false
    const currentTurnId = active.turnId ?? active.startedTurnId
    return active.client !== client || (!!currentTurnId && currentTurnId !== turnId)
  }

  private isEarlierRunTurn(method: string, params: any, client: CodexAppServerClient): boolean {
    const turnId = optionalString(params?.turnId) ?? optionalString(params?.turn?.id)
    const threadId = optionalString(params?.threadId)
    if (method === 'model/rerouted' && threadId && this.isStaleReroute(threadId, turnId, client)) return true
    const owner = turnId ? this.turnOwners.get(turnId) : undefined
    if (!turnId || !owner?.threadId || owner.client !== client || owner.threadId !== threadId) return false
    if (this.activeRuns.get(owner.threadId) === owner) return false
    if (method === 'turn/completed') {
      this.turnOwners.delete(turnId)
      if (owner.client === this.unansweredStops.get(owner.threadId)) this.unansweredStops.delete(owner.threadId)
    }
    return true
  }

  private emitAccountRateLimitUpdate(params: any, client: CodexAppServerClient): void {
    for (const [sessionId, handle] of this.activeRuns) {
      if (handle.interrupted || handle.client !== client) continue
      for (const event of handle.normalizer.push({ method: 'account/rateLimits/updated', params })) {
        this.emit('normalized', sessionId, event)
      }
    }
  }

  private cacheFileChanges(params: any): void {
    const itemId = optionalString(params?.itemId) ?? optionalString(params?.item?.id)
    const changes = Array.isArray(params?.changes)
      ? params.changes
      : params?.item?.type === 'fileChange' && Array.isArray(params.item.changes)
        ? params.item.changes
        : null

    if (itemId && changes) {
      this.fileChangesByItem.set(itemId, changes)
      const turnId = optionalString(params?.turnId)
      if (turnId) this.fileChangeTurnByItem.set(itemId, turnId)
    }
  }

  private clearFileChangesForTurn<T>(value: T): void {
    const turnId = optionalString(value)
    if (!turnId) return
    for (const [itemId, itemTurnId] of this.fileChangeTurnByItem) {
      if (itemTurnId === turnId) {
        this.fileChangesByItem.delete(itemId)
        this.fileChangeTurnByItem.delete(itemId)
      }
    }
  }

  private handleSolusApproval(
    msg: Extract<JsonRpcRequest, { method: 'mcpServer/elicitation/request' }>,
    client: CodexAppServerClient,
    handle: CodexRunHandle | undefined,
  ): boolean {
    const { params } = msg
    if (!handle?.approvalScope || handle.client !== client || handle.threadId !== params.threadId
      || handle.interrupted || (params.turnId && params.turnId !== handle.turnId)) return false
    const request = solusToolApproval(params, handle.approvalScope)
    if (!request) return false
    const { approval, options, toolInput } = request
    const project = approval.project
    if (project && privateProviderInstances().allowsCodexTool(project.personKey, project.approval)) {
      client.respond(msg.id, { action: 'accept', content: {} })
      return true
    }
    handle.sawPermissionRequest = true
    const questionId = this.questionIdFor(client, msg.id)
    this.permissions.add(questionId, { id: msg.id, method: msg.method, params, sessionId: params.threadId }, client, approval)
    this.emit('normalized', params.threadId, {
      type: 'permission_request', questionId, toolName: approval.tool, toolDescription: params.message, toolInput, options,
    } satisfies NormalizedEvent)
    return true
  }

  private onServerRequest(msg: JsonRpcRequest, client: CodexAppServerClient): void {
    const params: any = msg.params || {}

    const sessionId = this.sessionIdFor(params)
    this.logRawProviderMessage('server-request', msg, sessionId, params)
    if (!sessionId) {
      client.respond(msg.id, denialResponse(msg.method))
      return
    }

    const handle = this.activeRuns.get(sessionId)
    this.rememberSessionRouting(params, sessionId)
    this.cacheFileChanges(params)

    if (msg.method === 'item/tool/call') {
      client.respond(msg.id, { success: false, contentItems: [{ type: 'inputText', text: 'This tool moved: call it from the solus MCP server.' }] })
      return
    }

    if (msg.method === 'mcpServer/elicitation/request' && this.handleSolusApproval(msg, client, handle)) return

    if (msg.method === 'item/tool/requestUserInput' || msg.method === 'mcpServer/elicitation/request') {
      const questionId = this.questionIdFor(client, msg.id)
      this.permissions.add(questionId, { id: msg.id, method: msg.method, params, sessionId }, client)
      const elicitation = msg.method === 'mcpServer/elicitation/request'
        ? normalizeMcpElicitationRequest(params)
        : null
      this.emit('normalized', sessionId, {
        type: 'question_request',
        questionId,
        questions: elicitation?.questions ?? normalizeQuestionItems(params),
        ...elicitation?.request,
      })
      return
    }

    if (handle?.permissionMode === 'full-access') {
      log.info('permission_auto_approved', { method: msg.method })
      client.respond(msg.id, autoApprovalResponse(msg.method, params))
      return
    }

    if (handle?.permissionMode === 'plan') {
      log.info('permission_declined_plan_mode', { method: msg.method })
      client.respond(msg.id, denialResponse(msg.method))
      return
    }

    if (this.writesInSessionFolders(handle, msg.method, params)) {
      log.info('permission_session_folder_approved', { sessionId: handle?.sessionId, method: msg.method })
      client.respond(msg.id, autoApprovalResponse(msg.method, params))
      return
    }

    if (handle) handle.sawPermissionRequest = true

    const questionId = this.questionIdFor(client, msg.id)
    this.permissions.add(questionId, { id: msg.id, method: msg.method, params, sessionId }, client)
    const request: Extract<NormalizedEvent, { type: 'permission_request' }> = {
      type: 'permission_request',
      questionId,
      toolName: permissionToolName(msg.method, params),
      toolDescription: permissionDescription(msg.method, params),
      toolInput: this.permissionToolInput(msg.method, params),
      options: permissionOptions(msg.method, params),
    }
    const startedAt = z.number().finite().safeParse(params?.startedAtMs)
    if (startedAt.success) request.startedAtMs = startedAt.data
    this.emit('normalized', sessionId, request)
  }

  private logRawProviderMessage(
    kind: 'notification' | 'server-request',
    msg: JsonRpcNotification | JsonRpcRequest,
    sessionId: string | null,
    params: any,
  ): void {
    if (!isDebugEnabled()) return
    if (isNormalStreamingTextNotification(kind, msg, params)) return
    if (params.item && isCodexSound(params.item)) return
    if (params.turn?.items?.some(isCodexSound)) return

    const handle = sessionId ? this.activeRuns.get(sessionId) : undefined
    log.debug('raw_provider_event', {
      provider: 'codex',
      kind,
      sessionId: params?.threadId || handle?.agentSessionId || handle?.threadId || sessionId || null,
      turnId: params?.turnId || params?.turn?.id || handle?.turnId || null,
      event: msg,
    })
  }

  private permissionToolInput(method: string, params: any): object {
    if (method !== 'item/fileChange/requestApproval') return params
    const itemId = optionalString(params?.itemId)
    const changes = itemId ? this.fileChangesByItem.get(itemId) : undefined
    return changes?.length ? { ...params, changes } : params
  }

  private async endTurn(
    handle: CodexRunHandle,
    normalized: NormalizedEvent[],
    partial: boolean,
    exitCode: 0 | 1 | null,
    exitSignal: 'SIGINT' | null,
    turnId: string | null,
  ): Promise<void> {
    handle.endedTurnId = turnId ?? undefined
    handle.continuesAfterTurn = !partial && exitCode === 0 && turnId ? this.continuesGoal(handle, turnId) : Promise.resolve(false)
    if (!partial && exitCode === 0 && turnId) {
      if (await handle.continuesAfterTurn) return
      if (!handle.threadId || this.activeRuns.get(handle.threadId) !== handle) return
      if (handle.interrupted) return this.finishCompletedTurn(handle, [], true, null, 'SIGINT', turnId)
    }
    await this.finishCompletedTurn(handle, normalized, partial, exitCode, exitSignal, turnId)
  }

  private async finishCompletedTurn(
    handle: CodexRunHandle,
    normalized: NormalizedEvent[],
    partial: boolean,
    exitCode: 0 | 1 | null,
    exitSignal: 'SIGINT' | null,
    turnId: string | null,
  ): Promise<void> {
    const sessionId = handle.agentSessionId
    if (handle.pendingSounds) {
      if (partial) handle.abortController.abort()
      await Promise.all(handle.pendingSounds)
      if (!sessionId || this.activeRuns.get(sessionId) !== handle) return
      if (!partial && handle.abortController.signal.aborted) {
        partial = true
        exitCode = null
        exitSignal = 'SIGINT'
        normalized = []
      }
    }
    if (!partial) {
      for (const [itemId, command] of this.runningCommands) {
        if (command.threadId !== sessionId || command.isBackground) continue
        command.isBackground = true
        this.emit('normalized', sessionId, { type: 'background_task_started', taskId: itemId, toolUseId: itemId, awaitable: command.waiting === false, kind: 'command', ...(command.command && { description: command.command }) } satisfies NormalizedEvent)
      }
      this.scheduleBackgroundCommandCheck()
    }
    if (sessionId && !partial && handle.persistence !== 'ephemeral') {
      const childThreadIds = this.nativeChildren.detach(sessionId)
      if (childThreadIds.length) log.info('codex_children_detached', { sessionId, childThreadIds, exitCode })
    }
    const changedFiles = handle.checkpoint
      ? await endTurnCheckpoint(handle.checkpoint, { partial, userMessagePreview: handle.userMessagePreview, traceId: handle.turnTraceId })
      : null
    if (changedFiles) {
      this.emit('normalized', sessionId, { type: 'session_changed_files_updated', paths: changedFiles })
    }
    for (const event of normalized) {
      if (event.type === 'task_complete' && exitCode === 0 && turnId !== null) event.forkPointId = turnId
      this.emit('normalized', sessionId, event)
    }
    if (sessionId) this.nativeChildren.release(sessionId)
    this.forgetRoutingForSession(sessionId)
    this.finishRun(handle)
    handle._resolveRun()
    this.clearFileChangesForTurn(turnId)
    this.permissions.clearPendingForSession(sessionId)
    this.emit('exit', sessionId, exitCode, exitSignal, handle)
  }

  private completesBackgroundCommand(method: string, params: any): boolean {
    if (method !== 'item/completed' || params?.item?.type !== 'commandExecution') return false
    const itemId: string = params.item.id
    const command = this.runningCommands.get(itemId)
    if (!command) return false
    this.settleBackgroundCommand(itemId, command, command.isStopping ? 'stopped' : params.item.exitCode === 0 ? 'completed' : 'failed')
    if (this.activeRuns.has(command.threadId)) return false
    if (command.isStopping) return true
    this.emit('background-task-completed', command.threadId, codexBackgroundCommandWake(params.item), 'background-command')
    return true
  }

  private deliversDetachedChild(msg: JsonRpcNotification): boolean {
    const threadId = 'threadId' in msg.params ? msg.params.threadId : null
    if (threadId && this.activeRuns.has(threadId)) return false
    return this.nativeChildren.deliver(msg)
  }

  private onChildSettled({ sessionId, client, status, threadId, report }: SettledChild): void {
    log.info('codex_child_settled', { sessionId, childThreadId: threadId, status, wakesRoot: report !== null })
    if (status === 'killed' || this.activeRuns.has(sessionId)) return
    const isLastTask = !this.hasBackgroundTasks(sessionId)
    if (isLastTask) this.armThreadIdle(client, sessionId)
    if (report !== null && (status === 'completed' || status === 'failed')) {
      this.emit('background-task-completed', sessionId, codexSubagentWake({ threadId, status, report }), undefined)
    } else if (isLastTask && (status === 'completed' || status === 'failed')) {
      this.emit('background-work-ended', sessionId)
    }
  }

  private async requestInterrupt(turn: ChildTurn): Promise<'sent' | 'refused' | 'unanswered'> {
    try {
      await turn.client.request('turn/interrupt', { threadId: turn.threadId, turnId: turn.turnId }, 10_000)
      return 'sent'
    } catch (error) {
      log.warn('codex_child_interrupt_failed', { sessionId: turn.sessionId, childThreadId: turn.threadId, error: error instanceof Error ? error.message : String(error) })
      return error instanceof CodexRpcError ? 'refused' : 'unanswered'
    }
  }

  private async stopChild(stop: ChildStop): Promise<boolean> {
    const isStopped = await this.tryStopChild(stop)
    if (!isStopped) this.nativeChildren.abandonStop(stop.threadId)
    return isStopped
  }

  private async tryStopChild(stop: ChildStop): Promise<boolean> {
    const result = stop.turnId ? await this.requestInterrupt({ ...stop, turnId: stop.turnId }) : null
    if (result === 'sent') return true
    if (result === 'unanswered') return false
    const turns = await this.readChildTurns(stop)
    if (!turns) return false
    const running = this.nativeChildren.resolveStop(stop.threadId, turns)
    if (!running) return true
    if (running.turnId === stop.turnId) return false
    return (await this.requestInterrupt(running)) === 'sent'
  }

  private async readChildTurns(stop: ChildStop): Promise<Turn[] | null> {
    try {
      return await loadCodexTurns(stop.client, stop.threadId, 10_000)
    } catch (error) {
      log.warn('codex_child_read_failed', { sessionId: stop.sessionId, childThreadId: stop.threadId, error: error instanceof Error ? error.message : String(error) })
      return null
    }
  }

  private scheduleBackgroundCommandCheck(): void {
    if (this.backgroundCommandCheck || !this.runningCommands.values().some((command) => command.isBackground)) return
    const timer = setTimeout(() => {
      void this.checkBackgroundCommands()
        .finally(() => {
          if (this.backgroundCommandCheck !== timer) return
          this.backgroundCommandCheck = null
          this.scheduleBackgroundCommandCheck()
        })
        .catch((error) => log.warn('codex_background_check_failed', { error: error instanceof Error ? error.message : String(error) }))
    }, BACKGROUND_COMMAND_CHECK_MS)
    timer.unref?.()
    this.backgroundCommandCheck = timer
  }

  private async checkBackgroundCommands(): Promise<void> {
    const threadsByClient = new Map<CodexAppServerClient, Map<string, [string, RunningCommand][]>>()
    for (const [itemId, command] of this.runningCommands) {
      if (!command.isBackground) continue
      let threads = threadsByClient.get(command.client)
      if (!threads) threadsByClient.set(command.client, threads = new Map())
      let commands = threads.get(command.threadId)
      if (!commands) threads.set(command.threadId, commands = [])
      commands.push([itemId, command])
    }
    const threads = [...threadsByClient].flatMap(([client, threads]) =>
      [...threads].map(([threadId, commands]) => ({ client, threadId, commands })))
    await runWithConcurrency(threads, 4, async ({ client, threadId, commands }) => {
      if (!commands.some(([itemId, command]) => this.runningCommands.get(itemId) === command)) return
      let liveItems: Set<string>
      try {
        liveItems = await listBackgroundTerminalItems(client, threadId)
      } catch {
        return
      }
      for (const [itemId, command] of commands) {
        if (this.runningCommands.get(itemId) !== command) continue
        const isMissing = !liveItems.has(itemId)
        if (isMissing && command.wasMissing) {
          this.settleBackgroundCommand(itemId, command, command.isStopping ? 'stopped' : 'killed')
        }
        command.wasMissing = isMissing
      }
    })
  }

  private settleBackgroundCommand(itemId: string, command: RunningCommand, status: 'completed' | 'failed' | 'stopped' | 'killed'): void {
    this.runningCommands.delete(itemId)
    if (!command.isBackground) return
    if ((status !== 'killed' || command.client.hasStarted) && !this.activeRuns.has(command.threadId) && !this.hasBackgroundTasks(command.threadId)) {
      this.armThreadIdle(command.client, command.threadId)
    }
    this.emit('normalized', command.threadId, { type: 'background_task_settled', taskId: itemId, toolUseId: itemId, status } satisfies NormalizedEvent)
  }

  hasBackgroundTasks(sessionId: string): boolean {
    for (const command of this.runningCommands.values()) {
      if (command.threadId === sessionId && command.isBackground) return true
    }
    return this.nativeChildren.hasDetached(sessionId)
  }

  setBackgroundCommandWaiting(sessionId: string, taskId: string, waiting: boolean): string | null {
    for (const [itemId, command] of this.runningCommands) {
      if (command.threadId !== sessionId || (itemId !== taskId && command.processId !== taskId)) continue
      command.waiting = waiting
      return itemId
    }
    return null
  }

  async stopBackgroundTask(sessionId: string, taskId: string): Promise<boolean | 'missing'> {
    const command = this.runningCommands.get(taskId)
    if (command) return command.threadId === sessionId && this.stopCommand(taskId, command)
    const childStop = this.nativeChildren.taskToStop(sessionId, taskId)
    return childStop ? this.stopChild(childStop) : 'missing'
  }

  async stopNativeSubagent(sessionId: string, toolId: string): Promise<boolean> {
    const { active, detached } = this.nativeChildren.stopsForTool(sessionId, toolId)
    const stopped = await Promise.all([
      ...active.map(async (turn) => await this.requestInterrupt(turn) === 'sent'),
      ...detached.map((child) => this.stopChild(child)),
    ])
    return stopped.some(Boolean)
  }

  private async stopCommand(itemId: string, command: RunningCommand): Promise<boolean> {
    command.isStopping = true
    let status: 'stopped' | 'killed' | 'failed' = 'stopped'
    if (command.processId) {
      try {
        const result = await command.client.request<{ terminated: boolean }, { threadId: string; processId: string }>(
          'thread/backgroundTerminals/terminate',
          { threadId: command.threadId, processId: command.processId },
          10_000,
        )
        if (this.runningCommands.get(itemId) !== command) return true
        if (!result.terminated) {
          const liveItems = await listBackgroundTerminalItems(command.client, command.threadId)
          status = liveItems.has(itemId) ? 'failed' : 'killed'
        }
      } catch (error) {
        if (isBackgroundTerminalThreadGone(error)) {
          status = 'killed'
        } else {
          log.warn('codex_background_terminate_failed', { sessionId: command.threadId, itemId, error: error instanceof Error ? error.message : String(error) })
          status = 'failed'
        }
      }
    }
    if (this.runningCommands.get(itemId) !== command) return true
    this.settleBackgroundCommand(itemId, command, status)
    if (status === 'failed' && command.isBackground) this.emit('background-work-ended', command.threadId)
    return status !== 'failed'
  }

  private sessionIdFor(params: any): string | null {
    const threadId = optionalString(params?.threadId)
    if (threadId) {
      if (this.activeRuns.has(threadId)) return threadId
      return this.sessionByChildThread.get(threadId) ?? null
    }
    const turnId = params?.turnId
    if (turnId) return this.sessionByTurn.get(turnId) ?? null
    const itemId = this.codexItemId(params)
    if (itemId) return this.sessionByItem.get(itemId) ?? null
    if (this.activeRuns.size === 1) return this.activeRuns.keys().next().value || null
    return null
  }

  private rememberSessionRouting(params: any, sessionId: string): void {
    const turnId = optionalString(params?.turnId) ?? optionalString(params?.turn?.id)
    if (turnId) this.sessionByTurn.set(turnId, sessionId)

    const itemId = this.codexItemId(params)
    if (itemId) this.sessionByItem.set(itemId, sessionId)

    for (const link of codexSpawnedThreadLinks(params?.item)) {
      this.sessionByChildThread.set(link.threadId, sessionId)
    }
  }

  private codexItemId(params: any): string | null {
    return optionalString(params?.itemId) ?? optionalString(params?.item?.id) ?? null
  }

  private forgetRoutingForSession(sessionId: string): void {
    for (const [turnId, owner] of this.sessionByTurn) {
      if (owner === sessionId) this.sessionByTurn.delete(turnId)
    }
    for (const [itemId, owner] of this.sessionByItem) {
      if (owner === sessionId) this.sessionByItem.delete(itemId)
    }
    for (const [threadId, owner] of this.sessionByChildThread) {
      if (owner === sessionId) this.sessionByChildThread.delete(threadId)
    }
  }

  private resolveModel(model: string | null | undefined): string {
    return model && model !== 'auto' ? model : this.metadata.defaultModel
  }

  private async buildTurnInput(
    handle: CodexRunHandle,
    { prompt, imageAttachments, fileAttachments }: CodexPrompt,
  ): Promise<UserInput[]> {
    const skill = await handle.client.skills.forPrompt(prompt, [handle.cwd, ...handle.skillFolders])
    const textItem = {
      type: 'text' as const,
      text: skill?.text ?? prompt,
      text_elements: [],
    }
    const input: UserInput[] = [
      textItem,
      ...this.imageInputItems(imageAttachments),
    ]
    if (fileAttachments?.length) input.push(...await codexAudioInput(handle, fileAttachments))
    if (skill?.path) input.push({ type: 'skill', name: skill.name, path: skill.path })
    return input
  }

  private imageInputItems(imageAttachments: CodexImageAttachment[] | undefined): UserInput[] {
    if (!imageAttachments?.length) return []
    return imageAttachments
      .map((image) => this.imageInputItem(image))
      .filter((item): item is UserInput => !!item)
  }

  private imageInputItem(image: CodexImageAttachment): UserInput | null {
    const match = image.dataUrl.match(/^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i)
    if (!match) return null
    return {
      type: 'image',
      url: image.dataUrl,
    }
  }

  private async listAllThreads(cwd?: string): Promise<CodexThreadSummary[]> {
    const threads: CodexThreadSummary[] = []
    let cursor: string | null | undefined = null

    do {
      const request = {
        cursor,
        limit: 100,
        sortKey: 'updated_at',
        sortDirection: 'desc',
      }
      if (cwd) Object.assign(request, { cwd: resolveHomePath(cwd) })
      const response: CodexThreadListResponse = await this.client.request('thread/list', request)
      threads.push(...(response.data ?? []))
      cursor = response.nextCursor
    } while (cursor)

    return threads
  }
}

function indexedCodexPlan(plan: ScannedCodexPlan): IndexedPlanInput {
  return {
    provider: 'codex',
    sessionId: plan.sessionId,
    threadId: plan.threadId,
    planToolUseId: plan.planToolUseId,
    projectPath: plan.projectPath,
    cwd: resolveHomePath(plan.cwd),
    timestamp: plan.timestamp,
    title: plan.title,
    excerpt: plan.excerpt,
    content: plan.planContent,
    derivedStatus: plan.derivedStatus,
  }
}
