import type { ThreadHistoryMeta } from '@t3tools/client-runtime/state/thread-history-merge'
import type { AgentId, AgentMetadata, PermissionMode, RateLimitInfo, ReasoningEffort, SessionStarterFromHost, SessionStatus, ThreadGoal } from '@solus/contracts/types'
import type { SessionQueueSnapshot } from '@solus/contracts/session-queue'
import type { WorkPolicy } from '@solus/contracts/host-policies'
import { setupActivityLabel } from '@solus/contracts/setup-card'
import type { SessionCloudReadStatus } from '@solus/client-core/session-cloud-read'
import type { SessionFolder } from '@solus/contracts/codebases'
import type { SessionContinuation } from '@solus/contracts/session-continuation'
import { Listeners } from '../../lib/listeners'
import { ConversationController, type ConversationDeps, type ConversationPhase, type ConversationTarget } from './conversation-controller'
import type { UploadedAttachment } from './lib/attachments'
import type { AgentCapabilities } from './lib/run-settings'
import { isHandoffPending } from './lib/provider-handoff'
import type { AgentPlanAwaiting } from './lib/agent-plans'
import type { PendingPermission, PendingQuestion, QueuedPrompt, TranscriptItem } from './lib/transcript-model'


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
  history: ThreadHistoryMeta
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
  run: { workingDirectory: string; title: ConversationController['run']['title']; provider: AgentId; model: string | null; reasoningEffort: ReasoningEffort; fastMode: boolean; permissionMode: PermissionMode; worktreeBaseBranch: string | null; checkoutBranch: string | null; checkoutWorktree: string | null; projectRoot: string; projectDirectory: string; codebaseId: string | null; isCodebasePicked: boolean; worktreeRepositories: readonly string[] | null }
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
  private readonly feedListeners = new Set<(ids: readonly string[]) => void>()
  private readonly itemListeners = new Map<string, Set<() => void>>()
  private readonly quoteListeners = new Set<(text: string) => void>()
  private readonly remarkListeners = new Set<(remarks: readonly string[]) => void>()
  private readonly hostChoiceListeners = new Set<() => void>()
  private metaSnapshot: ConversationMeta
  private readonly pendingItemIds = new Set<string>()
  private itemFrame: number | null = null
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
        if (changes.order) {
          this.cancelItemFrame()
          this.pendingItemIds.clear()
          for (const listeners of this.itemListeners.values()) for (const listener of Array.from(listeners)) listener()
          this.order.notify()
        } else {
          for (const id of changes.items) {
            const item = this.item(id)
            if (this.itemListeners.has(id) || (this.feedListeners.size && (item?.kind === 'assistant' || item?.kind === 'user' || item?.kind === 'tool' || item?.kind === 'agent' || item?.kind === 'setup' || item?.kind === 'compaction' || item?.kind === 'notice'))) this.pendingItemIds.add(id)
            if (item?.kind !== 'tool' || !item.children) continue
            for (const childId of item.children.takeChanges().items) {
              const childKey = `${id}\0${childId}`
              if (this.itemListeners.has(childKey)) this.pendingItemIds.add(childKey)
            }
          }
          if (changes.meta) this.notifyItems()
          else if (this.pendingItemIds.size > 0 && this.itemFrame === null) {
            this.itemFrame = this.frames.request(() => this.notifyItems())
          }
        }
        if (changes.meta || changes.order) {
          this.metaSnapshot = this.readMeta()
          this.meta.notify()
        }
      },
    })
    this.metaSnapshot = this.readMeta()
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

  private notifyItems(): void {
    this.cancelItemFrame()
    const ids = [...this.pendingItemIds]
    this.pendingItemIds.clear()
    if (ids.length) for (const listener of this.feedListeners) listener(ids)
    for (const id of ids) for (const listener of Array.from(this.itemListeners.get(id) ?? [])) listener()
  }

  subscribeFeedItems(listener: (ids: readonly string[]) => void): () => void {
    this.feedListeners.add(listener)
    return () => { this.feedListeners.delete(listener) }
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

  item(id: string): TranscriptItem | undefined {
    return this.controller.model.visibleItem(id)
  }

  metaSnapshotOf = (): ConversationMeta => this.metaSnapshot

  private readMeta(): ConversationMeta {
    const { model } = this.controller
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
      questions: model.questions,
      rateLimit: model.rateLimit,
      queued: model.queued,
      optimisticQueued: model.optimisticQueued,
      queue: this.controller.queue,
      hasUnsentPrompts: this.controller.hasUnsentPrompts,
      canFillOpeningHistory: this.controller.canFillOpeningHistory,
      hasOpeningPage: this.controller.hasOpeningPage,
      history: model.history,
      historyGapOrdinal: model.historyGapOrdinal,
      startedBy: this.controller.startedBy,
      pendingPlan: model.pendingPlan(),
      setupStep: setupActivityLabel(model.activeSetupCard()),
      agentPlans: model.agentPlans.awaiting(),
      attachments: this.controller.attachments,
      mediaOrder: this.controller.mediaOrder,
      pendingImages: this.controller.pendingImages,
      failedAttachments: this.controller.failedAttachments,
      pendingVideos: this.controller.pendingVideos,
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
        codebaseId: this.controller.run.codebaseId ?? null,
        isCodebasePicked: this.controller.isCodebasePicked,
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
    this.itemListeners.clear()
    this.feedListeners.clear()
  }
}

export function conversationIdOf(store: ConversationStore): string {
  const { record, newSession } = store.controller.target
  return record?.sessionId ?? newSession?.sessionId ?? store.controller.run.sessionId
}
