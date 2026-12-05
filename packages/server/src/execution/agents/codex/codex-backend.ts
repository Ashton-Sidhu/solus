import type { ProviderStartupPhase } from '@solus/contracts/provider-startup'
import { homedir } from 'node:os'
import { join } from 'node:path'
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
import { watchCommandStops } from '../../../host/running-servers/command-stops'
import { unlistedCodexModelProfiles } from './codex-models'
import type { Model } from './generated/v2/Model'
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
  isPlanIndexComplete,
  listIndexedPlans,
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
import type { AgentBackend, PermissionResponder, ProviderPageRequest, RunHandle } from '../agent-backend'
import { type AgentRunRequest, type AgentRunSessionState } from '../agent-runner'
import type { SessionFolderGate } from '../session-folder-gate'
import type {
  AgentId,
  AgentMetadata,
  AgentUsageLimits,
  NormalizedEvent,
  PermissionMode,
  PlanDescriptor,
  PluginCommandsResult,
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
  CodexModelListResponse,
  CodexThreadGoalClearResponse,
  CodexThreadGoalResponse,
  CodexThreadListResponse,
  CodexThreadStartParams,
  CodexThreadReadResponse,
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
  mcpElicitationResponse,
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
  type CodexThreadSummary,
  type CodexTurnHistory,
  type ScannedCodexPlan,
  codexBackgroundCommandWake,
  codexSubagentWake,
} from './codex-utils'
import { bindRunTools, type RunToolAccess, type ToolArguments } from '../tools/agent-tool-endpoint'
import { codexSolusServers, isSolusMcpServer, SolusCallItems } from './codex-solus-tools'
import { CodexLoadedThreads, codexToolsDigest, unloadThread } from './codex-loaded-threads'
import { CodexNativeChildren, type ChildStop, type ChildTurn, type SettledChild } from './codex-native-children'
import type { Turn } from './generated/v2/Turn'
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

/** A thread archived outside Solus refuses `thread/fork` and `thread/resume`.
 *  Only starting a run unarchives it, once: a read must not change the thread. */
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

/** Config overrides for every thread. Concurrent reasoning summaries stop
 *  each tool call from waiting on the reasoning summary (openai/codex#31306,
 *  Codex 0.143.0). Codex sends each summary section whole, not as token deltas,
 *  and only for its built-in OpenAI provider. An older Codex logs the unknown
 *  feature key and ignores it. */
const THREAD_CONFIG = { 'features.concurrent_reasoning_summaries': true } as const

/** Config overrides for a bare run. They keep out the user's and the project's
 *  setup (AGENTS.md, plugins, apps, the skill list, MCP servers), Codex's
 *  permission and environment text, and every built-in tool except web search
 *  when the run needs web access. Codex has no switch for all MCP servers at
 *  once, so each configured one is turned off. */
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
    const servers = (await client.request('config/read', { cwd })).config.mcp_servers
    if (servers && typeof servers === 'object' && !Array.isArray(servers)) {
      for (const name of Object.keys(servers)) config[`mcp_servers.${name}.enabled`] = false
    }
  } catch (err) {
    log.warn('bare_config_read_failed', { error: err instanceof Error ? err.message : String(err) })
  }
  return config
}

/** Max concurrent thread/read calls while indexing Codex message bodies. Keeps a
 *  new user's first full sweep from spiking the RPC channel. */
const CODEX_INDEX_READ_CONCURRENCY = 6
const CODEX_PLAN_SCAN_CONCURRENCY = 6

/** Run `task` over `items` with at most `limit` in flight at once. */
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

/** A seat's app-server is stopped after this long with no run on it (Step 2 plan §3.3). */
const SEAT_CLIENT_IDLE_MS = 15 * 60_000
/** App-servers for member seats at once, beyond the host's own. */
const SEAT_CLIENT_CAP = 8
/** A thread with no turn for this long is unloaded from its app-server. Each
 *  loaded thread runs its own copy of every stdio MCP server, and a thread that
 *  finishes and is left alone (a delegated child, a previewed session) would
 *  otherwise keep them until the host restarts. The next turn's `thread/resume`
 *  loads it again. */
const THREAD_IDLE_UNLOAD_MS = 10 * 60_000
const BACKGROUND_COMMAND_CHECK_MS = 10_000
/** How long Stop waits for Codex to end the turn before Solus settles the run
 *  itself (t3code #27252). Past Codex's own 10 s interrupt request deadline. */
const STOP_CONFIRM_TIMEOUT_MS = 15_000

