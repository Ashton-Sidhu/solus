import type { SessionView } from '@solus/contracts/session-state'
import type { SessionWorkspaceState } from '@solus/contracts/session-workspace'
import { sessionExecutionStatus, type SessionExecution } from '@solus/contracts/session-execution'
import { readThroughPrompt } from './lib/older-history'
import { clearHistoryLoading } from './lib/history-meta'
import type { MobileSessionCache } from "../threads/session-cache"
import type { IssueSnapshot } from '@solus/contracts/task-types'
import { directReviewRequest, type DirectReviewRequest } from '@solus/client-core/direct-review-command'
import { parseReviewCommand } from '@solus/contracts/review'
import { DirectReview, type ReviewSettings } from './lib/direct-review'
import { startsHistoryTurn, type HistoryFindRequest, type SessionHistoryPage } from '@solus/contracts/session-history'
import type { SolusAPI } from '@solus/contracts/host-api'
import type { SecretAnswerValue } from '@solus/contracts/secret-request'
import { agentForProject } from '@solus/contracts/provider-instance-models'
import { availableSessionProvider } from '@solus/contracts/provider-model-settings'
import type { SendOutbox } from '@solus/client-core/send-outbox'
import { searchTargetMatches } from '@solus/contracts/session-search'
import { historySearchMessageId, historySearchTarget } from './lib/history-search-target'
import { sessionFeedHistoryOptions } from '@solus/contracts/session-feed-item'
import { INITIAL_HISTORY_TURNS, OLDER_HISTORY_TURNS, loadSessionHistoryPage, sameHistoryPage } from '@solus/client-core/session-history-page'
import type { AgentId, AgentMetadata, PermissionMode, ReasoningEffort, SessionDescription, SessionMeta, SessionOrigin, SessionRecord, SessionStatus, StatusCardState, WatchSessionResult, GitCheckoutBranchResult, WireNormalizedEvent } from '@solus/contracts/types'
import { sessionOriginOf } from '@solus/contracts/session-starter'
import type { BranchRef } from '@solus/contracts/git-types'
import { isChat } from '@solus/contracts/chat'
import { sameHostPath } from '@solus/contracts/host-path'
import { isSessionBusyStatus, replaceModelProfiles, REQUEST_NOT_ANSWERABLE_CODE, requestExpiryText } from '@solus/contracts/types'
import { isTaskFolderPath, type ProjectMemberFolder, type SessionFolder } from '@solus/contracts/projects'
import { rpcErrorCode, TransportDisconnectedError } from '@solus/client-core/rpc-error'
import type { WorkPolicy } from '@solus/contracts/host-policies'
import { isPermissionModeAbove, isPolicyRefusalCode, type PolicyRefusalCode } from '@solus/contracts/policy'
import { resourceAllows } from '@solus/contracts/permissions'
import type { HostConnection } from '../hosts/host-connections'
import { userKey, type User, type UserId } from '@solus/contracts/user'
import { otherAuthor, requestWaitsOn } from './lib/turn-author'
import {
  conversationContext,
  implementationMode,
  implementPlanPrompt,
  revisePlanPrompt,
  runProjectRoot,
  sessionFolderContext,
  type ConversationRun,
  type RunSettings,
} from './lib/ipc-context'
import { hostAgents } from './lib/host-agents'
import { attachmentKind } from '@solus/contracts/media-types'
import { queuedMessageAttachments, uploadedMessageAttachments, type MessageAttachment } from './lib/message-attachments'
import { newSessionModel, rememberedFastMode, savedSessionModel, selectModel, supportedPermissionMode, supportsFastMode, type AgentCapabilities } from './lib/run-settings'
import { attachmentSizeProblem, composePrompt, uploadAttachment, type AttachmentIo, type PickedFile, type UploadedAttachment } from './lib/attachments'
import { hasHostCapability } from '@solus/client-core/host-capabilities'
import type { ClipboardAttachmentRef } from '@solus/client-core/attachment-clipboard'
import { referencedAttachments, refsOnHost } from './lib/pasted-attachments'
import type { AgentPlanAwaiting } from './lib/agent-plans'
import { RequestAnswers } from './lib/pending-requests'
import { TranscriptModel, type TranscriptChanges, type TranscriptItem } from './lib/transcript-model'
import { OpenTiming, type OpenPaintSource } from './lib/open-timing'
import { readsThreadGoal, SessionGoal } from './lib/session-goal'
import { LARGE_SESSION_BYTES } from '../threads/history-prefetch'
import { isHandoffPending } from './lib/provider-handoff'
import type { QueueAttachment, SessionQueueMutation, SessionQueueSnapshot } from '@solus/contracts/session-queue'
import { parseAgentAuthCommand } from '@solus/contracts/agent-auth'
import { mayWorkLocallyDuringSetup } from '@solus/contracts/setup-card'
import { seatProviderSchema } from '@solus/contracts/seats'
import { AgentAuthFlow } from './agent-auth-flow'
import { resourceAttachRequest, type AttachedIntegrationResource, type Integration, type IntegrationConnectNeeded, type IntegrationCustomServerNeeded } from '@solus/contracts/integration-types'
import { resourceAttachments } from './lib/resource-attachments'
import { Listeners } from '../../lib/listeners'
import { SessionSuggestionsFeed } from './session-suggestions'
import { McpTasksFeed, ResourceWatchesFeed } from './session-records-feed'
import { loweredPermissionMode, workPolicy } from '../policy/lib/policy-view'
import { sessionSyncEnd } from '@solus/client-core/session-sync-card'
import { SESSION_DIVERGED } from '@solus/contracts/session-repositories'
import type { SessionRunHosts } from '../threads/session-run-hosts'
import type { CloudHistory } from '../threads/cloud-history'
import { sessionCloudReadFailure, type SessionCloudReadStatus } from '@solus/client-core/session-cloud-read'
import type { SessionContinuation, SessionContinuationTarget } from '@solus/contracts/session-continuation'


export type ConversationPhase =
  | { kind: 'loading' }
  | { kind: 'ready' }
  | { kind: 'error'; message: string; noAccess?: boolean }

export interface ConversationTarget {
  hostId: string
  record?: Pick<SessionRecord, 'sessionId' | 'provider' | 'projectPath' | 'cwd' | 'model' | 'reasoningEffort' | 'title' | 'customTitle' | 'role' | 'execution'> & Partial<Pick<SessionRecord, 'organizationId' | 'projectRoot' | 'projectId' | 'size'>>
  newSession?: { sessionId: string; provider: AgentId; workingDirectory: string; attachments?: readonly UploadedAttachment[] }
  movedFrom?: string
  carriedTranscript?: TranscriptModel
  fromCloud?: true
}

export interface ConversationDeps {
  onSessionView?(sessionId: string, view: SessionView): void
  isIOS?: boolean
  hasReplacement?(): boolean
  accountScope?: string
  sessionCache?: ReturnType<MobileSessionCache["forHost"]>
  connection: HostConnection
  taskApi?(hostId: string): SolusAPI
  outbox: SendOutbox
  runSettings(): Promise<RunSettings>
  reviewSettings(): ReviewSettings
  organizationId(): string | null
  uuid(): string
  attachmentIo?: AttachmentIo
  runHosts?: Pick<SessionRunHosts, 'noteMeta' | 'noteTurnSettled' | 'promptFields' | 'opened' | 'prepareNewerCopy'>
  cloudHistory?: Pick<CloudHistory, 'read' | 'readCached' | 'isCopy' | 'readOlder' | 'find' | 'noteFindWindow'>
  onChange(changes: TranscriptChanges): void
}

const RUN_CHANGING_EVENTS: ReadonlySet<WireNormalizedEvent['type']> = new Set(['session_queue', 'activity', 'session_continuation', 'goal_updated', 'goal_cleared'])

export function conversationOutboxKey(hostId: string, sessionId: string): string {
  return `${hostId}/${sessionId}`
}

export function conversationOutboxPrefix(hostId: string): string {
  return `solus.sendOutbox.v1.${hostId}/`
}

const HISTORY_CACHE_WAIT_MS = 15
const SAVED_OPENING_CACHE_WAIT_MS = 45
const PREFETCH_WAIT_MS = 45
const COLD_HISTORY_TURNS = 5
const OPENING_PAGE_TURNS = 2

function openingTurnCount(page: SessionHistoryPage): number {
  let turns = 0
  for (const message of page.messages) {
    if (startsHistoryTurn(message) && ++turns === INITIAL_HISTORY_TURNS) break
  }
  return turns
}

interface HistoryPreview {
  resumedWatch?: WatchSessionResult | Promise<WatchSessionResult>
  acceptsCachedPage?(page: SessionHistoryPage): boolean
  loaded?: SessionHistoryPage
  shown: SessionHistoryPage | null
  saved: SessionHistoryPage | null
  timing: OpenTiming | null
  paint(page: SessionHistoryPage | null, source: OpenPaintSource): void
}

interface SendPromptOptions {
  queueComposer?: NonNullable<import('@solus/contracts/types').PromptOptions['queueComposer']>
  permissionMode?: PermissionMode
  delivery?: 'queue' | 'steer'
  clientPromptId?: string
  showsPendingText?: boolean
  onAccepted?: () => void
  onSubmitted?: (clientPromptId: string) => void
  onQueued?: (clientPromptId: string) => void
  onUploadFailed?: () => void
}

type PromptSubmission =
  | { messageId: null; delivered: Promise<void> }
  | { messageId: string; saved: Promise<boolean>; delivered: Promise<void> }

interface InFlightUpload {
  readonly id?: string
  readonly file?: PickedFile
  readonly abort?: AbortController
  cancelled?: boolean
  readonly video?: { type: 'file'; id: string; name: string; mimeType: string; sizeBytes: number; fileUri: string }
  readonly preview?: { type: 'image'; id: string; name: string; mimeType: string; sizeBytes: number; previewUri: string }
  readonly landed: Promise<UploadedAttachment | null>
}

export class ConversationController {
  private failedUploads = new Map<string, { file: PickedFile; reason: string }>()

  get failedAttachments() {
    return [...this.failedUploads].map(([id, failure]) => ({ id, ...failure }))
  }

  private taskBinding: { taskId: string; hostId: string } | null = null
  bindTask(taskId: string, hostId: string): void {
    if (this.started) throw new Error('A started session keeps its task.')
    this.taskBinding = { taskId, hostId }
  }

  model: TranscriptModel
  private flushedModel: TranscriptModel | null = null
  private retained = false
  phase: ConversationPhase = { kind: 'loading' }
  run: ConversationRun
  startedBy: SessionOrigin | null = null
  attachments: readonly UploadedAttachment[] = []
  private uploads: InFlightUpload[] = []
  private attachmentOrder: string[] = []
  private lastLoadedPage: SessionHistoryPage | null = null
  pendingText: { messageId: string; createdAt: string; text: string } | null = null

  private presentPendingText(): void {
    const pending = this.pendingText
    if (!pending) return
    this.pendingText = null
    this.model.addOptimisticUser(pending.messageId, pending.text, 'sending', [], false, Date.parse(pending.createdAt))
  }

  private pendingAdvance: { messageId: string; open: () => void } | null = null
  private heldSend: Promise<void> | null = null
  queue: SessionQueueSnapshot = { held: false, entries: [] }
  threadProvider: AgentId | null
  readonly auth: AgentAuthFlow
  connectNeeded: readonly IntegrationConnectNeeded[] = []
  customServerNeeded: IntegrationCustomServerNeeded | null = null
  readonly connectNeededChanges = new Listeners()
  readonly suggestions: SessionSuggestionsFeed
  readonly mcpTasks: McpTasksFeed
  readonly resourceWatches: ResourceWatchesFeed
  agents: readonly AgentMetadata[] | null = null
  private modelPicked = false
  private readonly policyRefusals = new Map<string, PolicyRefusalCode>()
  runOptionsLoaded: Promise<void> = Promise.resolve()
  get hasStarted(): boolean { return this.started }
  private review: DirectReview | null = null
  get canStopTurn(): boolean {
    return this.review !== null || (isSessionBusyStatus(this.hostStatus) && isSessionBusyStatus(this.model.status))
  }
  private started: boolean
  private hostStatus: SessionStatus = 'idle'
  private projectPath: string
  checkoutBranch: string | null = null
  private projectBranch: string | null = null
  private settings: RunSettings | null = null
  private loadGeneration = 0
  private openingTurnsLeft = 0
  private openingRead: Promise<void> | null = null
  private openingPage: { saved: SessionHistoryPage; result: Promise<SessionHistoryPage | null> } | null = null
  private held: WireNormalizedEvent[] | null = null
  private bufferedCursor?: string
  private appliedCursor?: string
  private watching = false
  private watchBesidePrompt: Promise<void> | null = null
  private liveEvents = 0
  private closed = false
  private readonly cleanups: Array<() => void> = []
  private carried: TranscriptModel | null
  private openedOnHost = false
  private awaitsHostCopy = false
  private reloadsWhenCurrent = false
  isSessionDiverged = false
  continuation: SessionContinuation | null = null
  cloudRead: SessionCloudReadStatus = { kind: 'idle' }
  private hasHostHistory = false
  private readonly settledTurnIds = new Set<string>()
  readonly threadGoal = new SessionGoal()
  readonly requestAnswers = new RequestAnswers()

