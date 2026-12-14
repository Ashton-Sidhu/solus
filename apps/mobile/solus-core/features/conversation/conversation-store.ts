import type { AgentId, AgentMetadata, PermissionMode, RateLimitInfo, ReasoningEffort, SessionStarterFromHost, SessionStatus, ThreadGoal } from '@solus/contracts/types'
import type { SessionQueueSnapshot } from '@solus/contracts/session-queue'
import type { WorkPolicy } from '@solus/contracts/host-policies'
import { mcpAppLiveFor } from '@solus/client-core/mcp-app-live'
import { setupActivityLabel } from '@solus/contracts/setup-card'
import type { SessionCloudReadStatus } from '@solus/client-core/session-cloud-read'
import type { SessionFolder } from '@solus/contracts/projects'
import type { SessionContinuation } from '@solus/contracts/session-continuation'
import { Listeners } from '../../lib/listeners'
import { ConversationController, type ConversationDeps, type ConversationPhase, type ConversationTarget } from './conversation-controller'
import { ConversationFeed, storeFeedSource } from './feed/conversation-feed'
import type { UploadedAttachment } from './lib/attachments'
import type { AgentCapabilities } from './lib/run-settings'
import { isHandoffPending } from './lib/provider-handoff'
import type { AgentPlanAwaiting } from './lib/agent-plans'
import type { HistoryMeta } from './lib/history-meta'
import type { OrderChange, PendingPermission, PendingQuestion, QueuedPrompt, TranscriptItem } from './lib/transcript-model'

export interface FeedChange {
  readonly order: OrderChange | null
  readonly items: readonly string[]
}

export interface ConversationMeta {
  isCompacting: boolean
  goal: ThreadGoal | null
  phase: ConversationPhase
  status: SessionStatus
  pendingText: ConversationController['pendingText']
  providerStartup: ConversationController['model']['providerStartup']
  latestSettledTurnId: string | null
  canStopTurn: boolean
  backgroundWorkRunning: boolean
  permissions: readonly PendingPermission[]
  questions: readonly PendingQuestion[]
  rateLimit: RateLimitInfo | null
  queued: readonly QueuedPrompt[]
  optimisticQueued: readonly Extract<TranscriptItem, { kind: 'user' }>[]
  queue: SessionQueueSnapshot
  hasUnsentPrompts: boolean
  canFillOpeningHistory: boolean
  hasOpeningPage: boolean
  historyGapOrdinal: number | null
  history: HistoryMeta
  startedBy: SessionStarterFromHost | null
  pendingPlan: Extract<TranscriptItem, { kind: 'plan' }> | null
  setupStep: string | null
  agentPlans: readonly AgentPlanAwaiting[]
  attachments: readonly UploadedAttachment[]
  mediaOrder: readonly string[]
  pendingVideos: ConversationController['pendingVideos']
  pendingImages: ConversationController['pendingImages']
  failedAttachments: ConversationController['failedAttachments']
  uploading: number
  handoffPending: boolean
  isSessionDiverged: boolean
  continuation: SessionContinuation | null
  cloudRead: SessionCloudReadStatus
  showsHostConversation: boolean
  hostHasNoCopy: boolean
  sessionFolders: readonly SessionFolder[]
  run: { workingDirectory: string; title: ConversationController['run']['title']; provider: AgentId; model: string | null; reasoningEffort: ReasoningEffort; fastMode: boolean; permissionMode: PermissionMode; worktreeBaseBranch: string | null; checkoutBranch: string | null; checkoutWorktree: string | null; projectRoot: string; projectDirectory: string; projectId: string | null; isProjectPicked: boolean; worktreeRepositories: readonly string[] | null }
  runOptions: {
    canChooseStart: boolean
    capabilities: AgentCapabilities
    agents: readonly AgentMetadata[] | null
    policy: WorkPolicy
  }
}

export class ConversationStore {
  readonly controller: ConversationController
  readonly order = new Listeners()
  readonly meta = new Listeners()
  private readonly feedListeners = new Set<(change: FeedChange) => void>()
  private readonly itemListeners = new Map<string, Set<() => void>>()
  private readonly quoteListeners = new Set<(text: string) => void>()
  private readonly remarkListeners = new Set<(remarks: readonly string[]) => void>()
  private readonly hostChoiceListeners = new Set<() => void>()
  private metaSnapshot: ConversationMeta
  private readonly pendingItemIds = new Set<string>()
  private itemFrame: number | null = null
  private feedValue: ConversationFeed | null = null
  private readonly isLiveAppHeld: (toolId: string) => boolean
  liveSince = 0
  scrollOffset = 0
  readerAtEnd = true
  readonly closedMcpApps = new Set<string>()
  readonly mcpAppHeights = new Map<string, number>()
  readonly mcpAppContexts = new Map<string, string>()
  mcpAppPip: { readonly activityId: string; readonly title: string } | null = null
  readonly mcpAppPipChanges = new Listeners()