function isBackgroundTerminalThreadGone(error: unknown): boolean {
  return error instanceof CodexRpcError && /^thread not (found|loaded)\b/i.test(error.message)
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
    // An unloaded thread has no terminals, even if it unloaded between pages.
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

/** A command item on a root thread that has not completed yet. */
interface RunningCommand {
  threadId: string
  /** Codex's handle to the command's terminal; null until Codex names it. */
  processId: string | null
  client: CodexAppServerClient
  /** The command line, which names the task in the clients' background row. */
  command?: string
  /** It outlived the turn that started it. */
  isBackground: boolean
  /** Commands hold by default; false explicitly leaves a service running. */
  waiting?: boolean
  /** A person stopped it, so its completion wakes nobody. */
  isStopping?: boolean
  wasMissing?: boolean
}

type CodexRunHandle = RunHandle & {
  /** The app-server this run lives on: the host's, or the member's seat's. */
  client: CodexAppServerClient
  threadId: string | null
  turnId: string | null
  startedTurnId?: string
  reportStartupPhase?: (phase: ProviderStartupPhase) => void
  startupPhase?: ProviderStartupPhase
  startingMcpServers?: Map<string, Set<string>>
  shouldRetryInterruptOnStart?: boolean
  permissionMode: PermissionMode
  interrupted: boolean
  normalizer: CodexTurnNormalizer
  /** Where this turn's checkpoints go; null for a run that keeps no session. */
  checkpoint: CheckpointTarget | null
  /** Real project working directory — origin cwd recorded on created works. */
  cwd: string
  userMessagePreview: string
  /** The Insights trace of this turn, recorded on its git snapshot. */
  turnTraceId: string | undefined
  /** The run's tools on the host's MCP endpoint; null when the run has none. */
  toolAccess: RunToolAccess | null
  /** The Solus tool calls Codex started, for the endpoint to name. */
  solusCalls: SolusCallItems
  persistent: boolean
  isCompaction: boolean
  /** Armed by Stop: Solus settles the run if Codex has not ended the turn by then. */
  stopTimer?: ReturnType<typeof setTimeout>
  /** Who started the run. A turn that Solus settles ends as them, whatever stopped it. */
  actingScope: ActingScope | null
}

interface CodexSkillsListResponse {
  data?: CodexSkillsByCwd[]
}

interface CodexSkillsByCwd {
  cwd?: string
  skills?: CodexSkill[]
  errors?: unknown[]
}

interface CodexSkill {
  name?: string
  description?: string
  path?: string
  enabled?: boolean
  interface?: {
    displayName?: string
    shortDescription?: string
    defaultPrompt?: string
  }
}

type CodexTurnInputItem =
  | { type: 'text'; text: string; text_elements: unknown[] }
  | { type: 'image'; url: string }
  | { type: 'skill'; name: string; path: string }

type CodexImageAttachment = NonNullable<PromptOptions['imageAttachments']>[number]

export class CodexBackend extends BaseAgentBackend<CodexRunHandle> implements AgentBackend {
  readonly id: AgentId = 'codex'
  /** Read per call: the host replaces the model list when GitHub publishes a new one. */
  get metadata(): AgentMetadata {
    const listed = { ...STATIC_CODEX_METADATA, ...providerModelsFor('codex') }
    const unlisted = unlistedCodexModelProfiles(this.liveModels)
    return Object.keys(unlisted).length ? { ...listed, modelProfiles: unlisted } : listed
  }
  /** The models the host's Codex reports in `model/list`; read once its app-server runs. */
  private liveModels: Model[] = []
  private liveModelsRead: Promise<void> | null = null
  readonly permissions: PermissionResponder

  /** The host's own login. Every catalog read (thread lists, skills, goals) goes here. */
  private client = getCodexAppServerClient()
  /** One app-server per member seat, keyed by user id; started on first use, stopped when idle. */
  private seatClients = new Map<string, SeatClient>()
  private readonly processUpdate = new CodexProcessUpdate(
    () => [this.client, ...this.seatClients.values().map((entry) => entry.client)],
    (client) => this.hasProcessWork(client),
  )
  /** WORKAROUND(openai/codex#54472): which seat last ran each thread, and how to reach that seat's app-server. */
  private readonly threadWriters = new CodexThreadWriters()
  private readerSeats: Pick<SeatManager, 'readerSeat' | 'homeFor'> | null = null
  /** The unload clock of each idle thread, per app-server: one thread can be
   *  loaded on a seat's server for a run and on the host's for a preview. */
  private readonly idleThreads = new Map<CodexAppServerClient, Map<string, ReturnType<typeof setTimeout>>>()
  /** The Solus tools each loaded thread has, per app-server: a turn with other tools loads it again (docs/plans/project-mcp-servers.md). */
  private readonly loadedThreads = new CodexLoadedThreads()
  /** Maps Codex turn/item IDs → sessionId for event routing. */
  private sessionByTurn = new Map<string, string>()
  /** The run that started each turn, until Codex ends the turn. A turn whose run
   *  Solus already settled or replaced belongs to no live run (t3code #25224). */
  private readonly turnOwners = new Map<string, CodexRunHandle>()
  /** Threads whose turn ignored Stop, so Solus settled the run without killing
   *  anything. The next run on the thread force stops that turn first. */
  private readonly unansweredStops = new Map<string, CodexAppServerClient>()
  private stopConfirmTimeoutMs = STOP_CONFIRM_TIMEOUT_MS
  private sessionByItem = new Map<string, string>()
  /** Command items still running on a root thread, by item id. A command that
   *  outlives its turn is background work: its completion arrives after the
   *  run's routing is gone, and this is how it still finds the session. */
  private readonly runningCommands = new Map<string, RunningCommand>()
  private backgroundCommandCheck: ReturnType<typeof setTimeout> | null = null
  private sessionByChildThread = new Map<string, string>()
  /** Native sub-agents still working after the root turn that started them ended. */
  private readonly nativeChildren = new CodexNativeChildren({
    emit: (sessionId, event) => this.emit('normalized', sessionId, event),
    settled: (child) => this.onChildSettled(child),
    interrupt: (turn) => void this.requestInterrupt(turn).then((result) => {
      if (result !== 'sent') this.nativeChildren.abandonStop(turn.threadId)
    }),
  })
  private fileChangesByItem = new Map<string, unknown[]>()
  /** The folders of each Solus session (docs/plans/codebases.md §6). Null where no runtime gave them. */
  private sessionFolders: SessionFolderGate | null = null
  private fileChangeTurnByItem = new Map<string, string>()
  private skillsByCwd = new MemoryCache<string, PluginCommandsResult>({ ttlMs: 5 * 60 * 1000, maxEntries: 64 })
  private planListCache = new MemoryCache<string, PlanDescriptor[]>({ ttlMs: 60_000, maxEntries: 64 })
  private sessionIndexRefresh: Promise<void> | null = null
  private sessionIndexRefreshTimer: ReturnType<typeof setTimeout> | null = null
  /** Each app-server's number, so its request ids cannot collide with another's. */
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
    // A pending request is answered on the app-server it came from.
    this.permissions = new CodexPermissionResponder()
    this.attachClient(this.client)
  }

  /** The question id for a request `client` sent: unique across every app-server on the host. */
  /** Asks the person before a Solus tool that needs approval runs; the endpoint waits on the answer. */
  private askToolApproval(handle: CodexRunHandle, tool: AgentTool, input: ToolArguments, toolUseId: string | undefined): Promise<boolean> {
    if (handle.permissionMode === 'full-access') return Promise.resolve(true)
    const sessionId = handle.threadId
    if (!sessionId) return Promise.resolve(false)
    handle.sawPermissionRequest = true
    const questionId = `solus-tool-${randomUUID()}`
    return new Promise((resolve) => {
      this.permissionResponder().add(questionId, { id: questionId, method: 'item/tool/call', params: {}, sessionId, execute: async (approved: boolean) => resolve(approved) }, handle.client)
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

  /** Every app-server, the host's and each seat's, reports through the same handlers; a failure reaches only its own runs. */
  private attachClient(client: CodexAppServerClient): void {
    client.on('notification', (msg: JsonRpcNotification) => this.onNotification(msg, client))
    client.on('server-request', (msg: JsonRpcRequest) => this.onServerRequest(msg, client))
    client.on('error', (err: Error) => {
      for (const [sessionId, handle] of this.activeRuns) if (handle.client === client) this.emit('error', sessionId, err, handle)
      for (const handle of this.pendingRuns) {
        if (handle.client !== client) continue
        handle._rejectRun(err)
        this.emit('error', null, err, handle)
      }
    })
    client.on('exit', () => {
      this.loadedThreads.clientGone(client)
      // The app-server's terminals and sub-agents die with it.
      for (const [itemId, command] of this.runningCommands) {
        if (command.client === client) this.settleBackgroundCommand(itemId, command, 'killed')
      }
      this.nativeChildren.releaseClient(client)
      for (const [threadId, owner] of this.unansweredStops) {
        if (owner === client) this.unansweredStops.delete(threadId)
      }
      const exitErr = new Error('Codex app-server exited')
      for (const [sessionId, handle] of this.activeRuns) if (handle.client === client) this.emit('error', sessionId, exitErr, handle)
      for (const handle of this.pendingRuns) {
        if (handle.client !== client) continue
        handle._rejectRun(exitErr)
        this.emit('error', handle.agentSessionId, exitErr, handle)
      }
    })
  }

  /**
   * The app-server for a seat, started on first use. The pool is capped: an idle
   * seat's server is stopped to make room, and with none idle the run is refused
   * rather than starting a ninth process on the host.
   */
  private clientFor(seat: TurnSeat | undefined, runtime?: ProviderRuntime): CodexAppServerClient {
    // The host login's app-server is the pool's permanent member: it also serves every catalog read.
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
    // The app-server outlives one turn. It runs in the member's own home, where
    // their GitHub connection is kept current on disk (plans/019-acting-identity.md).
    const client = new CodexAppServerClient({ codexHome: runtime?.homePath ?? seat?.home, launch: runtime?.launch ?? seat?.launch, binaryPath: runtime?.binaryPath, launchArgs: runtime?.launchArgs })
    this.processUpdate.hold(client)
    this.attachClient(client)
    const entry: SeatClient = { client, historyReference: runtime?.historyReference, activeRuns: 0, idleTimer: null }
    this.seatClients.set(key, entry)
    this.armSeatIdle(key, entry)
    log.info('seat_app_server_started', { seat: key, pool: this.seatClients.size })
    return client
  }

  /** WORKAROUND(openai/codex#54472): how a history read finds the seat that last ran a thread. */
  useReaderSeats(seats: Pick<SeatManager, 'readerSeat' | 'homeFor'>): void {
    this.readerSeats = seats
  }

  /**
   * WORKAROUND(openai/codex#54472): the app-server to read a thread's history
   * through. Codex reads an unloaded thread from the projection in its own home
   * and never projects the shared rollout first, so only the seat that last ran
   * the thread is sure to have all of it. The host's app-server answers a thread
   * with no record, a member who is gone, and a full pool. A preview passes
   * `startSeatClient: false`: the session picker must not start a Codex process
   * per row, so it reads the host's when the seat's app-server is stopped.
   *
   * When Codex projects the rollout on read, delete this and read on `this.client`.
   */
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

  /** Holds a seat's app-server for the life of a run; the last release starts the idle clock. */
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
    this.clearIdleThreads(entry.client)
    entry.client.shutdown()
    log.info('seat_app_server_stopped', { userId, pool: this.seatClients.size })
  }

  /** Start a thread's unload clock. A turn that starts on it first stops the clock. */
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
    // Unloading kills the thread's terminals and can end its sub-agents. Its
    // last background command or sub-agent starts the clock again when it settles.
    if (this.hasBackgroundTasks(threadId)) return
    try {
      const { status } = await client.request('thread/unsubscribe', { threadId })
      this.loadedThreads.unloaded(client, threadId)
      log.info('codex_thread_unloaded', { sessionId: threadId, status })
    } catch (error) {
      log.warn('codex_thread_unload_failed', { sessionId: threadId, error: error instanceof Error ? error.message : String(error) })
    }
  }

  /**
   * Unloads a loaded thread whose Solus tools differ from the turn's, so the
   * resume loads it again with them (docs/plans/project-mcp-servers.md). Codex
   * keeps a loaded thread's MCP servers and tool list, and `thread/resume` only
   * rejoins it. A thread with a terminal or sub-agent still running keeps its
   * tools: an unload would end them. A later turn tries again.
   */
  private async reloadForNewTools(handle: CodexRunHandle, threadId: string, toolsDigest: string): Promise<void> {
    const loadedWith = this.loadedThreads.digestOf(handle.client, threadId)
    if (loadedWith === undefined || loadedWith === toolsDigest) return
    if (this.hasBackgroundTasks(threadId)) {
      log.info('codex_thread_tools_kept', { sessionId: threadId, reason: 'background_tasks' })
      return
    }
    try {
      const closed = await unloadThread(handle.client, threadId)
      this.loadedThreads.unloaded(handle.client, threadId)
      log.info('codex_thread_reloaded_for_tools', { sessionId: threadId, closed, known: loadedWith !== null })
    } catch (error) {
      log.warn('codex_thread_reload_failed', { sessionId: threadId, error: error instanceof Error ? error.message : String(error) })
    }
  }

  private permissionResponder(): CodexPermissionResponder {
    // SAFETY: The constructor always assigns CodexPermissionResponder to the public responder interface.
    return this.permissions as CodexPermissionResponder
  }

  useSessionFolders(folders: SessionFolderGate): void {
    this.sessionFolders = folders
    // "Allow for session" on a request that names its paths also makes their folders session folders.
    this.permissionResponder().onAcceptedForSession = (req) => {
      const handle = req.sessionId ? this.activeRuns.get(req.sessionId) : undefined
      const paths = handle?.sessionId ? this.approvalPathsOf(req.method, req.params, handle) : null
      if (handle?.sessionId && paths) folders.attachAllowed(handle.sessionId, paths)
    }
  }

  /**
   * True when an approval request needs no card: each path it names is in a
   * granted folder of the session. Codex gets new writable roots only at the
   * next turn, so a write in a folder that was attached in this turn asks.
   * Only the modes that ask nothing for a write in a writable root accept it.
   * In `supervised` each write asks, also in the working directory, so its
   * card stays.
   */
  private writesInSessionFolders(handle: CodexRunHandle | undefined, method: string, params: any): boolean {
    const folders = this.sessionFolders
    const sessionId = handle?.sessionId
    if (!handle || !folders || !sessionId || (handle.permissionMode !== 'accept-edits' && handle.permissionMode !== 'auto')) return false
    const paths = this.approvalPathsOf(method, params, handle)
    return !!paths && paths.every((path) => folders.grantedFolderOf(sessionId, path) !== null)
  }

  /** The paths that an approval request of a run names, or null (`approvalPaths`). */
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
    // The run's tools are served over the host's MCP endpoint (plans/035 §9).
    // A session keeps one token: Codex may keep a loaded thread's MCP config.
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
    }, sessionState?.sessionId) : null

    let _resolveRun!: () => void
    let _rejectRun!: (err: Error) => void
    const runPromise = new Promise<void>((res, rej) => { _resolveRun = res; _rejectRun = rej })

    handle = {
      // The source is only a branch input; the fork has no provider id yet.
      agentSessionId: conversation.kind === 'resume' ? conversation.threadId : null,
      sessionId: sessionState?.sessionId,
      persistence: request.persistence,
      client,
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
    request: AgentRunRequest,
  ): Promise<void> {
    try {
      const conversation = request.conversation ?? { kind: 'start' }
      let threadId = handle.threadId
      const model = this.resolveModel(request.model ?? null)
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
          codebase: request.codebase,
        }, tools, request.integrationInstructions),
      ].filter(Boolean).join('\n\n')
      const cliSkipConfig = await readCodexSkipConfig(handle.client, handle.cwd, request)
      const config: NonNullable<CodexThreadStartParams['config']> = {
        ...THREAD_CONFIG,
        [`shell_environment_policy.set.${RUNNING_SERVER_SESSION_ENV}`]: handle.sessionId ?? '',
        [`shell_environment_policy.set.${RUNNING_SERVER_PROVIDER_ENV}`]: 'codex',
      }
      const toolsDigest = handle.toolAccess ? codexToolsDigest(tools, request.integrationInstructions, cliSkipConfig) : ''
      if (handle.toolAccess) Object.assign(config, codexSolusServers(handle.toolAccess, tools, toolsDigest))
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

      // A turn that ignored Stop would take this run's input as its own.
      if (threadId && !(conversation.kind === 'fork' && conversation.pointId)) await this.forceStopUnansweredTurn(threadId)

      if (handle.reportStartupPhase) handle.startingMcpServers = new Map()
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
        this.loadedThreads.loadedWith(handle.client, threadId, toolsDigest)
      } else if (!threadId) {
        response = await handle.client.request<CodexThreadStartResponse>('thread/start', { ...threadConfig, reasoning_effort: reasoningEffort })
        threadId = response.thread.id
        this.loadedThreads.loadedWith(handle.client, threadId, toolsDigest)
      } else {
        const resumedThreadId = threadId
        // A loaded thread keeps the tools it loaded with: a resume only rejoins it.
        if (!handle.isCompaction) await this.reloadForNewTools(handle, resumedThreadId, toolsDigest)
        const wasLoaded = this.loadedThreads.digestOf(handle.client, resumedThreadId) !== undefined
        response = await withUnarchivedThread(handle.client, resumedThreadId, async () => {
          this.reportStartup(handle, 'resuming')
          try {
            return await handle.client.request('thread/resume', handle.isCompaction ? { threadId: resumedThreadId } : {
              threadId: resumedThreadId,
              ...threadConfig,
            })
          } finally {
            this.reportStartup(handle, handle.startingMcpServers?.get(resumedThreadId)?.size ? 'mcp' : 'waiting')
          }
        })
        threadId = response.thread.id || threadId
        // A compaction resumes with no config, so the thread's tools are not known after it loads.
        if (handle.isCompaction) this.loadedThreads.loadedUnknown(handle.client, threadId)
        else if (!wasLoaded) this.loadedThreads.loadedWith(handle.client, threadId, toolsDigest)
      }

      // WORKAROUND(openai/codex#54472): this seat's home now holds the thread's whole history.
      if (request.persistence !== 'ephemeral') {
        try {
          this.threadWriters.record(threadId, request.providerRuntime?.historyReference ?? seatKey(request.seat?.seat ?? HOST_LOGIN_SEAT))
        } catch (error) {
          log.warn('codex_thread_writer_record_failed', { sessionId: threadId, error: error instanceof Error ? error.message : String(error) })
        }
      }

      // Promote from pending to active now that we have the real sessionId.
      handle.threadId = threadId
      const startingServers = handle.startingMcpServers?.get(threadId)
      handle.startingMcpServers?.clear()
      if (startingServers?.size) {
        handle.startingMcpServers?.set(threadId, startingServers)
        this.reportStartup(handle, 'mcp')
      }
      this.promoteToActive(handle, threadId)

      this.permissionResponder().setCurrentSessionId(threadId)
      if (!handle.isCompaction || !handle.abortController.signal.aborted) {
        this.emitThreadSessionInit(threadId, threadId, model, response)
      }

      if (handle.isCompaction) {
        if (handle.abortController.signal.aborted) {
          this.finishRun(handle)
          handle._resolveRun()
          this.emit('exit', threadId, null, 'SIGINT', handle)
          return
        }
        const params: ThreadCompactStartParams = { threadId }
        await handle.client.request('thread/compact/start', params)
        return
      }

      if (handle.checkpoint) await beginTurnCheckpoint(handle.checkpoint)

      const summary = await handle.client.request('config/read', { cwd: resolveHomePath(request.cwd) })
        .then(response => response?.config?.model_reasoning_summary ?? 'auto' as const)
        .catch(() => 'auto' as const)

      // Stop landed while the thread was starting: settle the run so its seat
      // app-server and the launcher's wait on runPromise are released.
      if (handle.abortController.signal.aborted) {
        this.finishRun(handle)
        handle._resolveRun()
        this.emit('exit', threadId, null, 'SIGINT', handle)
        return
      }

      const isPlanMode = request.permissionMode === 'plan' && !request.unattended
      const collaborationMode = isPlanMode ? 'plan' : 'default'
      const collaborationReasoningEffort = isPlanMode ? 'medium' : reasoningEffort
      const input = await this.buildTurnInput(request.prompt, request.cwd, request.imageAttachments)
      const turnParams: CodexTurnStartParams = {
        threadId,
        input,
        cwd: resolveHomePath(request.cwd),
        approvalPolicy: approvalPolicyFor(request.permissionMode),
        approvalsReviewer: approvalsReviewerFor(request.permissionMode),
        // Sent at each turn start, so a folder attached in the last turn is writable in this one.
        sandboxPolicy: sandboxPolicyFor(request.permissionMode, (request.additionalDirectories ?? []).map(resolveHomePath)),
        model,
        serviceTier: request.fastMode ? 'fast' : null,
        summary,
        reasoning_effort: reasoningEffort,
        // Send the mode on every turn so a Default turn leaves an earlier Plan
        // turn. Without developer_instructions, Codex supplies its own bundled
        // mode prompt; Solus guidance stays in the thread developer message.
        collaborationMode: { mode: collaborationMode, settings: {
          model,
          reasoning_effort: collaborationReasoningEffort,
        }}
      }
      const turn = await handle.client.request<CodexTurnStartResponse>('turn/start', turnParams)
      const turnId = turn.turn.id
      // A turn an earlier run started on this app-server is still that run's, as `turn/steer` checks.
      const owner = this.turnOwners.get(turnId)
      if (owner && owner !== handle && owner.client === handle.client && owner.threadId === threadId) {
        log.warn('turn_start_turn_mismatch', { sessionId: threadId, turnId })
        throw new Error(`Codex answered with turn ${turnId}, which an earlier run started. Stop the session, then send the prompt again.`)
      }

      this.finishStartup(handle)
      handle.turnId = turnId
      this.turnOwners.set(turnId, handle)
      this.sessionByTurn.set(turnId, threadId)
      // Stop during turn/start had no turn id to interrupt; interrupt it now.
      if (handle.abortController.signal.aborted) this.requestTurnInterrupt(handle)
    } catch (err: any) {
      const sessionId = handle.agentSessionId
      if (sessionId) this.forgetRoutingForSession(sessionId)
      if (handle.turnId) this.turnOwners.delete(handle.turnId)
      // Emit before finishRun: a run that failed before it had an
      // agentSessionId is only reachable through the backend's pending handles,
      // which finishRun empties, so the SessionRuntime would never see the error.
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
    // Stop ends the work the agent started, as cancelling Claude's query does.
    // After the turn ended, that work is all there is to cancel.
    let isStoppingWork = false
    for (const [itemId, command] of this.runningCommands) {
      if (command.threadId !== sessionId) continue
      void this.stopCommand(itemId, command)
      isStoppingWork = true
    }
    // Native sub-agents run on their own threads: interrupting the root turn
    // does not reach them.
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
    // A second Stop on a turn that has not ended is a force stop.
    if (handle.interrupted) {
      this.settleUnansweredStop(handle, true)
      return true
    }
    handle.abortController.abort()
    handle.interrupted = true
    handle.normalizer.interrupt()
    this.requestTurnInterrupt(handle)
    // Every Stop is bounded: an agent that ignores it does not keep the session.
    handle.stopTimer = setTimeout(() => this.settleUnansweredStop(handle, false), this.stopConfirmTimeoutMs)
    handle.stopTimer.unref?.()
    return true
  }

  private requestTurnInterrupt(handle: CodexRunHandle): void {
    const { threadId, turnId } = handle
    if (!threadId || !turnId) return
    const hadStarted = handle.startedTurnId === turnId
    handle.client.request('turn/interrupt', { threadId, turnId }, 10_000).catch((error: Error) => {
      // turn/start can return its id before the app-server activates the turn.
      // The rejection and turn/started may reach us in either order.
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
    // compact/start returns no turn id. Capture it here so Stop can interrupt it.
    if (handle.isCompaction && !handle.turnId) {
      handle.turnId = turnId
      this.turnOwners.set(turnId, handle)
      if (handle.interrupted) this.requestTurnInterrupt(handle)
    } else if (handle.shouldRetryInterruptOnStart && handle.turnId === turnId) {
      handle.shouldRetryInterruptOnStart = false
      this.requestTurnInterrupt(handle)
    }
  }

  /**
   * Codex did not end a stopped turn. Solus settles the run as interrupted, so
   * the session leaves its turn and its queue moves on. On the bound nothing is
   * killed: the thread is marked, and its next run force stops the turn. A
   * force stop (a second Stop) unloads the thread from its app-server now,
   * which ends its turn and terminals; the app-server and its other threads
   * keep running.
   */
  private settleUnansweredStop(handle: CodexRunHandle, isForced: boolean): void {
    clearTimeout(handle.stopTimer)
    const threadId = handle.threadId
    if (!threadId || this.activeRuns.get(threadId) !== handle) return
    log.warn(isForced ? 'codex_stop_forced' : 'codex_stop_unanswered', { sessionId: threadId, turnId: handle.turnId, timeoutMs: this.stopConfirmTimeoutMs })
    this.unansweredStops.set(threadId, handle.client)
    if (isForced) void this.forceStopUnansweredTurn(threadId)
    // Shutdown and the Stop timer call this from outside any acting scope; ending the turn starts Git.
    const finish = () => this.finishCompletedTurn(handle, [], true, null, 'SIGINT', handle.turnId)
    void (handle.actingScope ? withActingScope(handle.actingScope, finish) : finish())
  }

  /** Unload a thread whose turn ignored Stop. Codex reloads it on the next `thread/resume`. */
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
    options: Pick<PromptOptions, 'prompt' | 'imageAttachments'>,
  ): Promise<RunHandle | null> {
    const handle = this.activeRuns.get(sessionId)
    if (!handle?.threadId || !handle.turnId || handle.isCompaction) return null

    const expectedTurnId = handle.turnId
    // SAFETY: buildTurnInput emits only text, image, and skill items accepted by turn/steer.
    const params: CodexTurnSteerParams = {
      threadId: handle.threadId,
      expectedTurnId,
      input: await this.buildTurnInput(
        options.prompt,
        handle.cwd,
        options.imageAttachments,
      ) as CodexTurnSteerParams['input'],
    }

    try {
      const response = await handle.client.request<CodexTurnSteerResponse>('turn/steer', params)
      if (response.turnId !== expectedTurnId) {
        log.warn('steer_turn_mismatch', { turnId: response.turnId, expectedTurnId })
        return null
      }
      log.info('steer_accepted', { sessionId, expectedTurnId })
      return handle
    } catch (error) {
      // The active turn may complete, or enter a non-steerable review/compact
      // turn, between the control-plane check and this request. The caller keeps
      // the input and dispatches it at the next turn boundary.
      if (error instanceof Error && isSteerTurnBoundaryError(error)) {
        log.info('steer_rejected', { sessionId, error: error instanceof Error ? error.message : String(error) })
        return null
      }
      throw error
    }
  }

  /** Every way a run ends comes through here, so this is where a thread goes idle. */
  protected override finishRun(handle: CodexRunHandle): void {
    clearTimeout(handle.stopTimer)
    // A resume can fail before promotion even though it already has a thread ID.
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
      || this.permissionResponder().hasPendingOn(client)
  }

  async activateRelease(update: CodexReleaseUpdate): Promise<void> {
    await this.processUpdate.activate(update)
    this.liveModelsRead = null
    if (this.client.hasStarted) this.readLiveModels()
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
    // Stopping removes the entry, so iterate a copy.
    for (const userId of Array.from(this.seatClients.keys())) this.stopSeatClient(userId)
    this.clearIdleThreads(this.client)
    this.nativeChildren.clear()
    this.client.shutdown()
  }

  /** Read the reasoning levels Codex reports for each model, once per process.
   *  A failed read is tried again on the next refresh. */
  private readLiveModels(): void {
    if (this.liveModelsRead) return
    this.liveModelsRead = (async () => {
      const models: Model[] = []
      let cursor: string | null = null
      do {
        const page: CodexModelListResponse = await this.client.request('model/list', { cursor, includeHidden: false })
        models.push(...page.data)
        cursor = page.nextCursor
      } while (cursor)
      this.liveModels = models
      rememberCodexModels(models)
      this.emit('models-reported')
    })().catch((error) => {
      this.liveModelsRead = null
      log.warn('codex_model_list_failed', { error: error instanceof Error ? error.message : String(error) })
    })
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

  /** Coalesce index sweeps: a burst of requests (completing turns, connecting
   *  clients, list reads) in one window costs one sweep. */
  requestSessionIndexRefresh(): void {
    // A refresh must not turn a Claude-only host into a two-process Codex host.
    // Codex work starts the client; its turn/completed then asks again.
    if (!this.client.hasStarted) return
    this.readLiveModels()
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
    // Threads whose body is already indexed. A thread is (re)read when its row is
    // new, its activity advanced, OR it has no indexed body yet — the last clause
    // covers a session written at session_init whose init timestamp could sit at
    // or past the thread's reported updatedAt, without trusting clock ordering.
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
      // Throttle the history-read fan-out: a new user's first sweep can span
      // thousands of threads, and reading them all at once spikes the RPC channel.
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

  /** `onResume` learns that the thread was dormant and had to be loaded first. */
  private async readLoadedThread<T>(client: CodexAppServerClient, sessionId: string, read: () => Promise<T>, onResume?: () => void): Promise<T> {
    try {
      return await read()
    } catch (error) {
      // Dormant threads must be loaded on their owning app-server before paging.
      if (!(error instanceof Error) || !isThreadNotLoadedError(error)) throw error
      onResume?.()
      await client.request('thread/resume', { threadId: sessionId })
      // A load to read history gives the thread no Solus tools: the next turn loads it again with its own.
      this.loadedThreads.loadedUnknown(client, sessionId)
      this.armThreadIdle(client, sessionId)
      return read()
    }
  }

  async threadFiles(threadId: string): Promise<ThreadFile[]> {
    // The seat that ran the turn has the thread loaded; the picker's rule applies: start no process for this.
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
    // A subagent's thread was run on the same app-server as its parent, so it is read there too.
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

  /** Resolve the caller-safe cache scope for a Codex thread without starting an app-server. */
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

  /** Resolve the rollout file and revision: use the path already learned from
   * `thread/list` when still valid on disk, else ask the app-server once. */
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

  /** Only a materialized, idle thread has a stable on-disk snapshot. Resolve its
   * path through this reader so a changed seat or import cannot hit another file. */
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

  /** Only the turns the page can hold are listed, newest first: a long thread
   *  is not listed whole to open its last turns. */
  async loadSessionPage(request: ProviderPageRequest) {
    const { sessionId, turnLimit, before, cachePage = false } = request
    const beforeTurnId = historyPageTurnId(before)
    return this.readHistoryPage(sessionId, (client) => loadCodexTurnWindow(client, sessionId, beforeTurnId, turnLimit), turnLimit, before, cachePage)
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

  /** Only the first turn's items are read; the turn list itself is a summary. */
  async loadSessionFirstTurn(sessionId: string): Promise<SessionLoadMessage[]> {
    return (await this.readHistoryPage(sessionId, async (client) => (await loadCodexTurns(client, sessionId)).slice(0, 1), 1)).messages
  }

  /** Check revision-validated rollout cache without waking or calling the Codex app-server. */
  private async readCachedHistoryPage(
    sessionId: string,
    cacheScope: string | null,
    turnLimit: number,
    before: string | undefined,
  ): Promise<ProviderHistoryPage | null> {
    if (cacheScope === null || this.isSessionRunning(sessionId)) return null
    const cachedPath = this.historyFilePaths.get(`${cacheScope}\0${sessionId}`)
    if (!cachedPath) return null
    const revision = await historyFileRevision(cachedPath)
    const fastKey = JSON.stringify([sessionId, cachedPath, turnLimit, before])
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

  private async readHistoryPage(sessionId: string, readTurns: (client: CodexAppServerClient) => Promise<CodexTurnHistory[]>, turnLimit: number, before?: string, cachePage = false) {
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
      const fastCached = cachePage ? await this.readCachedHistoryPage(sessionId, cacheScope, turnLimit, before) : null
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
      const key = cacheable ? JSON.stringify([sessionId, file.path, turnLimit, before]) : null
      const loadPage = () => loadCodexHistoryPage(sessionId, turns, async (params) => {
        const requestedAt = performance.now()
        itemRequests++
        try {
          return await client.request<CodexItemsListResponse, CodexItemsListParams>('thread/items/list', params)
        } finally {
          itemRequestMs += performance.now() - requestedAt
        }
      }, turnLimit, before)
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
    // Picker previews need spoken text, not hidden tool history. Keep them on
    // the summary read even though opening the conversation now hydrates tools.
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
    if (await isPlanIndexComplete('codex')) {
      return listIndexedPlans(ANY_ORGANIZATION, 'codex', projectPath, allProjects)
    }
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
    // WORKAROUND(openai/codex#54472): each Codex home keeps its own goals too.
    const client = await this.readerFor(threadId, { startSeatClient: true })
    const response = await client.request<CodexThreadGoalResponse>('thread/goal/get', { threadId })
    return normalizeThreadGoal(response.goal)
  }

  async setThreadGoal(request: ThreadGoalSetRequest): Promise<ThreadGoal> {
    const client = await this.readerFor(request.threadId, { startSeatClient: true })
    const response = await client.request<CodexThreadGoalResponse>('thread/goal/set', request)
    const goal = normalizeThreadGoal(response.goal)
    if (!goal) throw new Error('Codex thread/goal/set returned an invalid goal')
    return goal
  }

  async clearThreadGoal(threadId: string): Promise<boolean> {
    const client = await this.readerFor(threadId, { startSeatClient: true })
    const response = await client.request<CodexThreadGoalClearResponse>('thread/goal/clear', { threadId })
    return response.cleared === true
  }

  async listPluginCommands(workingDirectory: string): Promise<PluginCommandsResult> {
    return this.listCodexSkills(workingDirectory)
  }

  async refreshPluginCommands(): Promise<void> {
    const watchedCwds = this.skillsByCwd.keys({ includeStale: true })
    this.skillsByCwd.clear()
    await Promise.all(watchedCwds.map((cwd) => this.listCodexSkills(cwd, true)))
  }

  async readUsageLimits(seat?: TurnSeat, runtime?: ProviderRuntime): Promise<AgentUsageLimits> {
    const client = this.clientFor(seat, runtime)
    const account = await client.request('account/read', { refreshToken: false })
    const accountEmail = account.account?.type === 'chatgpt' ? account.account.email ?? null : null
    // Signed out: there is no quota to read, and the meter must say how to sign
    // in rather than report a failed read.
    const isSignedOut = account.account === null && account.requiresOpenaiAuth
    if (account.account?.type === 'apiKey' || isSignedOut) {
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
    // `primary`/`secondary` carry no fixed meaning — the window duration is the
    // only reliable discriminator, and either slot may be absent entirely.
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
      planType: snapshot?.planType ?? null,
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
      // Before thread/start returns, buffer by provider thread and app-server.
      // Only the response can associate a new thread with its Solus run.
      const candidates = active ? [active] : this.pendingRuns
      for (const handle of candidates) {
        const serversByThread = handle.startingMcpServers
        if (!serversByThread || handle.client !== client || handle.isCompaction
          || (handle.threadId && handle.threadId !== threadId)) continue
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
      void this.refreshPluginCommands()
      return
    }

    if (msg.method === 'serverRequest/resolved') {
      const requestId = params?.requestId ?? params?.id
      const resolved = requestId === undefined || requestId === null
        ? null
        : this.permissionResponder().resolveServerRequest(this.questionIdFor(client, requestId))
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

    const normalized = handle?.normalizer.push({ method: msg.method, params }) ?? []
    if (handle) {
      handle.toolCallCount = handle.normalizer.summary.toolCallCount
      // A native sub-agent's thread can run another model than the root run.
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
        // A follow-up can run this child again. Keep its routing until the
        // parent run ends and forgetRoutingForSession clears the mapping.
        return
      }
      // A turn just created or updated a thread, so the index catches up. The
      // sweep is coalesced: a burst of completing turns pays for one, not one each.
      if (handle?.persistent) this.requestSessionIndexRefresh()
      const sawRateLimit = handle?.normalizer.summary.sawRateLimit ?? false
      const exitCode = params?.turn?.status === 'failed' && !sawRateLimit ? 1 : wasInterrupted ? null : 0
      const exitSignal = wasInterrupted ? 'SIGINT' : null
      if (handle) {
        // Codex ended the turn, so no late event can come for it.
        if (handle.turnId) this.turnOwners.delete(handle.turnId)
        void this.finishCompletedTurn(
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

  /**
   * An event of a turn whose run already ended or was replaced: a stopped turn
   * that Codex completes late. It would otherwise end the thread's next run
   * early and drop that run's own events (t3code #25224).
   */
  private isEarlierRunTurn(method: string, params: any, client: CodexAppServerClient): boolean {
    const turnId = optionalString(params?.turnId) ?? optionalString(params?.turn?.id)
    const owner = turnId ? this.turnOwners.get(turnId) : undefined
    if (!turnId || !owner?.threadId || owner.client !== client || owner.threadId !== optionalString(params?.threadId)) return false
    if (this.activeRuns.get(owner.threadId) === owner) return false
    if (method === 'turn/completed') {
      this.turnOwners.delete(turnId)
      if (owner.client === this.unansweredStops.get(owner.threadId)) this.unansweredStops.delete(owner.threadId)
    }
    return true
  }

  /** A quota update names the account of the app-server it came from: only that server's runs hear it. */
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
      // A thread started before Solus tools moved to MCP may still offer the old dynamic tools.
      client.respond(msg.id, { success: false, contentItems: [{ type: 'inputText', text: 'This tool moved: call it from the solus MCP server.' }] })
      return
    }

    // Codex asks before it calls an MCP tool. For a Solus tool the endpoint has already asked the person (plans/035 §6).
    if (msg.method === 'mcpServer/elicitation/request' && isSolusMcpServer(optionalString(params?.serverName))) {
      client.respond(msg.id, mcpElicitationResponse(params, { __action: 'accept' }))
      return
    }

    if (msg.method === 'item/tool/requestUserInput' || msg.method === 'mcpServer/elicitation/request') {
      const questionId = this.questionIdFor(client, msg.id)
      this.permissionResponder().add(questionId, { id: msg.id, method: msg.method, params, sessionId }, client)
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
    this.permissionResponder().add(questionId, { id: msg.id, method: msg.method, params, sessionId }, client)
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
    // Gated out in production (debug level off). Skip before touching `msg` so we
    // never build the per-event payload — this runs for every Codex notification.
    if (!isDebugEnabled()) return
    if (isNormalStreamingTextNotification(kind, msg, params)) return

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

  private async finishCompletedTurn<T>(
    handle: CodexRunHandle,
    normalized: NormalizedEvent[],
    partial: boolean,
    exitCode: 0 | 1 | null,
    exitSignal: 'SIGINT' | null,
    turnId: T,
  ): Promise<void> {
    const sessionId = handle.agentSessionId
    // A command still running when the turn ends is background work. Announced
    // before the turn's result, so clients keep its Stop after completion.
    if (!partial) {
      for (const [itemId, command] of this.runningCommands) {
        if (command.threadId !== sessionId || command.isBackground) continue
        command.isBackground = true
        this.emit('normalized', sessionId, { type: 'background_task_started', taskId: itemId, toolUseId: itemId, awaitable: command.waiting === false, kind: 'command', ...(command.command && { description: command.command }) } satisfies NormalizedEvent)
      }
      this.scheduleBackgroundCommandCheck()
    }
    // So is a sub-agent still working, after a completed or a failed root. An
    // interrupted root's normalizer reports nothing more, and an ephemeral
    // run's events never reach the session, so those keep no children.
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
      if (event.type === 'task_complete' && exitCode === 0 && typeof turnId === 'string') event.forkPointId = turnId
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

  /**
   * A command the agent started in the background can finish after its turn
   * has ended. Codex reports it on the settled turn, which no run owns any
   * more; wake the session with the result instead of dropping it. A command
   * that finishes during a turn goes through the normal path.
   */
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

  /** A sub-agent whose root turn ended reports through the root's normalizer,
   *  never through a later root run. Its own thread opened as a session is
   *  that session's run. */
  private deliversDetachedChild(msg: JsonRpcNotification): boolean {
    const threadId = 'threadId' in msg.params ? msg.params.threadId : null
    if (threadId && this.activeRuns.has(threadId)) return false
    return this.nativeChildren.deliver(msg)
  }

  /**
   * A sub-agent's background task settled. With no turn running and nothing
   * else in the background, the root thread may go idle. Codex does not wake
   * a root whose turn ended, so a direct child that ended on its own wakes the
   * session with its report, one wake per child (docs/background-work.md). A
   * root turn already running gets the result from Codex itself. A nested
   * child wakes nobody: it reports to its own parent, so when it is the last
   * task the session's wait ends here. A stopped or killed task ends the wait
   * through its own settle.
   */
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

  /** Ask Codex to interrupt one sub-agent turn. `refused` is an error answer
   *  from Codex, which alone does not say whether the turn still runs. */
  private async requestInterrupt(turn: ChildTurn): Promise<'sent' | 'refused' | 'unanswered'> {
    try {
      await turn.client.request('turn/interrupt', { threadId: turn.threadId, turnId: turn.turnId }, 10_000)
      return 'sent'
    } catch (error) {
      log.warn('codex_child_interrupt_failed', { sessionId: turn.sessionId, childThreadId: turn.threadId, error: error instanceof Error ? error.message : String(error) })
      return error instanceof CodexRpcError ? 'refused' : 'unanswered'
    }
  }

  /**
   * Stop a detached sub-agent. Its task settles from what Codex reports, never
   * from a guess: the interrupted turn's end, or the thread's own turns when
   * the turn id is unknown or the interrupt was refused. A Stop that proves
   * nothing leaves the task visible, to stop again, and answers false.
   */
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
    // Codex refused to interrupt a turn it still runs.
    if (running.turnId === stop.turnId) return false
    return (await this.requestInterrupt(running)) === 'sent'
  }

  /** The child thread's turns, as Codex holds them. Null without an answer. */
  private async readChildTurns(stop: ChildStop): Promise<Turn[] | null> {
    try {
      return await loadCodexTurns(stop.client, stop.threadId, 10_000)
    } catch (error) {
      log.warn('codex_child_read_failed', { sessionId: stop.sessionId, childThreadId: stop.threadId, error: error instanceof Error ? error.message : String(error) })
      return null
    }
  }

  /** Use the owning app-server's terminal list when a completion event is lost. */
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
        // The final output event can arrive just after Codex removes the terminal.
        if (isMissing && command.wasMissing) {
          this.settleBackgroundCommand(itemId, command, command.isStopping ? 'stopped' : 'killed')
        }
        command.wasMissing = isMissing
      }
    })
  }

  /** Forget a command, and end the background task it was. */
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

  /** Stop one command or sub-agent the agent left running, without a turn. */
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

  /** Terminate a command's terminal. It ends with no wake: the person stopped
   *  it, so its result is not news for the agent. */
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
        // An unloaded thread has no terminals left: Codex killed them on unload.
        if (isBackgroundTerminalThreadGone(error)) {
          status = 'killed'
        } else {
          log.warn('codex_background_terminate_failed', { sessionId: command.threadId, itemId, error: error instanceof Error ? error.message : String(error) })
          status = 'failed'
        }
      }
    }
    // Still tracked: Codex did not report the command complete while the request ran.
    if (this.runningCommands.get(itemId) !== command) return true
    this.settleBackgroundCommand(itemId, command, status)
    if (status === 'failed' && command.isBackground) this.emit('background-work-ended', command.threadId)
    return status !== 'failed'
  }

  private sessionIdFor(params: any): string | null {
    // Root thread IDs are session IDs; spawned child threads route back to the
    // active parent session that owns their transcript card.
    const threadId = optionalString(params?.threadId)
    if (threadId) {
      if (this.activeRuns.has(threadId)) return threadId
      return this.sessionByChildThread.get(threadId) ?? null
    }
    const turnId = params?.turnId
    if (turnId) return this.sessionByTurn.get(turnId) ?? null
    const itemId = this.codexItemId(params)
    if (itemId) return this.sessionByItem.get(itemId) ?? null
    // If only one active run, route to it (same heuristic as before)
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
    if (model && this.metadata.models.some((m) => m.id === model)) return model
    return this.metadata.defaultModel
  }

  private async buildTurnInput(prompt: string, workingDirectory: string, imageAttachments?: CodexImageAttachment[]): Promise<CodexTurnInputItem[]> {
    const skill = await this.skillForPrompt(prompt, workingDirectory)
    const textItem = {
      type: 'text' as const,
      text: skill ? this.codexSkillPrompt(prompt, skill.name) : prompt,
      text_elements: [],
    }
    const input: CodexTurnInputItem[] = [
      textItem,
      ...this.imageInputItems(imageAttachments),
    ]
    if (!skill) return input

    if (skill.path) input.push({ type: 'skill', name: skill.name, path: skill.path })
    return input
  }

  private imageInputItems(imageAttachments: CodexImageAttachment[] | undefined): CodexTurnInputItem[] {
    if (!imageAttachments?.length) return []
    return imageAttachments
      .map((image) => this.imageInputItem(image))
      .filter((item): item is CodexTurnInputItem => !!item)
  }

  private imageInputItem(image: CodexImageAttachment): CodexTurnInputItem | null {
    const match = image.dataUrl.match(/^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i)
    if (!match) return null
    return {
      type: 'image',
      url: image.dataUrl,
    }
  }

  private async skillForPrompt(prompt: string, workingDirectory: string): Promise<{ name: string; path?: string } | null> {
    const match = prompt.match(/(^|\n\n)\s*\/([a-zA-Z0-9][a-zA-Z0-9-]*)(?=\s|$)/)
    if (!match) return null

    const requested = match[2]
    const commands = await this.listCodexSkills(workingDirectory)
    const command = [...commands.project, ...commands.global].find((candidate) => (
      candidate.kind === 'skill' &&
      candidate.name === requested
    ))
    return command ? { name: command.name, path: command.path } : null
  }

  private codexSkillPrompt(prompt: string, skillName: string): string {
    return prompt.replace(/(^|\n\n)(\s*)\/([a-zA-Z0-9][a-zA-Z0-9-]*)(?=\s|$)/, (_match, prefix: string, spacing: string) => `${prefix}${spacing}$${skillName}`)
  }

  private async listCodexSkills(workingDirectory: string, forceReload = false): Promise<PluginCommandsResult> {
    const cacheKey = workingDirectory
    const cached = forceReload ? undefined : this.skillsByCwd.get(cacheKey)
    if (cached) return cached

    let response: CodexSkillsListResponse
    try {
      response = await this.client.request<CodexSkillsListResponse>('skills/list', {
        cwds: [workingDirectory],
        forceReload,
      })
    } catch (err) {
      log.warn('skills_list_failed', { error: err instanceof Error ? err.message : String(err) })
      return { global: [], project: [] }
    }
    const cwdResult = (response.data ?? []).find((entry) => entry.cwd === workingDirectory) ?? response.data?.[0]
    const commands = {
      global: (cwdResult?.skills ?? [])
        .flatMap((skill) => skill.enabled !== false && skill.name ? [{
          name: skill.name,
          description: skill.interface?.shortDescription || skill.description || '',
          argumentHint: skill.interface?.defaultPrompt,
          kind: 'skill' as const,
          path: skill.path,
        }] : []),
      project: [],
    }
    this.skillsByCwd.set(cacheKey, commands)
    return commands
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