  constructor(readonly target: ConversationTarget, private readonly deps: ConversationDeps) {
    this.attachments = target.newSession?.attachments ?? []
    this.projectPath = target.record?.projectPath ?? ''
    this.run = initialRun(target, deps.organizationId(), deps.uuid)
    this.started = !!target.record
    this.threadProvider = target.record?.provider ?? null
    this.carried = target.record ? target.carriedTranscript ?? null : null
    this.model = this.carried ?? new TranscriptModel(this.run.sessionId)
    this.flushedModel = this.model
    if (target.record?.execution) this.applyExecution(target.record.execution)
    if (this.carried && deps.cloudHistory?.isCopy(this.carried)) this.cloudRead = { kind: 'ready' }
    const { connection } = deps
    this.auth = new AgentAuthFlow({ connection, notice: (text, tone) => {
      this.model.addNotice(text, tone)
      this.flush()
    } })
    this.cleanups.push(() => this.auth.close())
    this.suggestions = new SessionSuggestionsFeed(connection, () => this.run.sessionId, () => this.context())
    this.cleanups.push(() => this.suggestions.close())
    this.mcpTasks = new McpTasksFeed(connection, () => this.run.sessionId)
    this.resourceWatches = new ResourceWatchesFeed(connection, () => this.run.sessionId)
    this.cleanups.push(() => this.mcpTasks.close(), () => this.resourceWatches.close())
    this.cleanups.push(connection.events.subscribe('session.eventReceived', (payload) => {
      if (payload.sessionId !== this.run.sessionId || (this.retained && !this.watching)) return
      this.receive(payload.event)
      if (payload.cursor) {
        if (this.held) this.bufferedCursor = payload.cursor
        else this.appliedCursor = payload.cursor
      }
    }))
    this.cleanups.push(connection.events.subscribe('integration.connectNeeded', (payload) => {
      if (payload.sessionId === this.run.sessionId) this.askToConnect(payload)
    }))
    this.cleanups.push(connection.events.subscribe('integration.customServerNeeded', (payload) => {
      if (payload.sessionId !== this.run.sessionId) return
      this.customServerNeeded = payload
      this.connectNeededChanges.notify()
    }))
    this.cleanups.push(connection.events.subscribe('session.errorReceived', (payload) => {
      if (payload.sessionId !== this.run.sessionId) return
      this.model.addNotice(`Error: ${payload.error.message}`, 'error')
      if (payload.error.kind === 'auth') this.offerSignInAgain()
      this.flush()
    }))
    this.cleanups.push(connection.events.subscribe('session.executionChanged', (payload) => {
      if (payload.sessionId !== this.run.sessionId || payload.toolId || !this.applyExecution(payload.execution)) return
      this.flush(true)
    }))
    this.cleanups.push(connection.events.subscribe('session.titleChanged', (payload) => {
      if (payload.sessionId !== this.run.sessionId) return
      this.run.title = payload.title
      this.flush(true)
    }))
    this.cleanups.push(connection.facts.subscribe((key) => {
      if (key !== 'machine') return
      const info = connection.facts.value('machine')
      if (!info) return
      this.agents = info.agents.map((agent) => agentForProject(agent, this.agentProject))
      if (this.isDraftSession) {
        this.applyDraftModel()
        this.settleRun()
      }
      this.flush(true)
    }))
    const userKeyOf = () => {
      const id = connection.facts.value('serverInfo')?.user?.id
      return id ? userKey(id) : null
    }
    let userId = userKeyOf()
    this.cleanups.push(connection.facts.subscribe((key) => {
      if (key !== 'serverInfo') return
      const next = userKeyOf()
      if (next === userId) return
      userId = next
      this.flush(true)
    }))
    connection.facts.ensure('policy')
    this.cleanups.push(connection.facts.subscribe((key) => {
      if (key !== 'policy') return
      if (!this.started) this.run.permissionMode = this.policy.clampMode(this.run.permissionMode)
      this.flush(true)
    }))
    this.cleanups.push(connection.onReset(() => { if (!this.retained) void this.load(true) }))
    this.cleanups.push(connection.onAccepted(() => {
      if (this.phase.kind === 'error') void this.load()
      void this.drainOutbox()
    }))
  }

  dismissConnectNeeded(): void {
    this.connectNeeded = []
    this.customServerNeeded = null
    this.connectNeededChanges.notify()
  }

  customServerAdded(integration: Pick<Integration, 'id' | 'name'>): void {
    const sessionId = this.customServerNeeded?.sessionId
    this.customServerNeeded = null
    if (sessionId && !this.connectNeeded.some((open) => open.integrationId === integration.id)) {
      this.connectNeeded = [...this.connectNeeded, { integrationId: integration.id, integrationName: integration.name, sessionId }]
    }
    this.connectNeededChanges.notify()
  }

  get hostId(): string {
    return this.target.hostId
  }

  get showsHostConversation(): boolean {
    return this.hasHostHistory || (this.carried !== null && !this.deps.cloudHistory?.isCopy(this.carried))
  }

  get hostHasNoCopy(): boolean {
    return this.awaitsHostCopy
  }

  get mayDrive(): boolean {
    return resourceAllows({ role: this.target.record?.role }, 'drive.prompt')
  }

  get mayAttachAudio(): boolean {
    return resourceAllows({ role: this.target.record?.role }, 'drive.attach')
  }

  get mayApprove(): boolean {
    return resourceAllows({ role: this.target.record?.role }, 'drive.approve')
  }

  get currentUserId(): UserId | null {
    this.deps.connection.facts.ensure('serverInfo')
    return this.deps.connection.facts.value('serverInfo')?.user?.id ?? null
  }

  get othersTurnAuthor(): User | null {
    return otherAuthor(this.model.latestTurnAuthor, this.currentUserId)
  }

  requestWaitsOn(request: { turnAuthor?: User }): User | null {
    return requestWaitsOn(request, this.currentUserId)
  }

  remindRequest(questionId: string): Promise<boolean> {
    return this.deps.connection.api.sessionRequestRemind(this.run.sessionId, questionId)
  }

  get mayEdit(): boolean {
    return resourceAllows({ role: this.target.record?.role }, 'edit')
  }

  get isDraftSession(): boolean {
    return !this.started && !this.run.agentSessionId
  }

  get canChooseStart(): boolean {
    return this.isDraftSession && !isChat(this.run.workingDirectory)
  }

  private get agentProject(): string {
    return (isTaskFolderPath(this.run.workingDirectory) && this.run.projectRoot) || this.projectPath || this.run.workingDirectory
  }

  get projectRoot(): string {
    return runProjectRoot(this.run)
  }

  isProjectPicked = false

  chooseProject(projectId: string | null): void {
    if (!this.isDraftSession) return
    this.isProjectPicked = true
    this.run.noProject = projectId === null
    this.startWithProject(projectId)
    this.flush(true)
  }

  followFolderProject(projectId: string | null, isPickRemoved = false): void {
    if (!this.isDraftSession) return
    if (this.isProjectPicked && !isPickRemoved) return
    if (!this.isProjectPicked && (this.run.projectId ?? null) === projectId) return
    this.isProjectPicked = false
    this.startWithProject(projectId)
    this.flush(true)
  }

  private startWithProject(projectId: string | null): void {
    if ((this.run.projectId ?? null) === projectId) return
    this.run.projectId = projectId
    this.run.worktreeRepositories = null
  }

  chooseWorktreeRepositories(repositories: readonly string[] | null): void {
    if (!this.canChooseStart) return
    this.run.worktreeRepositories = repositories
    this.flush(true)
  }

  chooseWorktreeBase(baseBranch: string | null): void {
    if (!this.canChooseStart || (this.run.worktreeBaseBranch ?? null) === baseBranch) return
    this.run.worktreeBaseBranch = baseBranch
    this.run.workingDirectory = this.projectDirectory
    this.checkoutBranch = this.projectBranch
    this.flush(true)
  }