  constructor(target: ConversationTarget, deps: Omit<ConversationDeps, 'onChange'>, private readonly frames = {
    request: (callback: () => void): number => requestAnimationFrame(callback),
    cancel: (frame: number): void => cancelAnimationFrame(frame),
  }) {
    this.controller = new ConversationController(target, {
      ...deps,
      onChange: (changes) => {
        if (this.metaSnapshot.phase.kind !== 'ready' && this.controller.phase.kind === 'ready') this.liveSince = Date.now()
        this.collectItemChanges(changes.items, changes.order === 'reset')
        if (changes.meta || changes.order) this.metaSnapshot = this.readMeta(this.metaSnapshot)
        if (changes.order === 'reset') {
          this.cancelItemFrame()
          this.pendingItemIds.clear()
          for (const listener of Array.from(this.feedListeners)) listener({ order: 'reset', items: [] })
          this.notifyItemListeners(this.itemListeners.keys())
          this.order.notify()
        } else if (changes.order) {
          this.notifyItems(changes.order)
          this.order.notify()
        } else if (changes.meta) this.notifyItems(null)
        else if (this.pendingItemIds.size > 0 && this.itemFrame === null) {
          this.itemFrame = this.frames.request(() => this.notifyItems(null))
        }
        if (changes.meta || changes.order) this.meta.notify()
      },
    })
    this.metaSnapshot = this.readMeta(null)
    this.isLiveAppHeld = (toolId) => mcpAppLiveFor(deps.connection.api).isHeld(conversationIdOf(this), toolId)
  }

  get feed(): ConversationFeed {
    return this.feedValue ??= new ConversationFeed(storeFeedSource(this, this.isLiveAppHeld))
  }

  setMcpAppPip(next: { readonly activityId: string; readonly title: string } | null): void {
    if (next?.activityId === this.mcpAppPip?.activityId) return
    this.mcpAppPip = next
    this.mcpAppPipChanges.notify()
  }

  private cancelItemFrame(): void {
    if (this.itemFrame === null) return
    this.frames.cancel(this.itemFrame)
    this.itemFrame = null
  }

  private collectItemChanges(ids: readonly string[], reset: boolean): void {
    for (const id of ids) {
      const item = this.item(id)
      if (!reset && (this.itemListeners.has(id) || (this.feedListeners.size && item && affectsFeed(item)))) this.pendingItemIds.add(id)
      if (item?.kind !== 'tool' || !item.children) continue
      const children = item.children.takeChanges()
      if (reset) continue
      for (const childId of children.items) {
        const childKey = `${id}\0${childId}`
        if (this.itemListeners.has(childKey)) this.pendingItemIds.add(childKey)
      }
    }
  }

  private notifyItemListeners(ids: Iterable<string>): void {
    const pending = new Set<() => void>()
    for (const id of ids) {
      const listeners = this.itemListeners.get(id)
      if (listeners) for (const listener of listeners) pending.add(listener)
    }
    for (const listener of pending) listener()
  }

  private notifyItems(order: OrderChange | null): void {
    this.cancelItemFrame()
    const ids = [...this.pendingItemIds]
    this.pendingItemIds.clear()
    if (ids.length || order) for (const listener of Array.from(this.feedListeners)) listener({ order, items: ids })
    if (ids.length > 1) this.notifyItemListeners(ids)
    else if (ids.length === 1) {
      const listeners = this.itemListeners.get(ids[0]!)
      if (listeners) for (const listener of Array.from(listeners)) listener()
    }
  }

  subscribeFeed(listener: (change: FeedChange) => void): () => void {
    this.feedListeners.add(listener)
    return () => { this.feedListeners.delete(listener) }
  }

  subscribeFeedItems(listener: (ids: readonly string[]) => void): () => void {
    return this.subscribeFeed((change) => { if (change.items.length) listener(change.items) })
  }