  async chooseCheckoutBranch(branch: Pick<BranchRef, 'name' | 'remoteOnly'>, options?: { create: boolean; cwd: string }): Promise<string | null> {
    if (!this.canChooseStart) return 'The session has started.'
    const project = this.projectDirectory
    let result: GitCheckoutBranchResult
    try {
      const ctx = options ? this.context() : this.projectCheckoutContext()
      if (options && ctx.session.workingDirectory !== options.cwd) return 'The checkout has changed.'
      result = await this.deps.connection.api.gitCheckoutBranch(ctx, branch.name, { remoteOnly: branch.remoteOnly, ...(options?.create && { create: true }) })
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
    if (!result.success) return result.error || "Couldn't switch the branch."
    const workingDirectory = result.workingDirectory ?? options?.cwd ?? project
    const picked = result.gitContext?.branch ?? branch.name
    if (workingDirectory === project) this.projectBranch = picked
    if (this.canChooseStart) {
      this.checkoutBranch = picked
      this.run.worktreeBaseBranch = null
      this.run.workingDirectory = workingDirectory
    }
    this.flush(true)
    return null
  }

  get checkoutWorktree(): string | null {
    return this.run.workingDirectory === this.projectDirectory ? null : this.run.workingDirectory
  }

  get projectDirectory(): string {
    return this.isDraftSession ? this.target.newSession?.workingDirectory ?? this.run.workingDirectory : this.projectRoot
  }

  private projectCheckoutContext() {
    const ctx = this.context()
    const project = this.projectDirectory
    return { ...ctx, session: { ...ctx.session, workingDirectory: project, projectPath: runProjectRoot({ workingDirectory: project, projectRoot: this.run.projectRoot }) } }
  }

  async branches(): Promise<{ branches: BranchRef[]; currentBranch: string | null }> {
    const [branches, identity] = await Promise.all([
      this.deps.connection.api.worktreeBranches(this.projectCheckoutContext(), { skipFetch: true }),
      this.deps.connection.api.gitIdentity(this.projectDirectory).catch(() => null),
    ])
    return { branches, currentBranch: identity?.branch ?? null }
  }

  get policy(): WorkPolicy {
    return workPolicy(this.deps.connection.facts.value('policy'), this.target.record?.organizationId ?? this.run.organizationId)
  }

  lowerModeFor(clientPromptId: string): PermissionMode | null {
    return this.policyRefusals.get(clientPromptId) === 'PERMISSION_MODE_ABOVE_LIMIT' ? loweredPermissionMode(this.policy, this.run.permissionMode) : null
  }

  async lowerModeAndRetry(clientPromptId: string): Promise<void> {
    const mode = this.lowerModeFor(clientPromptId)
    if (!mode) return
    this.updateRun({ permissionMode: mode })
    await this.retry(clientPromptId)
  }

  capabilitiesOf(provider: AgentId): AgentCapabilities {
    return this.agents?.find((agent) => agent.id === provider)?.capabilities
  }

  async load(resume = false): Promise<void> {
    if (this.closed) return
    this.openingTurnsLeft = 0
    this.openingRead = null
    this.openingPage = null
    const generation = ++this.loadGeneration
    const afterEvent = resume && this.phase.kind === 'ready' ? this.appliedCursor : undefined
    this.appliedCursor = undefined
    this.bufferedCursor = undefined
    if (afterEvent) {
      this.held = []
      this.setPhase({ kind: 'loading' })
      const watched = await this.watch(afterEvent).catch(() => null)
      if (this.closed || generation !== this.loadGeneration) return
      if (watched?.resumed) {
        this.applyWatch(watched)
        this.releaseEvents(afterEvent)
        this.phase = { kind: 'ready' }
        this.flush(true)
        void this.suggestions.refresh()
        void this.mcpTasks.refresh()
        void this.resourceWatches.refresh()
        void this.drainOutbox()
        return
      }
    }
    this.bufferedCursor = undefined
    let receivedHistory: TranscriptModel | null = null
    const preview: HistoryPreview = {
      shown: null,
      saved: null,
      timing: generation === 1 && this.target.record ? OpenTiming.start(this.hostId, this.run.sessionId) : null,
      paint: (page: SessionHistoryPage | null, source: OpenPaintSource) => {
        if (!page || this.closed || generation !== this.loadGeneration || receivedHistory || (this.phase.kind === 'error' && this.phase.noAccess) || this.model.order.length) return
        if (this.phase.kind === 'loading' && this.deps.connection.state.readiness === 'ready' &&
            (isSessionBusyStatus(this.hostStatus) || page.runningTurnStartedAt !== undefined || this.held?.length)) return
        this.model = preview.timing ? preview.timing.build(() => TranscriptModel.fromHistory(this.run.sessionId, page)) : TranscriptModel.fromHistory(this.run.sessionId, page)
        preview.shown = page
        preview.timing?.shown(source)
        this.flush(true)
      },
    }
    const cache = this.target.record && !this.target.movedFrom && !this.target.fromCloud ? this.deps.sessionCache : undefined
    const syncCached = cache?.memoryPage(this.run.sessionId) ?? null
    const prefetched = !syncCached && (cache?.prefetching(this.run.sessionId) ?? false)
    const hasSavedPage = !!syncCached || cache?.hasHistoryKey(this.run.sessionId)
    const definiteCacheMiss = !prefetched && hasSavedPage === false
    const cached = syncCached
      ? Promise.resolve(syncCached)
      : definiteCacheMiss
        ? undefined
        : cache?.history(this.run.sessionId).catch(() => null)
    if (!syncCached && !definiteCacheMiss) {
      if (prefetched && cache && hasSavedPage) {
        void cache.warmMemory(this.run.sessionId).then(diskPage => {
          if (diskPage && !preview.shown && preview.acceptsCachedPage?.(diskPage) !== false) {
            preview.saved ??= diskPage
            preview.timing?.savedPageRead(false)
            preview.paint(diskPage, 'saved')
          }
        }, () => {})
      }
      void cached?.then(page => {
        preview.saved = page
        if (page) preview.timing?.savedPageRead(prefetched)
        if (!preview.shown && page && preview.acceptsCachedPage?.(page) !== false) preview.paint(page, prefetched ? 'prefetch' : 'saved')
      })
    }
    this.held = []
    this.watching = false
    if (syncCached) {
      this.phase = { kind: 'loading' }
    } else {
      this.setPhase({ kind: 'loading' })
    }
    try {
      const history = this.readHistory(generation, cached, preview, syncCached, hasSavedPage)
      if (syncCached) {
        preview.saved = syncCached
        preview.timing?.savedPageRead(false)
        if (!preview.shown && preview.acceptsCachedPage?.(syncCached) !== false) preview.paint(syncCached, 'saved')
        if (!preview.shown) this.flush(true)
      }
      const settings = this.applyRunSettingsOnce()
      this.runOptionsLoaded = settings.then(() => {
        if (!this.closed && generation === this.loadGeneration) return this.loadRunOptions(generation)
      })
      void this.runOptionsLoaded.catch(() => {})
      const model = await history
      if (!model || generation !== this.loadGeneration) return
      receivedHistory = model
      const [watched] = await Promise.all([preview.resumedWatch ?? this.watch(), settings])
      if (generation !== this.loadGeneration) return
      if (model !== this.model) {
        this.keepUnsentPrompts(model)
        model.sessionFolders = this.model.sessionFolders
        if (this.executionRevision) model.setStatus(this.hostStatus)
        this.model = model
      }
      this.lastLoadedPage = preview.loaded ?? null
      if (!this.awaitsHostCopy && model !== this.carried) {
        this.hasHostHistory = true
        this.cloudRead = { kind: 'idle' }
      }
      this.releaseEvents()
      if (generation !== this.loadGeneration || this.closed) return
      preview.timing?.shown('host')
      this.applyWatch(watched)
      this.phase = { kind: 'ready' }
      if (this.started) {
        void this.suggestions.refresh()
        void this.mcpTasks.refresh()
        void this.resourceWatches.refresh()
      }
      this.flush(true)
      if (this.started && !this.openedOnHost) {
        this.openedOnHost = true
        void this.prepareRunHost()
      }
      void this.drainOutbox()
    } catch (error) {
      if (generation !== this.loadGeneration) return
      this.held = null
      if (error instanceof Error && ['FORBIDDEN', 'NOT_FOUND', 'UNAUTHORIZED'].includes(rpcErrorCode(error) ?? '')) {
        void this.deps.sessionCache?.saveHistory(this.run.sessionId, null)
        this.model = TranscriptModel.fromHistory(this.run.sessionId, { messages: [], before: null })
        this.flush(true)
        this.setPhase({ kind: 'error', message: error.message, noAccess: true })
        return
      }
      this.setPhase({ kind: 'error', message: error instanceof Error ? error.message : String(error) })
      if (receivedHistory && !this.model.order.length) {
        this.model = receivedHistory
        this.flush(true)
      } else {
        preview.paint(preview.saved, 'saved')
      }
    }
  }

  private applyDraftModel(): void {
    if (!this.isDraftSession || this.modelPicked) return
    const preferred = this.target.newSession?.provider ?? this.run.provider
    const provider = availableSessionProvider(preferred, this.agents ?? []) ?? preferred
    this.run.provider = provider
    Object.assign(this.run, newSessionModel(provider, this.settings, this.agents?.find((agent) => agent.id === provider)))
  }

  private async applyRunSettingsOnce(): Promise<void> {
    if (this.settings) return
    this.settings = await this.deps.runSettings()
    this.run.permissionMode = this.started ? this.settings.defaultPermissionMode : this.policy.defaultMode(this.settings.defaultPermissionMode)
    if (this.isDraftSession) this.applyDraftModel()
    else if (!this.run.preferredModel) Object.assign(this.run, newSessionModel(this.run.provider, this.settings, this.agents?.find((agent) => agent.id === this.run.provider)))
    else this.run.fastMode = rememberedFastMode(this.run.provider, this.run.preferredModel, this.settings)
    this.settleRun()
  }

  async checkForNewModels(): Promise<void> {
    const { connection } = this.deps
    const status = await connection.api.modelProfilesCheck().catch(() => null)
    if (!status || this.closed) return
    replaceModelProfiles(status.profiles)
    const agents = await hostAgents(connection)
    if (!agents || this.closed) return
    this.agents = agents.map((agent) => agentForProject(agent, this.agentProject))
    this.flush(true)
  }

  private async loadRunOptions(generation: number): Promise<void> {
    const agents = await hostAgents(this.deps.connection)
    if (generation !== this.loadGeneration || this.closed) return
    const prevAgents = this.agents
    const prevMode = this.run.permissionMode
    const prevModel = this.run.preferredModel
    const prevFast = this.run.fastMode
    if (agents) {
      this.agents = agents.map((agent) => agentForProject(agent, this.agentProject))
      this.applyDraftModel()
    }
    this.settleRun()
    const changed = this.agents !== prevAgents ||
      this.run.permissionMode !== prevMode || this.run.preferredModel !== prevModel || this.run.fastMode !== prevFast
    if (changed) this.flush(true)
  }

  private settleRun(): void {
    const defaultMode = this.settings?.defaultPermissionMode ?? 'supervised'
    this.run.permissionMode = supportedPermissionMode(this.run.permissionMode, this.capabilitiesOf(this.run.provider), defaultMode)
    if (!supportsFastMode(this.run.provider, this.run.preferredModel, this.agents?.find((agent) => agent.id === this.run.provider))) this.run.fastMode = false
  }

  private async readHistory(
    generation: number,
    cached: Promise<SessionHistoryPage | null> | undefined,
    preview: HistoryPreview,
    syncCached: SessionHistoryPage | null,
    hasSavedPage: boolean | undefined,
  ): Promise<TranscriptModel | null> {
    if (!this.started) return new TranscriptModel(this.run.sessionId)
    const api = this.deps.connection.api
    const timing = preview.timing
    const historyApi = timing ? {
      loadSessionPage: (request: Parameters<typeof api.loadSessionPage>[0]) => {
        timing.requestSent()
        return api.loadSessionPage(request).finally(() => timing.answered())
      },
    } : api
    const largeOpening = this.deps.isIOS && generation === 1 && (cached !== undefined || hasSavedPage === false) && (this.target.record?.size ?? 0) >= LARGE_SESSION_BYTES
    let turnLimit = INITIAL_HISTORY_TURNS
    if (largeOpening && hasSavedPage !== undefined) turnLimit = OPENING_PAGE_TURNS
    else if (generation === 1 && hasSavedPage === false) turnLimit = COLD_HISTORY_TURNS
    if (largeOpening && turnLimit === OPENING_PAGE_TURNS) {
      const deadline = performance.now() + SAVED_OPENING_CACHE_WAIT_MS
      preview.acceptsCachedPage = page => (hasSavedPage && performance.now() <= deadline) ||
        openingTurnCount(page) <= OPENING_PAGE_TURNS
    }
    const connectionGeneration = this.deps.connection.state.sessionGeneration
    const firstSource = this.historySource
    const opens = !this.target.movedFrom && !this.target.fromCloud
    let openingDescription: SessionDescription | undefined
    const adoptedPrefetch = opens && !largeOpening
      ? this.deps.sessionCache?.inFlightPrefetch?.(this.run.sessionId, {
          provider: firstSource.provider,
          projectPath: firstSource.projectPath,
          turnLimit,
        }) ?? null
      : null
    let descriptionPromise: Promise<SessionDescription | null> | null = null
    if (adoptedPrefetch) {
      descriptionPromise = api.describeSession(this.run.sessionId).catch(() => null)
      const pendingWatch = this.watch()
      void pendingWatch.catch(() => {})
      preview.resumedWatch = pendingWatch
    }
    const cacheWaitMs = syncCached === null && hasSavedPage === false
      ? 0
      : largeOpening
        ? SAVED_OPENING_CACHE_WAIT_MS
        : this.deps.sessionCache?.prefetching(this.run.sessionId) ? PREFETCH_WAIT_MS : HISTORY_CACHE_WAIT_MS
    const firstPage = this.target.movedFrom || this.target.fromCloud ? null
      : adoptedPrefetch
        ? adoptedPrefetch.then(prefetchedPage => {
            if (prefetchedPage) return prefetchedPage
            return loadSessionHistoryPage(historyApi, { ...firstSource, turnLimit, ...sessionFeedHistoryOptions, knownHistoryBlocks: [] },
              syncCached ?? (hasSavedPage && cached ? () => cached : undefined), HISTORY_CACHE_WAIT_MS)
          })
        : loadSessionHistoryPage(historyApi, { ...firstSource, turnLimit, ...sessionFeedHistoryOptions, knownHistoryBlocks: [], ...(opens && { openSession: true }) },
            syncCached ?? (hasSavedPage && cached ? () => cached : undefined), cacheWaitMs,
            {
              cachedTurnLimit: largeOpening ? page => {
                if (openingTurnCount(page) > OPENING_PAGE_TURNS) turnLimit = INITIAL_HISTORY_TURNS
                if (turnLimit === OPENING_PAGE_TURNS && page.before && page.historyRevision && !this.closed && generation === this.loadGeneration) {
                  const before = page.before
                  const result = Promise.resolve().then(() => api.loadSessionPage({
                    ...firstSource, before, turnLimit: OPENING_PAGE_TURNS, ...sessionFeedHistoryOptions,
                  })).catch(() => null)
                  this.openingPage = { saved: page, result }
                }
                return turnLimit
              } : undefined,
              onOpened: opens ? opened => {
                openingDescription = opened.openingDescription
                if (opened.resumedWatch) {
                  this.acceptWatch(generation, connectionGeneration)
                  preview.resumedWatch = opened.resumedWatch
                }
              } : undefined,
            })
    let waitingForDescription = true
    void firstPage?.then(page => {
      const active = openingDescription?.lineage?.active
      if (waitingForDescription && (!active || active.provider === firstSource.provider)) preview.paint(page, 'host')
    }).catch(() => {})
    const opened = opens && !adoptedPrefetch ? await firstPage?.then(() => openingDescription, () => undefined) : undefined
    const description = opened ?? await (descriptionPromise ?? api.describeSession(this.run.sessionId).catch(() => null))
    waitingForDescription = false
    if (generation !== this.loadGeneration) return null
    this.startedBy = sessionOriginOf(description?.meta?.startedBy)
    this.deps.runHosts?.noteMeta(this.hostId, description?.meta)
    this.followHostCopy(description?.meta ?? null)
    const lineage = description?.lineage
    if (lineage) {
      this.run.agentSessionId = lineage.active.providerSessionId ?? null
      this.followThread(lineage.active.provider)
    }
    if (this.carried) return this.carried
    if (this.awaitsHostCopy) return this.deps.cloudHistory?.isCopy(this.model) ? this.model : new TranscriptModel(this.run.sessionId)
    const source = this.historySource
    const page = await (firstPage && source.provider === firstSource.provider && source.projectPath === firstSource.projectPath
      ? firstPage
      : api.loadSessionPage({ ...source, turnLimit, ...sessionFeedHistoryOptions }))
    if (generation !== this.loadGeneration) return null
    if (this.openingPage && (source.provider !== firstSource.provider || source.projectPath !== firstSource.projectPath ||
        !sameHistoryPage(this.openingPage.saved, page))) this.openingPage = null
    if (page.before) this.openingTurnsLeft = INITIAL_HISTORY_TURNS - openingTurnCount(page)
    if (page.messages.at(-1)?.loginRefused) this.offerSignInAgain()
    if (!preview.saved || preview.saved.historyRevision !== page.historyRevision || !sameHistoryPage(preview.saved, page)) void this.deps.sessionCache?.saveHistory(this.run.sessionId, page)
    preview.loaded = page
    if (preview.shown && sameHistoryPage(preview.shown, page)) return this.model
    if (this.model.order.length > 0 && this.lastLoadedPage && sameHistoryPage(this.lastLoadedPage, page)) return this.model
    return timing ? timing.build(() => TranscriptModel.fromHistory(this.run.sessionId, page)) : TranscriptModel.fromHistory(this.run.sessionId, page)
  }

  private followHostCopy(meta: Pick<SessionMeta, 'cwd' | 'projectPath'> | null): void {
    const { movedFrom, fromCloud } = this.target
    this.awaitsHostCopy = !!fromCloud && !meta
    if (!(movedFrom || fromCloud) || !meta?.cwd) return
    this.run.workingDirectory = meta.cwd
    this.projectPath = meta.projectPath
  }

  private offerSignInAgain(): void {
    const provider = seatProviderSchema.safeParse(this.threadProvider ?? this.run.provider)
    if (provider.success) this.auth.noteLoginRefused(provider.data)
  }

  get historySource() {
    return {
      sessionId: this.run.sessionId,
      projectPath: this.projectPath || this.run.workingDirectory || undefined,
      provider: this.threadProvider ?? this.run.provider,
    }
  }

  async readToolInput(key: string): Promise<string> {
    const inputs = await this.deps.connection.api.loadSessionToolInputs({ ...this.historySource, keys: [key] })
    const input = inputs.find(entry => entry.key === key)
    if (!input) throw new Error('The host no longer has the full tool input.')
    return input.toolInput
  }

  get canFillOpeningHistory(): boolean {
    return !this.closed && this.held === null && this.phase.kind !== 'error' && this.openingTurnsLeft > 0 && !!this.model.olderCursor && !this.model.history.loading
  }

  get hasOpeningPage(): boolean {
    return this.openingPage !== null
  }

  readonly fillOpeningHistory = async (beforeInsert: () => Promise<void> = () => Promise.resolve()): Promise<void> => {
    if (!this.canFillOpeningHistory || this.openingRead) return
    const turns = Math.min(OPENING_PAGE_TURNS, this.openingTurnsLeft)
    this.openingTurnsLeft -= turns
    const read = this.readOlder(turns, { opening: true, beforeInsert })
    this.openingRead = read
    try {
      await read
    } finally {
      if (this.openingRead === read) this.openingRead = null
    }
  }

  async loadOlder(throughEntryId?: string, beforeInsert?: () => Promise<void>): Promise<void> {
    this.openingTurnsLeft = 0
    const generation = this.loadGeneration
    if (this.openingRead) await this.openingRead
    if (this.closed || generation !== this.loadGeneration) return
    const search = throughEntryId ? historySearchTarget(throughEntryId) : undefined
    if (throughEntryId && await this.readFindHistory({ kind: 'jump', target: search ?? { entryId: throughEntryId } })) return
    if (!throughEntryId && this.model.historyWindow) return this.loadHistoryGap('older', beforeInsert)
    await this.readOlder(OLDER_HISTORY_TURNS, { throughEntryId: search ? undefined : throughEntryId, beforeInsert })
  }

  resolveHistoryJump(messageId: string): string {
    const target = historySearchTarget(messageId)
    if (!target) return messageId
    const anchored = this.model.historySearchAnchor
    if (anchored?.key === messageId) return anchored.id
    for (const id of this.model.visibleOrder) {
      const item = this.model.visibleItem(id)
      if (!item || (item.kind !== 'user' && item.kind !== 'assistant')) continue
      if (searchTargetMatches(target, { ...item, role: item.kind, content: item.text })) return id
    }
    return messageId
  }

  async loadHistoryGap(direction: 'older' | 'newer', beforeInsert?: () => Promise<void>): Promise<void> {
    const cursor = this.model.historyWindow?.[direction]
    if (cursor) await this.readFindHistory({ kind: 'gap', cursor }, direction, beforeInsert)
  }

  private async readFindHistory(find: HistoryFindRequest, direction?: 'older' | 'newer', beforeInsert?: () => Promise<void>): Promise<boolean> {
    const model = this.model
    const before = model.olderCursor
    if (!before || model.history.loading) return true
    const generation = this.loadGeneration
    const current = () => !this.closed && generation === this.loadGeneration && model === this.model && model.olderCursor === before
    model.history = { ...model.history, loading: true, error: null }
    this.flush(true)
    try {
      const cloud = this.deps.cloudHistory
      const page = await (cloud?.isCopy(model) ? cloud.find(model, find) : this.deps.connection.api.loadSessionPage({
        ...this.historySource, ...sessionFeedHistoryOptions, turnLimit: 1, before, find,
      }))
      if (beforeInsert) await beforeInsert()
      if (!current()) return true
      return this.applyFindPage(model, page, find, direction)
    } catch (error) {
      if (current()) model.history = { ...model.history, error: error instanceof Error ? error.message : 'Could not load activity.' }
      return true
    } finally {
      model.history = clearHistoryLoading(before, model.history)
      if (current()) this.flush(true)
    }
  }

  private applyFindPage(model: TranscriptModel, page: SessionHistoryPage, find: HistoryFindRequest, direction?: 'older' | 'newer'): boolean {
    if (page.findWindow === undefined && !direction) {
      if (model.historyWindow) throw new Error('The host could not open this message.')
      return false
    }
    if (!page.findWindow || (find.kind === 'jump' && !page.findAnchorId)) {
      throw new Error('The matching message is no longer available.')
    }
    model.applyFindWindow(page, direction)
    if (page.turnDiffs) this.deps.cloudHistory?.noteFindWindow(model, page.turnDiffs)
    if (find.kind === 'jump' && page.findAnchorId && !model.visibleItem(page.findAnchorId)) {
      throw new Error('The matching message is no longer available.')
    }
    if (find.kind === 'jump' && !('entryId' in find.target) && page.findAnchorId) {
      model.historySearchAnchor = { key: historySearchMessageId(find.target), id: page.findAnchorId }
    }
    return true
  }

  private async olderHostPage(cursor: string, turnLimit: number, opening: boolean, throughEntryId: string | undefined, current: () => boolean) {
    const prepared = opening && this.openingPage?.saved.before === cursor ? this.openingPage.result : undefined
    this.openingPage = null
    if (prepared) {
      const earlier = await prepared
      if (!current()) return null
      if (earlier) return earlier
    }
    return this.deps.connection.api.loadSessionPage({
      ...this.historySource, turnLimit, ...sessionFeedHistoryOptions, before: cursor,
      ...(throughEntryId && { throughEntryId }),
    })
  }

  private async readOlder(turnLimit: number, options: {
    opening?: boolean
    throughEntryId?: string
    beforeInsert?: () => Promise<void>
  }): Promise<void> {
    const { opening = false, throughEntryId, beforeInsert } = options
    const cursor = this.model.olderCursor
    const isCloudRead = this.deps.cloudHistory?.isCopy(this.model) === true
    if (!cursor || this.model.history.loading || (this.phase.kind !== 'ready' && !isCloudRead && !opening)) return
    const generation = this.loadGeneration
    const model = this.model
    const active = () => !this.closed && generation === this.loadGeneration && model === this.model
    const current = () => active() && model.olderCursor === cursor
    const reading = () => current() && !this.retained
    model.history = { ...model.history, loading: true, error: null }
    this.flush(true)
    try {
      if (isCloudRead) {
        await this.deps.cloudHistory?.readOlder(model, throughEntryId, beforeInsert, reading)
        return
      }
      const read = (before: string) => this.olderHostPage(before, turnLimit, opening, throughEntryId, current)
      const page = throughEntryId ? await read(cursor) : await readThroughPrompt(cursor, read, reading)
      if (!page) return
      if (beforeInsert) await beforeInsert()
      if (!reading()) return
      if (page.before === cursor) throw new Error('The host repeated a history cursor.')
      model.prependHistory(page)
    } catch (error) {
      if (current()) {
        this.openingTurnsLeft = 0
        model.history = { ...model.history, error: error instanceof Error ? error.message : 'Could not load earlier turns.' }
      }
    } finally {
      model.history = clearHistoryLoading(cursor, model.history)
      if (active()) this.flush(true)
    }
  }

  private sameCloudTranscript(left: TranscriptModel, right: TranscriptModel): boolean {
    return left.visibleOrder.length === right.visibleOrder.length
      && left.olderCursor === right.olderCursor
      && left.visibleOrder.at(-1) === right.visibleOrder.at(-1)
  }

  async readCloudHistory(): Promise<void> {
    const history = this.deps.cloudHistory
    if (!history || !this.started || this.showsHostConversation || this.cloudRead.kind === 'loading' || this.closed) return
    const provider = this.threadProvider ?? this.run.provider
    this.cloudRead = { kind: 'loading' }
    this.flush(true)
    let cachedModel: TranscriptModel | null = null
    let finished = false
    const preview = history.readCached(this.run.sessionId, provider).then(model => {
      if (!model || finished || this.closed || this.showsHostConversation) return
      cachedModel = model
      this.keepUnsentPrompts(model)
      this.model = model
      this.cloudRead = { kind: 'ready' }
      this.flush(true)
    }).catch(() => {})
    try {
      const model = await history.read(this.run.sessionId, provider)
      finished = true
      if (this.closed || this.showsHostConversation) return
      if (!cachedModel || !this.sameCloudTranscript(model, cachedModel)) {
        this.keepUnsentPrompts(model)
        this.model = model
      }
      this.cloudRead = { kind: 'ready' }
    } catch (error) {
      await preview
      if (this.closed || this.showsHostConversation || cachedModel) return
      this.cloudRead = { kind: 'error', failure: error instanceof Error ? sessionCloudReadFailure(error) : { cause: 'unknown', code: null } }
    }
    this.flush(true)
  }

  private keepUnsentPrompts(model: TranscriptModel): void {
    for (const record of this.deps.outbox.entriesFor(this.outboxKey, this.deps.accountScope)) {
      model.addOptimisticUser(record.clientPromptId, record.text, record.lastError ? 'failed' : 'queued', queuedMessageAttachments(record.payload))
      if (record.lastError) model.markDelivery(record.clientPromptId, 'failed', record.lastError)
    }
  }

  async send(text: string, options: SendPromptOptions = {}): Promise<void> {
    await this.submit(text, options).delivered
  }

  submit(text: string, options: SendPromptOptions = {}): PromptSubmission {
    const prompt = text.trim()
    if ((this.run.provider === 'codex' || this.run.provider === 'antigravity') && /^\/compact(?:\s|$)/.test(prompt)) return { messageId: null, delivered: this.compact(prompt) }
    const review = directReviewRequest(prompt)
    if (review || parseReviewCommand(prompt)?.mode === 'pr') {
      return this.startReview(prompt, review, options)
    }
    const authCommand = parseAgentAuthCommand(prompt, this.run.provider)
    if (authCommand) return { messageId: null, delivered: this.auth.run(authCommand, this.run.workingDirectory) }
    for (const id of this.failedUploads.keys()) void this.retryAttachment(id)
    const waiting = this.uploads
    const attachments = this.attachments
    const orderRank = new Map(this.attachmentOrder.map((id, index) => [id, index]))
    if (!prompt && attachments.length === 0 && waiting.length === 0) return { messageId: null, delivered: Promise.resolve() }
    const clientPromptId = options.clientPromptId ?? this.deps.uuid()
    const submittedAt = Date.now()
    const busy = isSessionBusyStatus(this.model.status)
    const statusBefore = this.model.status
    if (options.permissionMode) this.run.permissionMode = options.permissionMode
    this.attachments = []
    this.uploads = []
    this.attachmentOrder = []
    this.presentPendingText()
    const waitsForTurn = busy || this.queue.entries.length > 0 || this.queue.held
    const connected = this.deps.connection.state.readiness === 'ready'
    if (options.showsPendingText && !connected && !waitsForTurn && !attachments.length && !waiting.length) {
      this.pendingText = { messageId: clientPromptId, createdAt: new Date(submittedAt).toISOString(), text: prompt }
    } else {
      const createdAtMs = options.showsPendingText ? submittedAt : undefined
      const initialAttachments = [
        ...uploadedMessageAttachments(attachments),
        ...waiting.flatMap(({ video, preview, file }): MessageAttachment[] => {
          if (video) return [{ kind: 'local-video', key: video.id, name: video.name, uri: video.fileUri, mimeType: video.mimeType }]
          return preview ? [{ kind: 'local-image', key: preview.id, name: preview.name, uri: preview.previewUri, mimeType: preview.mimeType, ...(file?.width !== undefined && file?.height !== undefined && { width: file.width, height: file.height }) }] : []
        }),
      ].sort((a, b) => (orderRank.get(a.key) ?? Number.MAX_SAFE_INTEGER) - (orderRank.get(b.key) ?? Number.MAX_SAFE_INTEGER))
      this.model.addOptimisticUser(clientPromptId, prompt, 'sending', initialAttachments, waitsForTurn, Number.isFinite(createdAtMs) ? createdAtMs : undefined)
    }
    if (!waitsForTurn) {
      this.model.setStatus('connecting')
      this.model.setProviderStartup({ provider: this.run.provider, phase: 'starting' })
    }
    this.lastLoadedPage = null
    this.flush(true)
    options.onSubmitted?.(clientPromptId)
    const before = this.heldSend
    let release = () => {}
    if (waiting.length > 0 || before) {
      const held = new Promise<void>((resolve) => { release = resolve })
      this.heldSend = held
      void held.then(() => {
        if (this.heldSend === held) this.heldSend = null
        this.pauseUnusedWatch()
      })
    }
    const save = async () => {
      try {
        await before
        let ready = await this.landedAttachments(clientPromptId, prompt, attachments, waiting, statusBefore)
        if (!ready) {
          options.onUploadFailed?.()
          return false
        }
        try {
          const kept = [...ready]
          ready = kept
          let attachmentChanged = false
          const keepTasks = kept.map(async (file, index) => {
            if (!file.pending) return
            const result = await file.pending.keep()
            if (result.hostPath !== file.hostPath || result.localUri !== file.localUri || result.dataUrl !== file.dataUrl) {
              attachmentChanged = true
            }
            kept[index] = result
          })
          const settled = await Promise.allSettled(keepTasks)
          let firstError: unknown = null
          const failedIds = new Set<string>()
          for (let index = 0; index < settled.length; index += 1) {
            const outcome = settled[index]!
            if (outcome.status === 'fulfilled') continue
            if (firstError === null) firstError = outcome.reason
            const file = kept[index]
            if (file && file.localUri && !this.closed) {
              const reason = outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason)
              this.failedUploads.set(file.id, {
                file: { uri: file.localUri, name: file.name, mimeType: file.mimeType, size: file.size, width: file.width, height: file.height },
                reason,
              })
              failedIds.add(file.id)
              void file.pending?.discard().catch(() => {})
            }
          }
          if (firstError !== null) {
            ready = kept.filter((attachment) => !failedIds.has(attachment.id))
            throw firstError
          }
          if (attachmentChanged) {
            this.model.setOptimisticAttachments(clientPromptId, uploadedMessageAttachments(kept))
          }
          if (!waitsForTurn && connected && options.onAccepted) this.pendingAdvance = { messageId: clientPromptId, open: options.onAccepted }
          await this.enqueuePrompt(clientPromptId, prompt, ready, busy, options.delivery, options.queueComposer)
        } catch (error) {
          if (this.pendingAdvance?.messageId === clientPromptId) this.pendingAdvance = null
          if (this.pendingText?.messageId === clientPromptId) this.pendingText = null
          this.model.dropOptimisticUser(clientPromptId)
          this.attachments = [...ready, ...this.attachments]
          this.attachmentOrder = [...ready.map((file) => file.id), ...this.attachmentOrder]
          if (this.model.status === 'connecting') this.model.setStatus(statusBefore)
          this.flush(true)
          throw error
        }
        options.onQueued?.(clientPromptId)
        return true
      } finally {
        release()
      }
    }
    const saved = save()
    return {
      messageId: clientPromptId,
      saved,
      delivered: saved.then(async (queued) => { if (queued) await this.drainOutbox(true) }),
    }
  }

  private async landedAttachments(
    clientPromptId: string,
    prompt: string,
    attachments: readonly UploadedAttachment[],
    waiting: readonly InFlightUpload[],
    statusBefore: SessionStatus,
  ): Promise<readonly UploadedAttachment[] | null> {
    if (waiting.length === 0) return attachments
    const landed = await Promise.all(waiting.map((upload) => upload.landed))
    const uploaded = landed.filter((attachment): attachment is UploadedAttachment => attachment !== null)
    const all = [...attachments, ...uploaded]
    if (this.closed) return null
    if (uploaded.length < landed.length) {
      this.model.dropOptimisticUser(clientPromptId)
      if (this.model.status === 'connecting') this.model.setStatus(statusBefore)
      this.attachments = [...all, ...this.attachments]
      this.attachmentOrder = [...all.map((file) => file.id), ...this.attachmentOrder]
      this.model.addNotice('The message was not sent because an attachment did not upload.', 'error')
      this.flush(true)
      return null
    }
    this.model.setOptimisticAttachments(clientPromptId, uploadedMessageAttachments(all))
    this.flush(true)
    return all
  }

  private async enqueuePrompt(
    clientPromptId: string,
    prompt: string,
    attachments: readonly UploadedAttachment[],
    busy: boolean,
    delivery: 'queue' | 'steer' | undefined,
    queueComposer: SendPromptOptions['queueComposer'],
  ): Promise<void> {
    const hostReadsImageRefs = attachments.some((attachment) => attachment.kind === 'image')
      && hasHostCapability(await this.deps.connection.facts.when('capabilities'), 'attachUpload')
    const composed = composePrompt(prompt, attachments, hostReadsImageRefs)
    const saved = this.deps.outbox.enqueue(this.outboxKey, {
      clientPromptId,
      sessionId: this.run.sessionId,
      text: prompt,
      enqueuedAt: Date.now(),
      accountScope: this.deps.accountScope,
      payload: { ...composed, issueId: this.taskBinding?.taskId, taskHostId: this.taskBinding?.hostId, displayPrompt: prompt, delivery: this.queue.entries.length ? 'queue' : busy ? delivery ?? 'steer' : undefined,
        queueAttachments: attachments.map((attachment) => ({ id: attachment.id, type: attachment.kind, name: attachment.name,
          hostPath: attachment.hostPath, mimeType: attachment.mimeType, size: attachment.size })),
        queueComposer,
        queueAttachmentContext: attachments.filter((attachment) => attachment.kind === 'file').map((attachment) => `[Attached file: ${attachment.hostPath}]`).join('\n'),
      },
    })
    if (!saved) throw new Error('Could not save the prompt to the local outbox.')
  }