  subscribeItem(id: string, listener: () => void): () => void {
    let listeners = this.itemListeners.get(id)
    if (!listeners) {
      listeners = new Set()
      this.itemListeners.set(id, listeners)
    }
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
      if (listeners.size === 0) this.itemListeners.delete(id)
    }
  }

  quoteInReply = (text: string): void => {
    for (const listener of Array.from(this.quoteListeners)) listener(text)
  }

  onQuoteInReply(listener: (text: string) => void): () => void {
    this.quoteListeners.add(listener)
    return () => { this.quoteListeners.delete(listener) }
  }

  returnRemarksToDraft = (remarks: readonly string[]): void => {
    for (const listener of Array.from(this.remarkListeners)) listener(remarks)
  }

  onRemarksReturned(listener: (remarks: readonly string[]) => void): () => void {
    this.remarkListeners.add(listener)
    return () => { this.remarkListeners.delete(listener) }
  }

  requestHostChoice = (): void => {
    for (const listener of Array.from(this.hostChoiceListeners)) listener()
  }

  onHostChoiceRequested(listener: () => void): () => void {
    this.hostChoiceListeners.add(listener)
    return () => { this.hostChoiceListeners.delete(listener) }
  }

  historyGapOrdinal = () => this.controller.model.historyGapOrdinal

  orderSnapshot = (): readonly string[] => this.controller.model.visibleOrder

  orderVersion = (): number => this.controller.model.orderVersion

  item(id: string): TranscriptItem | undefined {
    return this.controller.model.visibleItem(id)
  }

  metaSnapshotOf = (): ConversationMeta => this.metaSnapshot

  private readMeta(previous: ConversationMeta | null): ConversationMeta {
    const { model } = this.controller
    const { optimisticQueued, pendingPlan, activeSetupCard } = model.pendingItems
    return {
      phase: this.controller.phase,
      status: model.status,
      providerStartup: model.providerStartup,
      pendingText: this.controller.pendingText,
      latestSettledTurnId: model.latestSettledTurnId,
      canStopTurn: this.controller.canStopTurn,
      backgroundWorkRunning: model.backgroundWorkRunning,
      isCompacting: model.isCompacting,
      goal: this.controller.threadGoal.goal,
      permissions: model.permissions,
      questions: keepSameItems(previous?.questions, this.controller.requestAnswers.visibleQuestions(model.questions)),
      rateLimit: model.rateLimit,
      queued: model.queued,
      optimisticQueued,
      queue: this.controller.queue,
      hasUnsentPrompts: this.controller.hasUnsentPrompts,
      canFillOpeningHistory: this.controller.canFillOpeningHistory,
      hasOpeningPage: this.controller.hasOpeningPage,
      history: model.history,
      historyGapOrdinal: model.historyGapOrdinal,
      startedBy: this.controller.startedBy,
      pendingPlan,
      setupStep: setupActivityLabel(activeSetupCard),
      agentPlans: model.agentPlans.awaiting(),
      attachments: this.controller.attachments,
      mediaOrder: this.controller.mediaOrder,
      pendingImages: keepSameItems(previous?.pendingImages, this.controller.pendingImages),
      failedAttachments: keepSameItems(previous?.failedAttachments, this.controller.failedAttachments, sameFailure),
      pendingVideos: keepSameItems(previous?.pendingVideos, this.controller.pendingVideos),
      uploading: this.controller.uploading,
      handoffPending: isHandoffPending(this.controller.threadProvider, this.controller.run.provider),
      isSessionDiverged: this.controller.isSessionDiverged,
      continuation: this.controller.continuation,
      cloudRead: this.controller.cloudRead,
      showsHostConversation: this.controller.showsHostConversation,
      hostHasNoCopy: this.controller.hostHasNoCopy,
      sessionFolders: model.sessionFolders,
      run: {
        workingDirectory: this.controller.run.workingDirectory,
        title: this.controller.run.title,
        provider: this.controller.run.provider,
        model: this.controller.run.preferredModel,
        reasoningEffort: this.controller.run.reasoningEffort,
        fastMode: this.controller.run.fastMode,
        permissionMode: this.controller.run.permissionMode,
        worktreeBaseBranch: this.controller.run.worktreeBaseBranch ?? null,
        checkoutBranch: this.controller.checkoutBranch,
        checkoutWorktree: this.controller.checkoutWorktree,
        projectRoot: this.controller.projectRoot,
        projectDirectory: this.controller.projectDirectory,
        projectId: this.controller.run.projectId ?? null,
        isProjectPicked: this.controller.isProjectPicked,
        worktreeRepositories: this.controller.run.worktreeRepositories ?? null,
      },
      runOptions: {
        canChooseStart: this.controller.canChooseStart,
        capabilities: this.controller.capabilitiesOf(this.controller.run.provider),
        agents: this.controller.agents,
        policy: this.controller.policy,
      },
    }
  }

  close(): void {
    this.cancelItemFrame()
    this.pendingItemIds.clear()
    this.controller.close()
    this.feedValue?.close()
    this.itemListeners.clear()
    this.feedListeners.clear()
  }
}

function affectsFeed(item: TranscriptItem): boolean {
  return item.kind === 'assistant' || item.kind === 'user' || item.kind === 'tool' || item.kind === 'agent'
    || item.kind === 'setup' || item.kind === 'compaction' || item.kind === 'notice'
}

export function keepSameItems<List extends readonly unknown[]>(
  previous: List | undefined,
  next: List,
  same: (a: List[number], b: List[number]) => boolean = Object.is,
): List {
  return previous && previous.length === next.length && next.every((item, index) => same(previous[index]!, item)) ? previous : next
}

const sameFailure = (a: ConversationMeta['failedAttachments'][number], b: ConversationMeta['failedAttachments'][number]) =>
  a.id === b.id && a.reason === b.reason && a.file === b.file

export function conversationIdOf(store: ConversationStore): string {
  const { record, newSession } = store.controller.target
  return record?.sessionId ?? newSession?.sessionId ?? store.controller.run.sessionId
}