  private startReview(prompt: string, request: DirectReviewRequest | null, options: SendPromptOptions): PromptSubmission {
    const model = this.model
    const blocked = !request ? 'Use /review:pr with a GitHub pull request URL.'
      : !this.mayDrive || this.closed ? 'You cannot start a review in this session.'
      : this.review || isSessionBusyStatus(model.status) || this.queue.held || this.queue.entries.length || this.hasUnsentPrompts
        ? 'Wait for the current turn to finish before starting a review.'
      : this.attachments.length || this.uploads.length ? 'Send the attachments separately before starting a review.'
      : this.deps.connection.state.readiness !== 'ready' ? 'Connect to the host to start a review.' : null
    if (blocked || !request) {
      model.addNotice(blocked || 'Invalid review request.', 'info')
      this.flush()
      return { messageId: null, delivered: Promise.resolve() }
    }
    const messageId = options.clientPromptId ?? this.deps.uuid()
    const timestamp = Date.now()
    const card = { kind: 'review' as const, id: `review:${messageId}`, target: request.target, timestamp: timestamp + 1 }
    const review = new DirectReview(this.deps.connection, this.context(), request, state => {
      if (this.closed || this.review !== review) return
      const settled = state.status !== 'queued' && state.status !== 'generating'
      if (settled) {
        this.review = null
        this.pauseUnusedWatch()
      }
      if (model !== this.model) return
      model.setReview({ ...card, state })
      if (settled && model.latestPromptId === messageId) model.setStatus('completed')
      this.flush(true)
    })
    this.review = review
    model.addOptimisticUser(messageId, prompt, 'sent', [], false, timestamp)
    model.setReview({ ...card, state: { status: 'queued' } })
    model.setStatus('running')
    this.flush(true)
    options.onSubmitted?.(messageId)
    const delivered = review.start(this.deps.reviewSettings())
    return { messageId, saved: Promise.resolve(true), delivered }
  }

  private async compact(prompt: string): Promise<void> {
    try {
      if (prompt !== '/compact') this.model.addNotice('Use /compact without arguments.', 'info')
      else if (!this.run.agentSessionId) this.model.addNotice('Send a first message before you compact this session.', 'info')
      else await this.deps.connection.api.compactSession(this.context())
    } catch (error) {
      this.model.addNotice(`Could not compact this session: ${error instanceof Error ? error.message : String(error)}`, 'error')
    }
    this.flush()
  }

  get mediaOrder(): readonly string[] {
    return this.attachmentOrder
  }

  get uploading(): number {
    return this.uploads.length
  }

  get pendingVideos() {
    return this.uploads.flatMap(upload => upload.video ? [upload.video] : [])
  }

  get pendingImages() {
    return this.uploads.flatMap(upload => upload.preview ? [upload.preview] : [])
  }

  filesForDraftCheckout(hostId: string): { uploaded: readonly UploadedAttachment[]; picked: PickedFile[] } {
    const picked = this.uploads.map(upload => {
      if (!upload.file) throw new Error('Wait for the host resource to finish attaching before changing the checkout.')
      return upload.file
    })
    picked.push(...this.failedAttachments.map(({ file }) => file))
    const uploaded = hostId === this.hostId ? this.attachments.filter(file => !file.pending) : []
    const landed = this.attachments.filter(file => !uploaded.includes(file)).map(file => {
      if (!file.localUri) throw new Error(`Remove ${file.name} before switching hosts. Its only copy is on this host.`)
      return { name: file.name, uri: file.localUri, size: file.size, mimeType: file.mimeType }
    })
    return { uploaded, picked: [...landed, ...picked] }
  }

  async attach(files: readonly PickedFile[]): Promise<void> {
    await this.attachFiles(files.filter(({ draftAttachmentId: id }) =>
      !id || (!this.attachments.some((file) => file.id === id) &&
        !this.uploads.some((upload) => upload.id === id) && !this.failedUploads.has(id))))
  }

  async replaceDraftImage(id: string, file: PickedFile, isCurrent: () => boolean): Promise<void> {
    const io = this.deps.attachmentIo
    const original = this.attachments.find((attachment) => attachment.id === id && attachment.kind === 'image')
    const checkAccess = this.attachmentAccessCheck()
    const checkCurrent = () => {
      checkAccess()
      if (!isCurrent() || !original || !this.attachments.includes(original)) {
        throw new Error('The draft changed. Open the image again to edit it.')
      }
    }
    checkCurrent()
    if (!io) throw new Error('File uploads are unavailable.')
    const problem = attachmentSizeProblem([file])
    if (problem) throw new Error(problem)
    const capabilities = this.deps.connection.facts.value('capabilities')
    const uploaded = await uploadAttachment(file, {
      api: this.deps.connection.api, ctx: this.uploadContext(),
      serverUrl: this.deps.connection.transport.serverUrl, hostId: this.hostId, io,
      checkAccess: checkCurrent, stage: true, uuid: this.deps.uuid,
      streamImages: hasHostCapability(capabilities, 'attachStreamUpload') && hasHostCapability(capabilities, 'attachUpload'),
    })
    try {
      checkCurrent()
    } catch (error) {
      void uploaded.pending?.discard().catch(() => {})
      throw error
    }
    this.attachments = this.attachments.map((attachment) => attachment === original ? { ...uploaded, id } : attachment)
    void original?.pending?.discard().catch(() => {})
    this.flush(true)
  }

  async retryAttachment(id: string): Promise<void> {
    const failed = this.failedUploads.get(id)
    if (!failed || !this.mayDrive || this.closed) return
    this.failedUploads.delete(id)
    await this.attachFiles([failed.file], id)
  }

  private async attachFiles(files: readonly PickedFile[], retryId?: string): Promise<void> {
    const io = this.deps.attachmentIo
    if (!io || files.length === 0) return
    const problem = attachmentSizeProblem(files)
    if (problem) {
      this.model.addNotice(problem, 'error')
      this.flush()
      return
    }
    const uploads = files.map((file) => {
      const media = attachmentKind(file)
      const id = retryId ?? file.draftAttachmentId ?? this.deps.uuid()
      const landed = Promise.resolve().then(() => this.uploadOne(file, io, upload))
      const upload: InFlightUpload = { id, file, landed, abort: new AbortController(), ...(media.type === 'image' && {
        preview: { type: 'image', id, name: file.name, mimeType: media.mimeType, sizeBytes: file.size ?? 0, previewUri: file.uri },
      }), ...(media.isVideo && {
        video: { type: 'file', id, name: file.name, mimeType: media.mimeType, sizeBytes: file.size ?? 0, fileUri: file.uri },
      }) }
      if (!this.attachmentOrder.includes(id)) this.attachmentOrder = [...this.attachmentOrder, id]
      return upload
    })
    this.uploads = [...this.uploads, ...uploads]
    this.flush(true)
    await Promise.all(uploads.map((upload) => upload.landed))
  }

  private async uploadOne(file: PickedFile, io: AttachmentIo, upload: InFlightUpload): Promise<UploadedAttachment | null> {
    let uploaded: UploadedAttachment | undefined
    try {
      if (upload.cancelled) return null
      const fact = this.deps.connection.facts.get('capabilities')
      const capabilities = fact.state === 'ready' ? fact.value : undefined
      const checkAccess = this.attachmentAccessCheck()
      uploaded = await uploadAttachment(file, {
        api: this.deps.connection.api,
        ctx: this.uploadContext(),
        serverUrl: this.deps.connection.transport.serverUrl,
        io,
        hostId: this.hostId,
        signal: upload.abort?.signal,
        checkAccess,
        stage: true,
        streamImages: hasHostCapability(capabilities, 'attachStreamUpload') && hasHostCapability(capabilities, 'attachUpload'),
        uuid: () => upload.id!,
      })
      if (upload.cancelled) {
        void uploaded.pending?.discard().catch(() => {})
        return null
      }
      checkAccess()
      if (this.uploads.includes(upload)) {
        const orderRank = new Map(this.attachmentOrder.map((id, index) => [id, index]))
        this.attachments = [...this.attachments, uploaded].sort(
          (a, b) => (orderRank.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (orderRank.get(b.id) ?? Number.MAX_SAFE_INTEGER),
        )
      }
      return uploaded
    } catch (error) {
      void uploaded?.pending?.discard().catch(() => {})
      if (!upload.cancelled && !this.closed && upload.id) {
        const reason = error instanceof Error ? error.message : String(error)
        this.failedUploads.set(upload.id, { file, reason })
        this.model.addNotice(`${file.name} was not attached: ${reason}`, 'error')
      }
      return null
    } finally {
      this.uploads = this.uploads.filter((each) => each !== upload)
      this.flush(true)
    }
  }

  async attachHostFiles(refs: readonly ClipboardAttachmentRef[]): Promise<boolean> {
    if (!refsOnHost(refs, this.hostId)) return false
    if (refs.some((ref) => ref.type === 'image')
      && !hasHostCapability(await this.deps.connection.facts.when('capabilities'), 'attachUpload')) return false
    if (this.closed) return false
    const added = referencedAttachments(refs, this.deps.uuid)
    this.attachments = [...this.attachments, ...added]
    this.attachmentOrder = [...this.attachmentOrder, ...added.map((file) => file.id)]
    this.flush(true)
    return true
  }

  async securePastedKey(value: string): Promise<string> {
    if (!hasHostCapability(await this.deps.connection.facts.when('capabilities'), 'pastedSecretFiles')) {
      throw new Error('This host cannot secure pasted keys. Update the host, or paste the keys as text.')
    }
    return (await this.deps.connection.api.secretStorePasted(this.uploadContext(), value)).file
  }

  askToConnect(request: IntegrationConnectNeeded): void {
    const asked = this.connectNeeded.some((open) => open.integrationId === request.integrationId)
    this.connectNeeded = asked
      ? this.connectNeeded.map((open) => (open.integrationId === request.integrationId ? request : open))
      : [...this.connectNeeded, request]
    this.connectNeededChanges.notify()
  }

  attachResource(resource: AttachedIntegrationResource): void {
    const name = resource.title ?? resource.name
    const landed: Promise<UploadedAttachment | null> = Promise.resolve().then(async () => {
      try {
        const read = resourceAttachments(await this.deps.connection.api.integrationResourceAttach(this.uploadContext(), resourceAttachRequest(resource)))
        if (!this.closed && this.uploads.includes(upload)) this.attachments = [...this.attachments, ...read]
        return read[0] ?? null
      } catch (error) {
        this.model.addNotice(`Could not read ${name}: ${error instanceof Error ? error.message : String(error)}`, 'error')
        return null
      } finally {
        this.uploads = this.uploads.filter((each) => each !== upload)
        this.flush(true)
      }
    })
    const upload: InFlightUpload = { landed }
    this.uploads = [...this.uploads, upload]
    this.flush(true)
  }

  removeAttachment(id: string): void {
    this.failedUploads.delete(id)
    this.attachmentOrder = this.attachmentOrder.filter((each) => each !== id)
    const pending = this.uploads.find(upload => upload.id === id)
    if (pending) {
      pending.cancelled = true
      pending.abort?.abort()
      this.uploads = this.uploads.filter(upload => upload !== pending)
    }
    void this.attachments.find(file => file.id === id)?.pending?.discard().catch(() => {})
    this.attachments = this.attachments.filter((attachment) => attachment.id !== id)
    this.flush(true)
  }

  async retryTurn(promptId: string): Promise<void> {
    const prompt = this.model.items.get(promptId)
    if (!this.mayDrive || this.closed || !this.showsHostConversation || isSessionBusyStatus(this.model.status)
      || prompt?.kind !== 'user' || promptId !== this.model.latestPromptId) return
    await this.callWithContext(ctx => this.deps.connection.api.retry(ctx, { prompt: prompt.text }))
  }

  async retry(clientPromptId: string): Promise<void> {
    this.deps.outbox.retry(this.outboxKey, clientPromptId)
    this.model.markDelivery(clientPromptId, 'sending')
    this.flush()
    await this.drainOutbox(true)
  }

  async recoverWorktreeSetup(id: string, workLocally: boolean): Promise<void> {
    const item = this.model.items.get(id)
    if (!this.mayDrive || item?.kind !== 'setup') return
    if (workLocally && mayWorkLocallyDuringSetup(item.card)) {
      try {
        await this.deps.connection.api.continueSetupLocally(this.run.sessionId)
      } catch (error) {
        this.model.addNotice(`Could not work locally: ${(error instanceof Error ? error.message : String(error))}`, 'error')
        this.flush()
      }
      return
    }
    if (item.card.status !== 'error' || item.card.recovery !== 'worktree') return
    await this.callWithContext((ctx) => {
      ctx.session.worktreeBaseBranch = workLocally ? null : item.card.worktreeBaseBranch ?? null
      return this.deps.connection.api.retry(ctx, { prompt: '' })
    })
  }

  async retrySessionSync(id: string): Promise<void> {
    const item = this.model.items.get(id)
    if (!this.mayDrive || item?.kind !== 'setup' || item.card.status !== 'error' || item.card.recovery !== 'sync') return
    await this.callWithContext((ctx) => this.deps.connection.api.retry(ctx, { prompt: '' }))
  }

  async continuationTargets(): Promise<SessionContinuationTarget[]> {
    const { targets } = await this.deps.connection.api.sessionContinuationTargets({ sessionId: this.run.sessionId })
    return targets
  }

  async continueOnHost(targetHostId: string): Promise<void> {
    this.continuation = await this.deps.connection.api.sessionContinue({ sessionId: this.run.sessionId, targetHostId })
    this.flush(true)
  }

  async keepHere(): Promise<void> {
    await this.deps.connection.api.sessionContinueCancel({ sessionId: this.run.sessionId })
    if (this.continuation?.state === 'pending') this.continuation = null
    this.flush(true)
  }

  async dismissContinuation(): Promise<void> {
    await this.deps.connection.api.sessionContinuationDismiss({ sessionId: this.run.sessionId })
    if (this.continuation?.state === 'failed' || this.continuation?.state === 'continued') this.continuation = null
    this.flush(true)
  }

  discard(clientPromptId: string): void {
    this.policyRefusals.delete(clientPromptId)
    this.deps.outbox.remove(this.outboxKey, clientPromptId)
    this.model.markDelivery(clientPromptId, 'failed', 'Not sent.')
    this.flush()
  }

  updateRun(change: { model?: string; reasoningEffort?: ReasoningEffort; permissionMode?: PermissionMode; fastMode?: boolean }): boolean {
    if (change.permissionMode !== undefined && isPermissionModeAbove(change.permissionMode, this.policy.ceiling()?.value)) return false
    if (change.model !== undefined && this.policy.modelDenial(this.run.provider, change.model)) return false
    if (change.model !== undefined || change.reasoningEffort !== undefined || change.fastMode !== undefined) this.modelPicked = true
    if (change.model !== undefined) Object.assign(this.run, selectModel(this.run.provider, change.model, this.settings, this.agents?.find((agent) => agent.id === this.run.provider)))
    if (change.reasoningEffort !== undefined) this.run.reasoningEffort = change.reasoningEffort
    if (change.permissionMode !== undefined) this.run.permissionMode = change.permissionMode
    if (change.fastMode !== undefined) this.run.fastMode = change.fastMode
    this.settleRun()
    this.flush(true)
    return true
  }

  async changeQueue(mutation: SessionQueueMutation): Promise<void> {
    const previous = this.queue
    const snapshot = await this.deps.connection.api.sessionQueueChange(this.context(), mutation)
    if (this.closed || this.queue !== previous) return
    this.queue = snapshot
    this.model.setQueued(snapshot.entries)
    this.flush(true)
  }

  async refreshQueue(): Promise<void> {
    const queue = this.queue
    const snapshot = await this.deps.connection.api.sessionQueue(this.context())
    if (this.queue !== queue || this.closed) return
    this.queue = snapshot
    this.flush(true)
  }

  pickProvider(provider: Exclude<AgentId, 'opencode'>): void {
    if (provider === this.run.provider || this.policy.providerDenial(provider)) return
    this.modelPicked = true
    this.run.provider = provider
    Object.assign(this.run, newSessionModel(provider, this.settings, this.agents?.find((agent) => agent.id === provider)))
    this.settleRun()
    this.flush(true)
  }

  private followThread(provider: AgentId, model?: string): void {
    const follows = this.threadProvider === null || this.run.provider === this.threadProvider
    this.threadProvider = provider
    if (!follows || this.run.provider === provider) return
    this.run.provider = provider
    Object.assign(this.run, model ? selectModel(provider, model, this.settings, this.agents?.find((agent) => agent.id === provider)) : newSessionModel(provider, this.settings, this.agents?.find((agent) => agent.id === provider)))
    this.settleRun()
  }

  async uploadPickedFiles(files: readonly PickedFile[]): Promise<(QueueAttachment & { hostPath: string })[]> {
    const io = this.deps.attachmentIo
    if (!io) throw new Error('File uploads are unavailable.')
    const problem = attachmentSizeProblem(files)
    if (problem) throw new Error(problem)
    const checkAccess = this.attachmentAccessCheck()
    const capabilities = this.deps.connection.facts.value('capabilities')
    const streamImages = hasHostCapability(capabilities, 'attachStreamUpload') && hasHostCapability(capabilities, 'attachUpload')
    const result: (QueueAttachment & { hostPath: string })[] = []
    for (const file of files) {
      const attachment = await uploadAttachment(file, { api: this.deps.connection.api, ctx: this.uploadContext(),
        serverUrl: this.deps.connection.transport.serverUrl, hostId: this.hostId, io, checkAccess, streamImages, uuid: this.deps.uuid })
      result.push({ id: attachment.id, type: attachment.kind, name: attachment.name, hostPath: attachment.hostPath,
        mimeType: attachment.mimeType, size: attachment.size })
    }
    return result
  }

  stopTarget(): Promise<string | null> {
    return this.deps.connection.api.stopSessionTurn(this.run.sessionId)
  }

  async stop(expectedTurnId?: string): Promise<void> {
    if (this.review && expectedTurnId === undefined) {
      try { await this.review.cancel() }
      catch {
        this.model.addNotice('Could not cancel the review.', 'error')
        this.flush()
      }
      return
    }
    if (expectedTurnId === undefined) {
      this.model.setStatus('interrupted')
      this.flush()
    }
    try {
      if (expectedTurnId !== undefined) {
        await this.deps.connection.api.stopSessionTurn(this.run.sessionId, expectedTurnId)
      } else {
        await this.deps.connection.api.stopSession(this.run.sessionId)
      }
    } catch (error) {
      this.model.addNotice(`Could not stop: ${(error instanceof Error ? error.message : String(error))}`, 'error')
      this.flush()
    }
  }

  async stopBackgroundWork(): Promise<void> {
    try {
      if (await this.deps.connection.api.stopBackgroundTasks(this.run.sessionId)) return
      this.model.addNotice('The background task could not be stopped', 'error')
    } catch (error) {
      this.model.addNotice(`Could not stop: ${(error instanceof Error ? error.message : String(error))}`, 'error')
    }
    this.flush()
  }

  respondToPermission(questionId: string, optionId: string, feedback?: string): Promise<boolean> {
    const permission = this.model.permissions.find((request) => request.questionId === questionId)
    if (!this.mayApprove || !permission || permission.expired || this.requestWaitsOn(permission) ||
      !permission.options.some((option) => option.id === optionId)) return Promise.resolve(false)
    return this.requestAnswers.run(questionId, () => this.answerPermission(questionId, optionId, feedback),
      () => this.model.permissions.some((request) => request.questionId === questionId && !request.expired))
  }

  respondToQuestion(questionId: string, answers: () => Promise<Record<string, string>>): Promise<boolean> {
    const question = this.model.questions.find((request) => request.questionId === questionId)
    if (!this.mayApprove || !question || question.expired || this.requestWaitsOn(question)) return Promise.resolve(false)
    const isOpen = () => this.model.questions.some((request) => request.questionId === questionId && !request.expired)
    return this.requestAnswers.run(questionId, async () => {
      this.flush(true)
      const answered = await answers()
      return isOpen() && this.answerQuestion(questionId, answered)
    }, isOpen).then((sent) => {
      if (isOpen()) {
        if (sent) this.model.removeQuestion(questionId)
        this.flush(true)
      }
      return sent
    })
  }

  async answerPermission(questionId: string, optionId: string, feedback?: string): Promise<boolean> {
    const accepted = await this.callWithContext((ctx) =>
      this.answerOrExpire(questionId, this.deps.connection.api.respondPermission(ctx, this.run.sessionId, questionId, optionId, undefined, feedback)))
    return this.afterAnswer(accepted)
  }

  async answerQuestion(questionId: string, answers: Record<string, string>): Promise<boolean> {
    const accepted = await this.callWithContext((ctx) =>
      this.answerOrExpire(questionId, this.deps.connection.api.respondQuestion(ctx, this.run.sessionId, questionId, answers)))
    return this.afterAnswer(accepted)
  }

  async answerSecretRequest(questionId: string, values: (SecretAnswerValue | null)[]): Promise<boolean> {
    const accepted = await this.callWithContext(() =>
      this.answerOrExpire(questionId, this.deps.connection.api.secretRequestAnswer(this.run.sessionId, questionId, values)))
    return this.afterAnswer(accepted)
  }

  private async answerOrExpire(questionId: string, answer: Promise<boolean>): Promise<boolean | null> {
    try {
      return await answer
    } catch (error) {
      if (!(error instanceof Error) || rpcErrorCode(error) !== REQUEST_NOT_ANSWERABLE_CODE) throw error
      this.model.expireRequest(questionId, 'closed')
      this.model.addNotice(requestExpiryText('closed'), 'info')
      this.flush()
      return null
    }
  }

  async approvePlan(plan: Extract<TranscriptItem, { kind: 'plan' }>, note = ''): Promise<boolean> {
    const settings = this.settings ?? await this.deps.runSettings()
    const sessionId = this.run.sessionId
    try {
      await this.deps.connection.api.acceptPlan(this.context(), { planId: plan.planId, startNewSession: true })
    } catch (error) {
      this.model.addNotice(`The plan was not approved: ${(error instanceof Error ? error.message : String(error))}`, 'error')
      this.flush()
      return false
    }
    this.model.setPlanDecision(plan.planId, 'accepted')
    this.model.setStatus('idle')
    this.run.agentSessionId = null
    this.flush()
    const mode = this.policy.clampMode(implementationMode(this.policy.defaultMode(settings.defaultPermissionMode)))
    await this.send(implementPlanPrompt({ ...plan, sessionId }, note), { permissionMode: mode })
    return true
  }

  async requestPlanChanges(plan: Extract<TranscriptItem, { kind: 'plan' }>, comment: string): Promise<boolean> {
    const status = this.model.status
    const live = !!plan.questionId && plan.options.length > 0
      && (status === 'running' || status === 'awaiting_plan' || status === 'awaiting_input')
    try {
      if (live && plan.questionId) {
        const deny = plan.options.find((option) => option.kind === 'deny') ?? plan.options[plan.options.length - 1]
        if (deny) await this.deps.connection.api.respondPermission(this.context(), this.run.sessionId, plan.questionId, deny.id).catch((error) => {
          if (!(error instanceof Error) || rpcErrorCode(error) !== REQUEST_NOT_ANSWERABLE_CODE) throw error
        })
      } else {
        await this.deps.connection.api.stopSession(this.run.sessionId)
      }
    } catch (error) {
      this.model.addNotice(`The plan decision was not sent: ${(error instanceof Error ? error.message : String(error))}`, 'error')
      this.flush()
      return false
    }
    this.model.setPlanDecision(plan.planId, 'rejected')
    this.flush()
    if (comment.trim()) await this.send(revisePlanPrompt(comment), { permissionMode: 'plan' })
    return true
  }

  async decideAgentPlan(plan: AgentPlanAwaiting, decision: 'approve' | 'request_changes', comment = ''): Promise<boolean> {
    const accepted = await this.callWithContext((ctx) => this.deps.connection.api.decideSessionPlan(
      ctx, plan.targetSessionId, decision, decision === 'request_changes' ? comment.trim() : undefined))
    if (accepted) this.model.agentPlans.markDecided(plan.targetSessionId, plan.messageId)
    else if (accepted === false) this.model.addNotice('This plan is no longer waiting on a decision.', 'info')
    this.flush(true)
    return accepted === true
  }

  async decideWorktreeOffer(offerId: string, decision: 'switch' | 'keep'): Promise<void> {
    const resolution = await this.callWithContext((ctx) => this.deps.connection.api.decideWorktreeOffer(ctx, offerId, decision))
    if (resolution) this.model.setWorktreeOfferResolution(offerId, resolution)
    this.flush()
  }

  async rateLimitDecision(action: 'send_now' | 'stop' | 'wait'): Promise<void> {
    await this.callWithContext((ctx) => this.deps.connection.api.rateLimitDecision(ctx, action))
  }

  retain(): void {
    this.retained = true
    // A reader can be replaced in the same React commit.
    queueMicrotask(() => this.pauseUnusedWatch())
  }

  private pauseUnusedWatch(): void {
    if (!this.retained || this.closed || !this.watching || this.review || this.heldSend || this.watchBesidePrompt || this.hasUnsentPrompts) return
    this.watching = false
    void this.deps.connection.api.unwatchSession(this.run.sessionId).catch(() => undefined)
  }

  resume(): void {
    if (!this.retained) return
    this.retained = false
    if (!this.watching) void this.load(true)
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.review?.close()
    this.review = null
    this.openingPage = null
    for (const upload of this.uploads) upload.abort?.abort()
    for (const file of this.attachments) void file.pending?.discard().catch(() => {})
    this.failedUploads.clear()
    this.loadGeneration += 1
    for (const cleanup of this.cleanups.splice(0)) cleanup()
    if (this.watching) void this.deps.connection.api.unwatchSession(this.run.sessionId).catch(() => undefined)
  }


  private receive(event: WireNormalizedEvent): void {
    this.liveEvents += 1
    if (this.held) {
      this.held.push(event)
      return
    }
    this.applyEvent(event, true)
  }

  private releaseEvents(afterEvent?: string): void {
    const held = this.held ?? []
    this.held = null
    this.appliedCursor = this.bufferedCursor ?? afterEvent
    this.bufferedCursor = undefined
    for (const event of held) this.applyEvent(event, false)
  }

  private applyEvent(event: WireNormalizedEvent, live: boolean): void {
    this.lastLoadedPage = null
    if (event.type === 'session_init') this.run.agentSessionId = event.sessionId
    if (event.type === 'error' && event.kind === 'auth') this.offerSignInAgain()
    const locationChanged = this.followLocation(event)
    if (event.type === 'session_continuation') this.continuation = event.continuation
    if (event.type === 'permission_mode_changed') this.run.permissionMode = event.permissionMode
    if (event.type === 'session_queue') {
      this.queue = { held: event.held, entries: event.entries }
      this.model.setQueued(event.entries)
    }
    if (event.type === 'activity' && event.activity.kind === 'agent_switched') this.followThread(event.activity.provider, event.activity.model)
    if (event.type === 'turn_settled' && !this.settledTurnIds.has(event.turnId)) {
      this.settledTurnIds.add(event.turnId)
      this.deps.runHosts?.noteTurnSettled(this.hostId, this.run.sessionId)
    }
    const changedLegacyStatus = event.type === 'status_change' && !this.executionRevision && event.status !== this.hostStatus
    if (changedLegacyStatus) this.hostStatus = event.status
    if (event.type !== 'status_change') this.presentPendingText()
    this.model.apply(event)
    this.run.status = this.model.status
    this.threadGoal.apply(event)
    if (live) this.flush(locationChanged || changedLegacyStatus || RUN_CHANGING_EVENTS.has(event.type))
    if (event.type === 'status_card') this.followStatusCard(event.card)
  }

  private followLocation(event: WireNormalizedEvent): boolean {
    if (event.type === 'session_workspace') {
      this.followWorkspaceMove(event)
      return true
    }
    if (event.type === 'session_project') {
      this.followSessionProject(event.projectId)
      return true
    }
    if (event.type !== 'git_context') return false
    const { cwd, gitContext } = event
    if (this.isDraftSession || sameHostPath(cwd, this.run.workingDirectory)) return false
    // Attached repositories publish their own Git updates on the same session.
    if (this.sessionFolders.some(folder => sameHostPath(folder.path, cwd))) return false
    const root = gitContext.repoRoot ?? cwd
    if (!sameHostPath(root, this.run.projectRoot ?? this.projectRoot)) return false
    this.setCheckout(cwd, root, gitContext.branch)
    return true
  }

  syncWorkspace(from: string, workspace: SessionWorkspaceState): void {
    if (this.closed || this.isDraftSession || this.run.workingDirectory !== from || workspace.cwd === from) return
    if (workspace.moved) this.followWorkspaceMove(workspace)
    else if (!workspace.missing && workspace.projectRoot && sameHostPath(workspace.projectRoot, this.run.projectRoot ?? this.projectRoot)) {
      this.setCheckout(workspace.cwd, workspace.projectRoot, null)
    } else return
    this.flush(true)
  }

  private setCheckout(cwd: string, root: string | null, branch: string | null): void {
    this.run.workingDirectory = cwd
    this.run.projectRoot = root
    this.checkoutBranch = branch
    this.projectPath = ''
  }

  private followWorkspaceMove(workspace: NonNullable<WatchSessionResult['workspace']>): void {
    if (this.run.workingDirectory === workspace.cwd) return
    this.setCheckout(workspace.cwd, workspace.projectRoot, null)
    this.run.worktreeBaseBranch = null
    this.run.worktreeRepositories = null
    this.run.projectId = null
    this.run.noProject = false
    this.isProjectPicked = false
    this.projectBranch = null
    this.model.apply({ type: 'session_folders', folders: [] })
  }

  private followSessionProject(projectId: string): void {
    this.run.projectId = projectId
    this.run.noProject = false
  }

  private followStatusCard(card: StatusCardState): void {
    if (sessionSyncEnd(card, this.run.sessionId) === 'done') this.adoptHostHistory()
    if (card.promptRefusalCode === SESSION_DIVERGED) this.noteSessionDiverged()
  }

  private noteSessionDiverged(): void {
    if (this.isSessionDiverged) return
    this.isSessionDiverged = true
    this.flush(true)
  }

  async takeNewerCopy(): Promise<void> {
    this.reloadsWhenCurrent = true
    const result = await this.deps.runHosts?.prepareNewerCopy(this.run.sessionId, this.hostId)
    if (result?.state === 'current') this.adoptHostHistory()
  }

  private acceptWatch(generation: number, connectionGeneration: number): void {
    const { connection } = this.deps
    if (connectionGeneration !== connection.state.sessionGeneration) return
    if (this.closed) {
      if (!this.deps.hasReplacement?.()) void connection.api.unwatchSession(this.run.sessionId).catch(() => undefined)
    } else if (generation === this.loadGeneration) {
      this.watching = true
    }
  }

  private async watch(afterEvent?: string): Promise<WatchSessionResult> {
    const generation = this.loadGeneration
    const connectionGeneration = this.deps.connection.state.sessionGeneration
    const watched = await this.deps.connection.api.watchSession({
      sessionId: this.run.sessionId,
      attachRuntime: true,
      afterEvent,
    })
    if (!afterEvent || watched.resumed) this.acceptWatch(generation, connectionGeneration)
    return watched
  }

  private watchBeside(): void {
    if (this.watchBesidePrompt) return
    const generation = this.loadGeneration
    const eventsAtSend = this.liveEvents
    this.watchBesidePrompt = this.watch().then((watched) => {
      if (generation !== this.loadGeneration || this.closed || this.liveEvents !== eventsAtSend) return
      this.applyWatch(watched)
      this.flush(true)
    }, () => undefined).finally(() => {
      this.watchBesidePrompt = null
      this.pauseUnusedWatch()
    })
  }

  private executionRevision = 0

  private applyExecution(execution: SessionExecution): boolean {
    if (execution.revision <= this.executionRevision) return false
    this.executionRevision = execution.revision
    this.hostStatus = sessionExecutionStatus(execution)
    this.model.setStatus(this.hostStatus)
    return true
  }

  private loadThreadGoal(): void {
    const provider = this.run.provider
    const threadId = this.run.agentSessionId
    if (!threadId || !readsThreadGoal(provider)) return
    const generation = this.loadGeneration
    void this.threadGoal.load(() => this.deps.connection.api.getThreadGoal(threadId, this.context(), provider))
      .then((changed) => {
        if (changed && !this.closed && generation === this.loadGeneration) this.flush(true)
      }, () => undefined)
  }

  private applyWatch(watched: WatchSessionResult): void {
    this.loadThreadGoal()
    if (watched.view) this.deps.onSessionView?.(this.run.sessionId, watched.view)
    if (watched.execution) this.applyExecution(watched.execution)
    if (watched.workspace) this.followWorkspaceMove(watched.workspace)
    if (watched.sessionFolders) this.model.apply({ type: 'session_folders', folders: watched.sessionFolders })
    if (watched.project) this.followSessionProject(watched.project.projectId)
    this.continuation = watched.continuation ?? null
    for (const question of watched.pendingQuestions ?? []) {
      this.model.apply({ type: 'question_request', questionId: question.questionId, questions: question.questions, responseMode: question.responseMode, kind: question.kind, ...(question.hostLink && { hostLink: question.hostLink }), ...(question.hostProviders && { hostProviders: question.hostProviders }), ...(question.cloudMachine && { cloudMachine: question.cloudMachine }), ...(question.continueHost && { continueHost: question.continueHost }) })
    }
    const runtime = watched.runtime
    if (runtime) {
      if (!this.executionRevision) {
        this.hostStatus = runtime.status
        this.model.setStatus(this.hostStatus)
      }
      this.model.setRateLimit(runtime.rateLimitInfo)
      this.model.setBackgroundWorkRunning(!!runtime.backgroundWorkRunning, runtime.backgroundTaskIds, runtime.backgroundTasks)
      this.queue = { held: runtime.queuedPrompts.some((entry) => entry.held), entries: runtime.queuedPrompts }
      this.model.setQueued(runtime.queuedPrompts.map((queued) => ({ queueId: queued.queueId, text: queued.text, clientPromptId: queued.clientPromptId })))
      if (runtime.modelConfig && !isHandoffPending(this.threadProvider, this.run.provider)) {
        this.run.preferredModel = runtime.modelConfig.modelId
        this.run.reasoningEffort = runtime.modelConfig.reasoningEffort
        this.run.contextWindow = runtime.modelConfig.contextWindow ?? this.run.contextWindow
        this.run.fastMode = runtime.modelConfig.fastMode
      }
      if (runtime.permissionMode) this.run.permissionMode = runtime.permissionMode
    } else if (this.run.agentSessionId && !this.executionRevision) {
      this.hostStatus = 'idle'
      this.model.setStatus('idle')
      this.model.setRateLimit(null)
      this.model.setBackgroundWorkRunning(false)
    }
    this.run.status = this.model.status
  }

  private get outboxKey(): string {
    return conversationOutboxKey(this.hostId, this.target.record?.sessionId ?? this.target.newSession?.sessionId ?? this.model.sessionId)
  }

  private async drainOutbox(force = false): Promise<void> {
    if (this.phase.kind !== 'ready' && !force) return
    if (this.closed) return
    let rounds = 0
    do {
      rounds += 1
      await this.deps.outbox.drain(this.outboxKey, async (record) => {
        const advance = this.pendingAdvance?.messageId === record.clientPromptId ? this.pendingAdvance.open : undefined
        if (advance) this.pendingAdvance = null
        this.model.markDelivery(record.clientPromptId, 'sending')
        this.flush()
        if (!this.watching) this.watchBeside()
        const ctx = this.context()
        this.policyRefusals.delete(record.clientPromptId)
        const taskId = record.payload?.issueId
        const taskHostId = record.payload?.taskHostId
        const isRemoteTask = !!taskHostId && taskHostId !== this.target.hostId
        const taskApi = taskId && taskHostId ? isRemoteTask ? this.deps.taskApi?.(taskHostId) : this.deps.connection.api : null
        if (taskId && !taskApi) throw new Error('The task host is unavailable.')
        let taskSnapshot: IssueSnapshot | undefined
        if (taskId && taskApi && !this.started) {
          const prepared = await taskApi.issuesPrepareForSession({ issueId: taskId, includeSnapshot: isRemoteTask })
          if (!prepared.task) throw new Error('The task is unavailable. Open it again before starting this session.')
          taskSnapshot = prepared.snapshot ?? undefined
        } else if (taskId && taskApi && isRemoteTask) taskSnapshot = await taskApi.issuesSnapshot(taskId)
        if (this.closed) throw new TransportDisconnectedError()
        const result = await this.deps.connection.api.prompt(ctx, {
          ...this.deps.runHosts?.promptFields(this.run.sessionId, this.hostId),
          issueId: taskId, taskSnapshot,
          prompt: record.payload?.prompt ?? record.text,
          displayPrompt: record.payload?.displayPrompt ?? record.text,
          clientPromptId: record.clientPromptId,
          delivery: record.payload?.delivery === 'steer' || record.payload?.delivery === 'queue' ? record.payload.delivery : undefined,
          imageAttachments: record.payload?.imageAttachments,
          imageAttachmentRefs: record.payload?.imageAttachmentRefs,
          queueAttachments: record.payload?.queueAttachments,
          queueAttachmentContext: record.payload?.queueAttachmentContext,
          queueComposer: record.payload?.queueComposer,
        }).catch((error: unknown) => {
          const code = error instanceof Error ? rpcErrorCode(error) : null
          if (code && isPolicyRefusalCode(code)) this.policyRefusals.set(record.clientPromptId, code)
          if (code === SESSION_DIVERGED) this.noteSessionDiverged()
          throw error
        })
        if (taskId && taskApi && isRemoteTask) await taskApi.issuesLinkSession(taskId, this.run.sessionId, 'working', taskHostId === this.target.hostId ? null : { serverId: this.target.hostId, provider: this.run.provider, projectRoot: this.run.workingDirectory })
        this.started = true
        this.run.worktreeBaseBranch = null
        this.run.worktreeRepositories = null
        this.threadProvider ??= ctx.session.provider
        if (this.pendingText?.messageId === record.clientPromptId) this.presentPendingText()
        this.model.markDelivery(record.clientPromptId, result.disposition === 'queued' ? 'queued' : 'sent')
        if (!this.closed && (result.disposition === 'started' || result.disposition === 'duplicate') && advance) queueMicrotask(advance)
      }, this.deps.accountScope)
      this.syncDeliveryFromOutbox()
    } while (rounds < 5 && this.deps.outbox.entriesFor(this.outboxKey, this.deps.accountScope).some((entry) => entry.attempts === 0 && entry.lastError === null))
    this.flush(true)
    this.pauseUnusedWatch()
  }

  get hasUnsentPrompts(): boolean {
    return this.deps.outbox.entriesFor(this.outboxKey, this.deps.accountScope).length > 0
  }

  private async prepareRunHost(): Promise<void> {
    const result = await this.deps.runHosts?.opened(this.run.sessionId, this.hostId, this.target.movedFrom ?? null)
    if (result?.state === 'current') this.adoptHostHistory()
  }

  private adoptHostHistory(): void {
    if ((!this.carried && !this.awaitsHostCopy && !this.reloadsWhenCurrent) || this.closed) return
    this.carried = null
    if (this.reloadsWhenCurrent) {
      this.reloadsWhenCurrent = false
      this.isSessionDiverged = false
    }
    void this.load()
  }

  private syncDeliveryFromOutbox(): void {
    for (const entry of this.deps.outbox.entriesFor(this.outboxKey, this.deps.accountScope)) {
      if ((entry.lastError || entry.attempts) && this.pendingText?.messageId === entry.clientPromptId) this.presentPendingText()
      if (entry.lastError) {
        this.model.markDelivery(entry.clientPromptId, 'failed', entry.lastError)
        if (this.model.status === 'connecting') this.model.setStatus('idle')
      } else if (entry.attempts > 0) {
        this.model.markDelivery(entry.clientPromptId, 'queued')
      }
    }
  }

  private async callWithContext<T>(call: (ctx: ReturnType<typeof conversationContext>) => Promise<T>): Promise<T | null> {
    try {
      return await call(this.context())
    } catch (error) {
      this.model.addNotice(`The host refused the answer: ${(error instanceof Error ? error.message : String(error))}`, 'error')
      this.flush()
      return null
    }
  }

  private afterAnswer(accepted: boolean | null): boolean {
    if (accepted === false) {
      this.model.addNotice("You can't answer this request.", 'info')
      this.flush()
    }
    return accepted === true
  }

  private uploadContext() {
    const ctx = this.context()
    if (this.started) return ctx
    return { ...ctx, session: { ...ctx.session, draftId: ctx.session.sessionId, sessionId: '' } }
  }

  private attachmentAccessCheck(): () => void {
    const { sessionGeneration } = this.deps.connection.state
    const { serverUrl } = this.deps.connection.transport
    const organizationId = this.deps.organizationId()
    return () => {
      if (this.closed || !this.mayDrive || organizationId !== this.deps.organizationId()
        || serverUrl !== this.deps.connection.transport.serverUrl
        || sessionGeneration !== this.deps.connection.state.sessionGeneration) {
        throw new Error('The session connection changed before the attachment could upload.')
      }
    }
  }

  get sessionFolders(): readonly SessionFolder[] {
    return this.model.sessionFolders
  }

  get worksInTaskFolder(): boolean {
    return isTaskFolderPath(this.run.workingDirectory)
  }


  async attachFolder(path: string): Promise<void> {
    await this.changeSessionFolders((api, sessionId) => api.sessionAttachFolder(sessionId, path))
  }

  async detachFolder(path: string): Promise<void> {
    await this.changeSessionFolders((api, sessionId) => api.sessionDetachFolder(sessionId, path))
  }

  async addRepositoryWorktree(repositoryPath: string): Promise<void> {
    await this.changeSessionFolders((api, sessionId) => api.sessionAddRepositoryWorktree(sessionId, repositoryPath))
  }

  worktreeCandidates(): Promise<ProjectMemberFolder[]> {
    return this.deps.connection.api.sessionWorktreeCandidates(this.run.sessionId)
  }

  async trackFolderWithGit(path: string): Promise<void> {
    if (!this.mayDrive) throw new Error('You cannot change this session.')
    await this.deps.connection.api.gitInitRepository(path)
  }

  private async changeSessionFolders(change: (api: SolusAPI, sessionId: string) => Promise<SessionFolder[]>): Promise<void> {
    if (!this.started || !this.mayDrive) throw new Error('You cannot change the folders of this session.')
    const sessionId = this.run.sessionId
    this.applySessionFolders(sessionId, await change(this.deps.connection.api, sessionId))
  }

  private applySessionFolders(sessionId: string, folders: SessionFolder[]): void {
    if (this.closed || this.run.sessionId !== sessionId) return
    this.model.sessionFolders = folders
    this.flush(true)
  }

  folderContext(folder: Pick<SessionFolder, 'path' | 'repositoryPath'>) {
    return sessionFolderContext(this.context(), folder)
  }

  readTurnDiff = (index: number) => this.deps.connection.api.diff(this.context(), { scope: { kind: 'turn', index } })

  context() {
    this.run.status = this.model.status
    this.run.organizationId = this.deps.organizationId()
    return conversationContext(this.run)
  }

  private setPhase(phase: ConversationPhase): void {
    this.phase = phase
    this.deps.onChange({ items: [], order: null, meta: true })
  }

  private flush(meta = false): void {
    const changes = this.model.takeChanges()
    if (this.model !== this.flushedModel) {
      this.flushedModel = this.model
      changes.order = 'reset'
    }
    if (meta) changes.meta = true
    if (changes.items.length || changes.order || changes.meta) this.deps.onChange(changes)
  }
}

function initialRun(target: ConversationTarget, organizationId: string | null, uuid: () => string): ConversationRun {
  const { record, newSession } = target
  const common = { status: 'idle' as const, permissionMode: 'supervised' as const, organizationId }
  if (record) {
    return {
      ...common,
      sessionId: record.sessionId,
      agentSessionId: record.sessionId,
      provider: record.provider,
      workingDirectory: record.cwd ?? record.projectPath,
      ...savedSessionModel(record.provider, record.model, record.reasoningEffort),
      title: record.customTitle ?? record.title,
      projectRoot: record.projectRoot ?? null,
      projectId: record.projectId ?? null,
    }
  }
  return {
    ...common,
    sessionId: newSession?.sessionId ?? uuid(),
    agentSessionId: null,
    provider: newSession?.provider ?? 'claude-code',
    workingDirectory: newSession?.workingDirectory ?? '',
    preferredModel: null,
    reasoningEffort: 'high',
    contextWindow: null,
    fastMode: false,
    title: null,
  }
}
