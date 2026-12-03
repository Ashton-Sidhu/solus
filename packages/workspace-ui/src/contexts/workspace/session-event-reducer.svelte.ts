import { activityMessage, reconcileQueuedPromptsForSession } from './session-transcript'
import { recordQuestionAnswer } from './question-history'
import { providerStartupAfter } from '@solus/client-core/provider-startup'
import type { ContextCompaction, EnrichedError, GitState, Message, Session, StatusCardState, ThreadGoal, ToolProgress, WireNormalizedEvent } from '@solus/contracts/types'
import { existingTaskId } from './session-draft.svelte'
import { encodePathAsFolder } from '@solus/contracts/types'
import { sameHostPath } from '@solus/contracts/host-path'
import { uuid } from '@solus/contracts/uuid'
import type { SettingsContext } from '../app/settings.context.svelte'
import type { PlanStore } from '../plans/plan.store.svelte'
import type { WorksStore } from '../works/works.store.svelte'
import { agentWorkHost } from '../works/agent-work-host'
import type { IssuesStore } from '../tasks/tasks.store.svelte'
import type { AutomationsStore } from '../automations/automations.store.svelte'
import type { TabRegistry } from './tab-registry.svelte'
import type { SessionRecords } from './session-records.svelte'
import type { WorkStreamTracker } from './work-stream-tracker.svelte'
import { AgentConversationCards } from './agent-conversation-cards'
import { AGENT_INTERRUPT_NOTICE, applyRoutedModelConfig, followThreadProvider, findLastUserIndex, isAgentNotice, normalizeTodoStatus, nextMsgId, imageRefAttachments, attachedFile, splitSentAttachments, progressFromTodos, removeAssistantPlanDuplicate, toPermissionRequest, toQuestionRequest, expireRequest, dropExpiredRequests, dropBlockingQuestions } from './session.utils'
import { mergeRemoteDispatchProgress } from '../../lib/remote-dispatch-card'
import { hostReportedSetup, isWorktreeSetupCard, settleSetupCard } from '@solus/contracts/setup-card'
import { serverConnections } from '@solus/client-core/server-connections'
import type { NotificationSoundTrigger } from '@solus/contracts/notification-types'
import type { UserId } from '@solus/contracts/user'
import type { Activity } from '@solus/contracts/activity'
import { showsActivity } from '../../components/activity/lib/activity-line'
import { restoredModelConfig } from './model-options'
import { foldWorktreeOfferDecision } from '../../components/conversation/lib/worktree-offer'
import { signInReturns } from '../../components/connections/sign-in-return.svelte'
import { canDriveSession } from '../sharing/resource-roles'
import { folderLocation, adoptGit, checkoutGit, checkoutPlace, chooseCodebase, homeHost, runDirectoryName, landClone, pendingClone, projectRoot, runHost, startsWorktree, workingPlace } from './run-location'
import { mcpAppLiveToolName } from '@solus/contracts/mcp-apps'

type ThinkingSpan = { startedAt?: number; pendingMs: number; thoughts: string[] }

export interface SessionEventReducerDeps {
  registry: TabRegistry
  sessions: SessionRecords
  settings: SettingsContext
  planStore: PlanStore
  worksStore: WorksStore
  issuesStore: IssuesStore
  automationsStore: AutomationsStore
  workStreamTracker: WorkStreamTracker
  /** Is this conversation on screen anywhere — the active tab, or a chat pinned
   *  into a companion pane? Several tabs may watch one session; one of them
   *  being visible is what makes the session read. */
  isSessionVisible(sessionId: string): boolean
  publishSessionViewed(sessionId: string): void
  addChangedFilesFromMessage(sessionId: string, message: Message): void
  refreshTurnSnapshots(sessionId: string): void
  setGitStatus(serverId: string, cwd: string, status: GitState | null): void
  /** The worktree setup of a session ended: a run with no checkout finds the folder it works in. */
  onWorktreeSetupDone?(sessionId: string): void
  /** The host gave the session a codebase. */
  onSessionCodebase?(sessionId: string): void
  playNotificationIfHidden(sessionId: string, trigger: NotificationSoundTrigger): void
  closePlanModal(): void
  onTurnSettled(sessionId: string, cwd: string | null): void
  onGoalDefined?(sessionId: string): void
  applyGoalUpdated?(sessionId: string, goal: ThreadGoal): boolean
  applyGoalCleared?(sessionId: string, threadId: string): void
  onSessionInitialized?(sessionId: string): void
  /** The provider refused the turn's login: the conversation offers sign-in again. */
  onLoginRefused?(sessionId: string, session: Session): void
  handlePendingInputSync(session: Session, events: Extract<WireNormalizedEvent, { type: 'pending_input_sync' }>['pendingInputEvents']): void
  /** The reader's user on a host, so a notice names only someone else. Unset or null, no one is named. */
  currentUserId?(serverId: string): UserId | null
  log(eventType: string, session: Session): void
}

/**
 * Applies a conversation's events to it.
 *
 * Everything here is addressed by **session id**, never by tab. A session is
 * what has messages, a status and a stream; a tab is one place it is being
 * watched, and there may be none (a headless agent) or several (a split chat).
 * Where an event has a genuinely visual consequence — an unread dot — the
 * reducer resolves the session's tabs through the registry and fans out.
 */
export class SessionEventReducer {
  // An assembled assistant_message closes one logical prose block. Providers may
  // immediately deliver another block without a tool call between them, so keep
  // that boundary until the next prose run and render it as a Markdown paragraph.
  private assistantMessageBoundaries = new Set<string>()
  // A turn began and has shown no prose yet: its first prose is a new reply,
  // never text joined to the turn before (docs/plans/turn-request.md decision 8).
  private turnStarts = new Set<string>()
  // Extended thinking is never a message of its own: its duration and text are
  // carried onto the next tool call or prose block, so the activity block can
  // say "Thought for 6s" and open what the agent thought.
  // Transport state, not domain state, so it lives here rather than on Session.
  private thoughtIndexes = new WeakMap<Session, Map<string, number>>()
  private thinkingSpans = new WeakMap<Session, ThinkingSpan>()
  /** The divider of a compaction that started and has not stopped, per session. */
  private runningCompactions = new WeakMap<Session, Message>()
  /** Last authoritative settlement applied per mounted session. Transport
   *  retries must not replay unread state, sounds, or final refresh work. */
  private settledTurnIds = new WeakMap<Session, string>()
  /** One card per agent conversation per turn; exchanges keyed for late settles. */
  private agentConversations = new AgentConversationCards()

  /** The events of a session that opens: they apply after its history page (docs/plans/running-turn-open.md). */
  private heldEvents = new Map<string, Array<{ event: WireNormalizedEvent; cursor?: string }>>()
  /** The host's cursor of the last turn event applied to each session: a new watch resumes after it. */
  private appliedCursors = new Map<string, string>()

  constructor(private deps: SessionEventReducerDeps) {}

  /** Keep the session's events until `releaseEvents`: a watch replays the running turn before its page is on screen. */
  holdEvents(sessionId: string): void {
    this.heldEvents.set(sessionId, [])
  }

  /** Forget the held events: a new open replays the running turn again. */
  dropHeldEvents(sessionId: string): void {
    if (this.heldEvents.has(sessionId)) this.heldEvents.set(sessionId, [])
  }

  /** Apply the held events in order, after the page, and stop holding. */
  releaseEvents(sessionId: string): void {
    const held = this.heldEvents.get(sessionId)
    this.heldEvents.delete(sessionId)
    for (const { event, cursor } of held ?? []) this.apply(sessionId, event, cursor)
  }

  /** Where a new watch of the session can resume: after the last turn event applied. */
  cursorOf(sessionId: string): string | undefined {
    return this.appliedCursors.get(sessionId)
  }

  private thinkingSpan(session: Session): ThinkingSpan {
    let span = this.thinkingSpans.get(session)
    if (!span) {
      span = { pendingMs: 0, thoughts: [] }
      this.thinkingSpans.set(session, span)
    }
    return span
  }

  private reader(session: Session): UserId | null {
    return this.deps.currentUserId?.(runHost(session.run)) ?? null
  }

  /**
   * A permission was decided (plan 004 F4). A plan's card takes the decision as
   * its status; who decided arrives as its own activity.
   */
  private applyPlanDecision(session: Session, event: Extract<WireNormalizedEvent, { type: 'permission_resolved' }>): void {
    const decision = event.decision
    if (!decision) return
    for (let index = session.messages.length - 1; index >= 0; index--) {
      const message = session.messages[index]
      if (message.role !== 'plan' || !message.planId) continue
      const plan = this.deps.planStore.plans[message.planId]
      if (plan?.questionId !== event.questionId) continue
      if (plan.status === 'pending') this.deps.planStore.setStatus(message.planId, decision === 'denied' ? 'rejected' : 'accepted')
      return
    }
  }

  /**
   * One activity the host recorded (plans/012 §5), appended in place. A replay to
   * a joining client may repeat one its history already holds, so the same id is
   * added once, and one older than the loaded window is left to the older page. Rows the reader need not see — their own notices — are not added.
   */
  private appendActivity(session: Session, activity: Activity): void {
    // An offer's answer changes the offer's card; it is not a row of its own.
    if (activity.kind === 'worktree_offer_decided') {
      foldWorktreeOfferDecision(session.messages, activity)
      return
    }
    if (!showsActivity(activity, this.reader(session))) return
    if (this.hasActivity(session, activity.id)) return
    // A replay can repeat one from before the loaded window: the older page
    // holds it at its place, so appending it here would draw it twice.
    if (session.historyTruncated && activity.at < (session.messages[0]?.timestamp ?? -Infinity)) return
    const message = activityMessage(activity, `activity:${activity.id}`, activity.at)
    // A fork, a provider switch made at send, and a codebase that the host
    // made at the turn start are recorded as the prompt dispatches, after that
    // prompt's bubble is on screen: each goes before the prompt, where a
    // reload puts it.
    const last = session.messages.length - 1
    const precedesPrompt = activity.kind === 'forked' || activity.kind === 'agent_switched' || activity.kind === 'codebase_formed'
    if (precedesPrompt && session.messages[last]?.role === 'user') session.messages.splice(last, 0, message)
    else session.messages.push(message)
  }

  private hasActivity(session: Session, activityId: string): boolean {
    for (let index = session.messages.length - 1; index >= 0; index--) {
      if (session.messages[index].activity?.id === activityId) return true
    }
    return false
  }

  /** The host handed the thread over, at a send from this client or another
   *  (plans/021). A composer with no open pick follows it to the new model. */
  private followHandoff(session: Session, activity: Extract<Activity, { kind: 'agent_switched' }>): void {
    if (!followThreadProvider(session, activity.provider)) return
    const modelId = activity.model ?? null
    session.run.modelConfig = restoredModelConfig(activity.provider, modelId,
      modelId ? this.deps.settings.modelOptionsByProvider[activity.provider]?.[modelId] : undefined)
    session.sessionModel = null
  }

  /** A compaction that starts draws its divider at once, marked as running, so
   *  a long compaction shows where it happens in the thread. */
  private startCompactionDivider(session: Session, event: Extract<WireNormalizedEvent, { type: 'context_compaction' }>): void {
    if (this.runningCompactions.has(session)) return
    session.messages.push({ id: nextMsgId(), role: 'system', content: '', timestamp: event.startedAtMs ?? Date.now(), compaction: { isRunning: true } })
    this.runningCompactions.set(session, session.messages.at(-1)!)
  }

  /** A compaction that failed, or a turn that ended before it stopped, leaves no
   *  divider: a running divider must not stay after the work stops. */
  private dropRunningCompaction(session: Session): void {
    const running = this.runningCompactions.get(session)
    if (!running) return
    this.runningCompactions.delete(session)
    const index = session.messages.lastIndexOf(running)
    if (index !== -1) session.messages.splice(index, 1)
  }

  /**
   * The divider a finished context compaction draws, where a reload reads it
   * from the provider's transcript. Claude settles one compaction twice — its
   * status, then its `compact_boundary` record, in either order — so a second
   * stop updates the divider just drawn. The record carries the token counts
   * and the real trigger, so its fields win.
   */
  private finishCompactionDivider(session: Session, event: Extract<WireNormalizedEvent, { type: 'context_compaction' }>): void {
    const compaction: ContextCompaction = {}
    if (event.trigger) compaction.trigger = event.trigger
    if (event.preTokens !== undefined) compaction.preTokens = event.preTokens
    if (event.postTokens !== undefined) compaction.postTokens = event.postTokens
    const running = this.runningCompactions.get(session)
    this.runningCompactions.delete(session)
    // A history reload during the compaction drops the running row; then the
    // finished divider is appended like one that never showed its start.
    if (running && session.messages.lastIndexOf(running) !== -1) {
      running.compaction = compaction
      running.timestamp = event.completedAtMs ?? Date.now()
      return
    }
    const last = session.messages.at(-1)
    if (last?.compaction) {
      last.compaction = event.preTokens !== undefined
        ? { ...last.compaction, ...compaction }
        : { ...compaction, ...last.compaction }
      return
    }
    session.messages.push({ id: nextMsgId(), role: 'system', content: '', timestamp: event.completedAtMs ?? Date.now(), compaction })
  }

  /** An optimistic user message opens the turn before its host confirmation. */
  /** The host gave the session a codebase. The run names it from now on, so the next prompt names it too. */
  applySessionCodebase(session: Session, codebaseId: string): void {
    session.run.location = chooseCodebase(session.run.location, codebaseId)
    this.deps.onSessionCodebase?.(session.id)
  }

  applySessionWorkspace(session: Session, workspace: { cwd: string; projectRoot: string | null }): void {
    if (workingPlace(session.run)?.path === workspace.cwd) return
    const serverId = runHost(session.run)
    session.run.location = folderLocation({ serverId, path: workspace.cwd }, {
      project: workspace.projectRoot ? { serverId, path: workspace.projectRoot } : undefined,
    })
    session.statusCard = null
    session.sessionFolders = []
    this.deps.onSessionCodebase?.(session.id)
  }

  closeAgentConversationTurn(session: Session): void {
    this.agentConversations.closeTurn(session)
  }

  rebuildAgentConversations(session: Session): void {
    this.agentConversations.rebuild(session)
  }

  /** Hand the accumulated thinking time to the tool call it preceded. */
  private takeThinkingMs(session: Session): number | undefined {
    const span = this.thinkingSpan(session)
    const ms = span.pendingMs
    span.pendingMs = 0
    return ms > 0 ? ms : undefined
  }

  /** Hand the thoughts since the last message to the message they preceded. */
  private takeThoughts(session: Session): string[] | undefined {
    const span = this.thinkingSpan(session)
    if (span.thoughts.length === 0) return undefined
    const thoughts = span.thoughts
    span.thoughts = []
    return thoughts
  }

  private hasPendingThoughts(session: Session): boolean {
    return (this.thinkingSpans.get(session)?.thoughts.length ?? 0) > 0
  }

  /** Mark every tab watching a session as unread, unless it is on screen. */
  private markUnread(sessionId: string): void {
    const isVisible = this.deps.isSessionVisible(sessionId)
    for (const tabId of this.deps.registry.tabIdsBySession.get(sessionId) ?? []) {
      const tab = this.deps.registry.tabs[tabId]
      if (tab) tab.hasUnread = !isVisible
    }
    // The visibility effect only runs for unread tabs. A completion seen here
    // keeps that flag false, so it must publish its read state directly.
    if (isVisible) this.deps.publishSessionViewed(sessionId)
  }

  /** A worktree of a repository names itself with `git_context`. The task
   *  folder of a folder with no repository has no checkout to name, so the end
   *  of its setup is said here. */
  private noteWorktreeSetup(sessionId: string, card: StatusCardState): void {
    if (card.status === 'done' && isWorktreeSetupCard(card)) this.deps.onWorktreeSetupDone?.(sessionId)
  }

  apply(sessionId: string, event: WireNormalizedEvent, cursor?: string): void {
    const held = this.heldEvents.get(sessionId)
    if (held) {
      held.push({ event, cursor })
      return
    }
    if (cursor) this.appliedCursors.set(sessionId, cursor)
    const session = this.deps.sessions.byId[sessionId]
    if (!session) return

    // Stop marks the session interrupted before the run exits, so the exit's
    // `background_work` (the work ended with the run) comes after; it must land.
    if (session.status === 'interrupted' && !['task_complete', 'turn_started', 'turn_settled', 'checkpoint', 'session_init', 'user_message', 'status_change', 'git_context', 'git_status', 'session_folders', 'session_codebase', 'goal_updated', 'goal_cleared', 'activity', 'background_work'].includes(event.type)) {
      return
    }

    const startup = providerStartupAfter(session.providerStartup, event)
    if (startup !== session.providerStartup) {
      if (startup === null) session.currentActivity = ''
      session.providerStartup = startup
    }

    // A tool's result (the sub-agent's final answer, or any tool's output) lands
    // on its tool message — never as a stray user/system bubble. This both drives
    // the sub-agent card's done/error state and kills the SDK's "tool results leak
    // as user messages" path.
    if (event.type === 'tool_result') {
      this.applyToolResult(session, event)
      return
    }
    if (event.type === 'subagent_report') {
      this.applySubagentReport(session, event)
      return
    }
    if (event.type === 'subagent_running') {
      const target = this.findToolMsg(session.messages, event.toolUseId)
      if (target) {
        target.toolStatus = 'running'
        target.toolCompletedAt = undefined
        target.report = undefined
      }
      return
    }

    // Sub-agent (Agent/Task) events are tagged with the originating tool call.
    // Divert them into that parent tool's nested transcript instead of the main
    // thread, so they render inside the sub-agent card.
    const parentToolUseId = 'parentToolUseId' in event ? event.parentToolUseId : undefined

    // Compacting is not thinking. It can run for minutes with no output, and
    // showing the generic running state through it reads as a hung agent —
    // people cancel turns over it. Both providers report the span; this is
    // where either one becomes visible.
    if (event.type === 'context_compaction') {
      if (parentToolUseId) return
      session.currentActivity = event.state === 'start' ? 'Compacting...' : 'Thinking...'
      if (event.state === 'start') this.startCompactionDivider(session, event)
      else if (event.failed) this.dropRunningCompaction(session)
      else this.finishCompactionDivider(session, event)
      return
    }

    if (event.type === 'thinking') {
      // A sub-agent card carries no duration rail, so its thinking is dropped
      // rather than folded into the parent's summary.
      if (parentToolUseId) return
      const span = this.thinkingSpan(session)
      if (event.state === 'start') {
        session.currentActivity = 'Thinking...'
        span.startedAt = Date.now()
      } else if (event.state === 'stop' && span.startedAt !== undefined) {
        span.pendingMs += Date.now() - span.startedAt
        span.startedAt = undefined
      }
      // Several thoughts before one message all belong to it, in order. A
      // thought with no readable text (redacted or encrypted) adds nothing.
      if (event.thoughtId && event.text?.trim()) {
        let indexes = this.thoughtIndexes.get(session)
        if (!indexes) {
          indexes = new Map()
          this.thoughtIndexes.set(session, indexes)
          session.messages.forEach((row, index) => {
            if (row.id.startsWith('thought:')) indexes.set(row.id, index)
          })
        }
        const liveId = 'thought:' + event.thoughtId
        const savedId = event.savedThoughtId && 'thought:' + event.savedThoughtId
        const id = savedId && indexes.has(savedId) ? savedId : liveId
        let index = indexes.get(id)
        if (index !== undefined && session.messages[index]?.id !== id) {
          // Loading an older page can shift a row while the provider is still sending it.
          index = session.messages.findIndex(row => row.id === id)
        }
        const row = index === undefined ? undefined : session.messages[index]
        if (row?.thoughts && index !== undefined) {
          indexes.set(id, index)
          row.thoughts[0] = event.text
        } else {
          indexes.set(id, session.messages.length)
          session.messages.push({ id, role: 'system', content: '', thoughts: [event.text], timestamp: Date.now() })
        }
        return
      }
      const thought = event.state === 'stop' ? event.text?.trim() : ''
      if (thought) span.thoughts.push(thought)
      return
    }

    if (parentToolUseId) {
      this.applyChildEvent(session, parentToolUseId, event)
      return
    }

    if (event.type === 'text_pending') {
      session.isStreamingText = true
      return
    }

    if (event.type === 'text_chunk') {
      this.appendAssistantText(sessionId, session, event.text)
      session.isStreamingText = event.streaming === true
      return
    }

    switch (event.type) {
      case 'model_routed':
        // Auto routes a first prompt, so the routed provider starts the thread.
        session.run.provider = event.provider
        session.threadProvider = event.provider
        applyRoutedModelConfig(session, event.modelConfig)
        session.currentActivity = event.usedFallback ? 'Starting general fallback model...' : 'Starting selected model...'
        break
      case 'session_init':
        session.run.provider = session.run.provider ?? this.deps.settings.activeAgent
        session.agentSessionId = event.sessionId
        session.handoffPending = false
        const taskSessionId = session.id ?? event.sessionId
        session.currentActivity = session.currentTurnStart === 'fresh'
          ? 'Connecting...'
          : 'Resuming...'
        session.sessionModel = event.model
        session.run.sessionSkills = event.skills
        if (event.handoffFrom) session.handoffFrom = event.handoffFrom
        if (session.forked) {
          session.forked = false
          session.forkExcludeLatestTurn = false
        }
        if (session.boundWorkId) {
          this.deps.worksStore.linkSession(session.boundWorkId, session.id)
        }
        // The task host owns the durable link, and only now is there a session
        // id to write into it — the execution host issues that, and on a
        // dispatch it is a different machine entirely. Keep the provisional
        // binding until the link is in the renderer store, so the sidebar never
        // projects this session as loose between the two states.
        const taskServerId = homeHost(session.run)
        const pendingTaskId = existingTaskId(session.task)
        if (
          pendingTaskId
          && session.currentTurnStart === 'fresh'
          && runHost(session.run) !== taskServerId
          && canDriveSession(runHost(session.run), session.id)
        ) {
          this.deps.issuesStore.get(pendingTaskId).trackSessionStart(taskSessionId, taskServerId)
          // On a dispatch this client is the only party that can name the
          // execution host, so it says so once and the task's host records the
          // session. The group path travels with it because the agent's own
          // checkout is a path on the borrowed machine.
          const branch = checkoutGit(session.run)?.branch
          void this.deps.issuesStore.get(pendingTaskId).linkSession(
            taskSessionId,
            {
              serverId: runHost(session.run),
              provider: session.run.provider ?? undefined,
              projectRoot: projectRoot(session.run),
            },
            taskServerId,
          ).then(() => branch
            ? serverConnections.apiFor(taskServerId).setSessionBranch(taskSessionId, branch)
            : undefined)
            .catch(() => null)
        }
        void this.deps.issuesStore.refreshSessionBinding(taskSessionId, taskServerId)
          .then((task) => {
            if (!task) return
            // The durable relationship is now authoritative. Keep its task id
            // on the mounted session so later prompts never look taskless while
            // the sidebar reconciles its session links.
            session.task = { kind: 'existing', issueId: task.id }
          })
          .catch(() => null)
        this.deps.onSessionInitialized?.(sessionId)
        break

      case 'tool_call': {
        session.currentActivity = ''
        // A watch that cannot resume replays the turn from its prompt over the
        // rows this client already applied: a call of this turn is the same
        // card, live again. Its result, if it has one, is replayed after it.
        // History never holds the running turn (docs/plans/running-turn-open.md).
        const loaded = event.toolId ? this.findToolMsgInTurn(session.messages, event.toolId) : undefined
        if (loaded) {
          loaded.toolStatus = 'running'
          loaded.toolCompletedAt = undefined
          if (event.toolInput) loaded.toolInput = event.toolInput
          break
        }
        const toolMessage: Message = {
          id: nextMsgId(),
          role: 'tool',
          content: '',
          toolName: event.toolName,
          toolId: event.toolId,
          toolInput: event.toolInput ?? '',
          toolStatus: 'running',
          subMessages: event.isSubagent ? [] : undefined,
          subagentType: event.subagentType,
          thinkingMs: this.takeThinkingMs(session),
          thoughts: this.takeThoughts(session),
          timestamp: Date.now(),
        }
        session.messages.push(toolMessage)
        this.deps.workStreamTracker.beginWorkStream(
          session,
          event.toolName,
          session.run.provider ?? this.deps.settings.activeAgent,
        )
        if (event.toolInput) this.deps.workStreamTracker.updateStreamingArtifact(session, event.toolName, event.toolInput, event.toolId)
        break
      }

      case 'tool_call_update': {
        for (let i = session.messages.length - 1; i >= 0; i--) {
          const m = session.messages[i]
          if (
            m.role === 'tool' &&
            m.toolStatus === 'running' &&
            m.toolId === event.toolId
          ) {
            if (event.toolInput !== undefined) {
              m.toolInput = event.toolInput
              this.deps.workStreamTracker.updateStreamingArtifact(session, m.toolName, event.toolInput, m.toolId)
            }
            if (event.toolImages) m.toolImages = event.toolImages
            if (event.toolAudio) m.toolAudio = event.toolAudio
            if (event.toolLeftOut) m.toolLeftOut = event.toolLeftOut
            break
          }
        }
        break
      }

      case 'tool_call_complete': {
        if (event.toolId && (event.outcome?.error || event.outcome?.declined
          || event.outcome?.status === 'failed' || event.outcome?.status === 'error')) {
          this.deps.workStreamTracker.failArtifact(session, event.toolId)
        }
        let completedFileMsg: Message | null = null
        for (let i = session.messages.length - 1; i >= 0; i--) {
          const m = session.messages[i]
          if (
            m.role === 'tool' &&
            m.toolStatus === 'running' &&
            m.toolId === event.toolId
          ) {
            // A main-thread tool's input arrives whole here (it streamed as deltas
            // the normalizer accumulated); set it before addChangedFilesFromMessage
            // parses it below.
            if (event.toolInput !== undefined) m.toolInput = event.toolInput
            // This marks the end of the *call*, which for a sub-agent is only the
            // moment its prompt finished streaming — the agent itself runs for
            // minutes yet. Its card settles on the agent's own result instead.
            // Claude ends the input stream before a file tool's result arrives.
            // Keep that call live so its new path appears beside the live verb.
            // A Solus integration tool stays live too: its live app card waits for the result.
            if (!m.subMessages && (
              !(['Read', 'NotebookRead', 'Edit', 'NotebookEdit', 'Write'].includes(m.toolName || '') || mcpAppLiveToolName(m.toolName)) ||
              event.outcome || event.completedAtMs !== undefined
            )) {
              m.toolStatus = 'completed'
              m.toolCompletedAt = Date.now()
            }
            if (m.toolName === 'Write' || m.toolName === 'Edit' || m.toolName === 'exec_command') {
              completedFileMsg = m
            }
            break
          }
        }
        if (completedFileMsg) {
          // Incremental union from just this message — the full rescan runs at
          // task_complete to reconcile. Avoids re-parsing every historical body.
          this.deps.addChangedFilesFromMessage(sessionId, completedFileMsg)
          this.deps.onTurnSettled(sessionId, checkoutPlace(session.run)?.path ?? null)
        }
        session.currentActivity = 'Thinking...'
        break
      }

      case 'assistant_message': {
        const lastUserIdx = findLastUserIndex(session.messages)
        let hasStreamedText = false
        // A turn that has shown no prose streamed none, whatever came before it.
        const isTurnsFirstProse = !!event.text && this.turnStarts.delete(sessionId)
        if (!isTurnsFirstProse && lastUserIdx >= 0) {
          for (let i = lastUserIdx + 1; i < session.messages.length; i++) {
            const m = session.messages[i]
            if (m.role === 'assistant' && !m.toolName) { hasStreamedText = true; break }
          }
        }

        if (!hasStreamedText && event.text) {
          session.messages.push({
            id: nextMsgId(),
            role: 'assistant' as const,
            content: event.text,
            thoughts: this.takeThoughts(session),
            timestamp: Date.now(),
          })
        }
        this.assistantMessageBoundaries.add(sessionId)
        break
      }

      // Window occupancy and cumulative spend arrive together or apart
      // depending on provider, so neither assignment may clobber the other.
      case 'usage':
        if (event.context) session.contextUsage = event.context
        if (event.run) session.runUsage = event.run
        break

      case 'session_changed_files_updated': {
        const prev = session.sessionChangedFiles.join('\n')
        const next = event.paths.join('\n')
        if (prev !== next) {
          session.sessionChangedFiles.splice(0, session.sessionChangedFiles.length, ...event.paths)
          this.deps.onTurnSettled(sessionId, checkoutPlace(session.run)?.path ?? null)
        }
        break
      }

      case 'progress': {
        const todos = event.todos.map((todo) => ({
          content: todo.content,
          status: normalizeTodoStatus(todo.status),
        }))
        session.progress = progressFromTodos(todos)
        break
      }

      // A sub-agent the SDK backgrounds reports its lifecycle out-of-band rather
      // than through its tool call, which already returned. These two events are
      // the only signal its card gets that the agent started and finished.
      case 'background_task_started': {
        if (event.toolUseId) {
          const msg = this.findToolMsg(session.messages, event.toolUseId)
          // Tag even a non-sub-agent task (backgrounded Bash): harmless, and it
          // keeps the settle lookup from depending on how the task was spawned.
          if (msg) msg.backgroundTaskId = event.taskId
        }
        // The host names the task for the background row; an older host does not.
        if (event.kind && !session.backgroundTasks?.some((task) => task.taskId === event.taskId)) {
          // Two statements: on a `$state` proxy, `??=` gives the plain array,
          // and a push to it never reaches the list the background row reads.
          session.backgroundTasks ??= []
          session.backgroundTasks.push({ taskId: event.taskId, kind: event.kind, ...(event.description && { description: event.description }) })
        }
        break
      }

      case 'background_work':
        session.backgroundWorkRunning = event.running
        if (!event.running && session.backgroundTasks?.length) session.backgroundTasks.length = 0
        break

      case 'background_task_progress': {
        const msg = this.findBackgroundTaskMsg(session, event.taskId, event.toolUseId)
        if (!msg) break
        msg.backgroundTaskId = event.taskId
        const progress = msg.backgroundTaskProgress ??= {}
        if (event.description !== undefined) progress.description = event.description
        if (event.toolUses !== undefined) progress.toolUses = event.toolUses
        if (event.totalTokens !== undefined) progress.totalTokens = event.totalTokens
        if (event.durationMs !== undefined) progress.durationMs = event.durationMs
        if (event.lastToolName !== undefined) progress.lastToolName = event.lastToolName
        break
      }

      case 'tool_progress':
        this.applyToolProgress(session, event)
        break

      case 'background_task_settled': {
        const taskIndex = session.backgroundTasks?.findIndex((task) => task.taskId === event.taskId) ?? -1
        if (taskIndex >= 0) session.backgroundTasks?.splice(taskIndex, 1)
        const msg = this.findBackgroundTaskMsg(session, event.taskId, event.toolUseId)
        if (!msg) break
        // Every tagged message records the settle, including a backgrounded Bash
        // whose tool_result landed at launch: this is the only signal it gets
        // that the work stopped, and without it the row waits forever.
        msg.backgroundTaskSettledAt = Date.now()
        // Only a card still awaiting its agent settles here; a blocking sub-agent
        // already settled on its own tool_result, which is the richer signal.
        if (msg.toolStatus === 'running') {
          msg.toolStatus = event.status === 'completed' ? 'completed' : 'error'
          msg.toolCompletedAt = msg.backgroundTaskSettledAt
        }
        break
      }

      case 'task_complete':
        this.finishProviderResultState(session)
        session.lastResult = {
          totalCostUsd: event.costUsd,
          durationMs: event.durationMs,
          numTurns: event.numTurns,
          sessionId: event.sessionId,
        }
        if (Object.keys(event.usage).length > 0) session.runUsage = event.usage
        if (event.result) {
          const lastUserIdx2 = findLastUserIndex(session.messages)
          let hasAnyText = false
          // A turn that has shown no prose answers with its result.
          const hasTurnShownProse = !this.turnStarts.delete(sessionId)
          if (hasTurnShownProse && lastUserIdx2 >= 0) {
            for (let i = lastUserIdx2 + 1; i < session.messages.length; i++) {
              const m = session.messages[i]
              if (m.role === 'assistant' && !m.toolName) { hasAnyText = true; break }
            }
          }
          if (!hasAnyText) {
            session.messages.push({
              id: nextMsgId(),
              role: 'assistant' as const,
              content: event.result,
              timestamp: Date.now(),
            })
          }
        }
        if (session.status !== 'interrupted') {
          if (event.permissionDenials && event.permissionDenials.length > 0) {
            session.permissionDenied = { tools: event.permissionDenials }
          } else {
            session.permissionDenied = null
          }
        }
        break

      case 'turn_started':
        this.turnStarts.add(sessionId)
        this.assistantMessageBoundaries.delete(sessionId)
        break

      case 'turn_settled':
        if (this.settledTurnIds.get(session) === event.turnId) break
        this.settledTurnIds.set(session, event.turnId)
        session.currentTurnStartedAt = null
        this.deps.onTurnSettled(sessionId, checkoutPlace(session.run)?.path ?? null)
        this.deps.refreshTurnSnapshots(sessionId)
        this.deps.workStreamTracker.sweep(session)
        if (event.outcome === 'completed' || event.outcome === 'failed') {
          this.markUnread(sessionId)
        }
        // A turn a queued prompt takes over settles while the session stays
        // running: the session is not finished, so it makes no sound.
        if (event.outcome === 'completed' && session.status === 'completed') {
          this.deps.playNotificationIfHidden(sessionId, 'turn_settled')
        }
        break

      case 'error':
        if (session.status === 'interrupted') break
        this.markUnread(sessionId)
        this.resetSessionRunState(session)
        this.deps.workStreamTracker.sweep(session)
        session.terminalFailure = {
          content: `Error: ${event.message}`,
          timestamp: Date.now(),
        }
        session.messages.push({
          id: nextMsgId(),
          role: 'system',
          ...session.terminalFailure,
        })
        if (event.kind === 'auth') this.deps.onLoginRefused?.(sessionId, session)
        break

      case 'session_dead':
        this.markUnread(sessionId)
        this.resetSessionRunState(session)
        this.deps.workStreamTracker.sweep(session)
        // The run watchdog is the only emitter today and it has no exit code to
        // report — the run was already gone when it looked. Saying "exit null"
        // named a code that never existed and hid the one fact there is: the
        // session has no agent behind it any more.
        session.terminalFailure = {
          content: event.exitCode === null
            ? 'Session stopped responding — no running agent was found for it. Send a message to start a new one.'
            : `Session ended unexpectedly (exit ${event.exitCode})`,
          timestamp: Date.now(),
        }
        session.messages.push({
          id: nextMsgId(),
          role: 'system',
          ...session.terminalFailure,
        })
        break

      case 'permission_request':
        session.permissionQueue.push(toPermissionRequest(event))
        this.deps.playNotificationIfHidden(sessionId, 'permission_request')
        break

      case 'question_request':
        if (!session.questionQueue.some((question) => question.questionId === event.questionId)) {
          if (event.responseMode === 'message') session.questionQueue.push(toQuestionRequest(event))
          else {
            const firstAsync = session.questionQueue.findIndex((question) => question.responseMode === 'message')
            session.questionQueue.splice(firstAsync === -1 ? session.questionQueue.length : firstAsync, 0, toQuestionRequest(event))
          }
        }
        this.deps.playNotificationIfHidden(sessionId, 'question_request')
        break

      case 'question_answered': {
        recordQuestionAnswer(session.messages, event.answer, event.timestamp)
        const index = session.questionQueue.findIndex((question) => question.questionId === event.answer.questionId)
        if (index !== -1) session.questionQueue.splice(index, 1)
        break
      }

      case 'pending_input_sync':
        this.deps.handlePendingInputSync(session, event.pendingInputEvents)
        break

      case 'permission_resolved': {
        const resolvedId = event.questionId
        // A conversation waiting on this card for a sign-in on another host comes back (docs/host-provider-sign-in.md).
        signInReturns.cardClosed(resolvedId)
        const permIdx = session.permissionQueue.findIndex((p) => p.questionId === resolvedId)
        if (event.expired) {
          // Nobody answered: the card stays, without its controls, to say why.
          expireRequest(session, resolvedId, event.expired)
          break
        }
        // A plan is never in the permission queue, so a queued request skips the walk.
        if (event.decision && permIdx === -1) this.applyPlanDecision(session, event)
        if (permIdx !== -1) session.permissionQueue.splice(permIdx, 1)
        const qIdx = session.questionQueue.findIndex((q) => q.questionId === resolvedId)
        if (qIdx !== -1) session.questionQueue.splice(qIdx, 1)
        break
      }

      case 'rate_limit':
        // The host owns the held/queued state. A client's preference applies to
        // its next dispatch, not to a run started by another client.
        if (event.status === 'allowed' || event.isUsingOverage || !event.info) break
        // Whose seat reached the limit rides on the card; the host names the turn's author.
        session.rateLimitInfo = event.turnAuthor ? { ...event.info, turnAuthor: event.turnAuthor } : event.info
        session.permissionQueue = []
        dropBlockingQuestions(session)
        break

      case 'plan': {
        if (session.status === 'interrupted') break
        if (!event.planContent?.trim()) break

        removeAssistantPlanDuplicate(session.messages, event.planContent)

        const toolUseId = event.planToolUseId || uuid()
        const cwd = runDirectoryName(session.run)
        const projectPath = encodePathAsFolder(cwd)
        const planId = this.deps.planStore.upsertFromStream({
          serverId: runHost(session.run),
          sessionId: session.id,
          planToolUseId: toolUseId,
          projectPath,
          cwd,
          content: event.planContent,
          filePath: event.planFilePath,
          questionId: event.questionId || undefined,
          options: event.options.length > 0 ? event.options : undefined,
          timestamp: Date.now(),
        })
        const existingMessage = session.messages.find((m) => m.role === 'plan' && m.planId === planId)
        if (!existingMessage) {
          session.messages.push({
            id: nextMsgId(),
            role: 'plan' as const,
            content: '',
            planToolUseId: toolUseId,
            planId,
            timestamp: Date.now(),
          })
        }
        this.deps.playNotificationIfHidden(sessionId, 'plan')
        break
      }

      case 'status_card':
        session.statusCard = mergeRemoteDispatchProgress(session.statusCard, event.card)
        this.noteWorktreeSetup(sessionId, event.card)
        break

      case 'session_workspace':
        this.applySessionWorkspace(session, event)
        break

      case 'session_folders':
        // One property changes: the tab state is never replaced.
        session.sessionFolders = event.folders
        break

      case 'session_codebase':
        this.applySessionCodebase(session, event.codebaseId)
        break

      case 'git_context': {
        // The checkout of a session folder is not where the run works: the run
        // location is the working place only. The host sends the session
        // folders before it sends a `git_context` for one of them.
        if (session.sessionFolders.some((folder) => sameHostPath(folder.path, event.cwd))) break
        // That order is not enough: a client that has not read the folders yet
        // takes a folder's checkout for the run's, and the run then works in
        // the folder (`workingPlace` follows `worktreePath`). A run that
        // already works in one repository moves to another only by a clone or
        // a new worktree that it asked for: the checkout of another repository
        // is a session folder's.
        const known = checkoutGit(session.run)
        if (known?.repoRoot && event.gitContext.repoRoot && !sameHostPath(known.repoRoot, event.gitContext.repoRoot)
          && !pendingClone(session.run) && !startsWorktree(session.run)) break
        // The host made the clone Send asked for: the run works in it from now on.
        const clonedPath = pendingClone(session.run) ? event.gitContext.worktreePath ?? event.gitContext.repoRoot : undefined
        if (clonedPath) session.run.location = landClone(session.run.location, clonedPath)
        // A worktree the host made is where the session works now, so it no
        // longer asks for one.
        const working = workingPlace(session.run)
        if (working) session.run.location = adoptGit(session.run.location, working, event.gitContext, event.gitContext.worktreePath ? null : undefined)
        // A dispatched host can create its worktree after session_init. Copy
        // that session-owned fact to the task host's session stub. This does
        // not write or recreate any task relationship.
        if (session.agentSessionId && event.gitContext.branch) {
          const taskSessionId = session.id
          const taskServerId = homeHost(session.run)
          // Only a driver of the session copies it; the host refuses a viewer.
          if (
            taskServerId
            && taskSessionId
            && canDriveSession(runHost(session.run), session.id)
          ) {
            void serverConnections.apiFor(taskServerId)
              .setSessionBranch(taskSessionId, event.gitContext.branch)
              .then(() => this.deps.issuesStore.refreshSessionBinding(taskSessionId, taskServerId))
              .catch(() => null)
          }
        }
        break
      }

      case 'git_status':
        // Pushed live from the main-process git watcher — lands in the same
        // store the environment views already read by cwd.
        this.deps.setGitStatus(runHost(session.run), event.cwd, event.state)
        break

      case 'user_message': {
        // An agent's report is turn input for the model, never a bubble. The
        // agent-conversation card carries the reply via its `settled` update,
        // and a row names its sessions at the top of the reply it wakes.
        if (event.via === 'session-report') {
          const id = event.clientPromptId ?? nextMsgId()
          if (session.messages.some((message) => message.id === id)) break
          const relay = this.agentConversations.relayRow(session, event.text, id, Date.now())
          if (relay) session.messages.push(relay)
          break
        }
        // The accepted-answer event owns the visible async Q&A receipt.
        if (event.via === 'question-answer') break
        // The provider persists an interrupt as a user turn so its transcript
        // remains well-formed. The renderer has already inserted the divider
        // optimistically on Ctrl-C, so only retain a provider notice when it
        // is not confirming the divider already at the transcript tail.
        if (isAgentNotice(event.text)) {
          const lastMessage = session.messages[session.messages.length - 1]
          if (!lastMessage || !isAgentNotice(lastMessage.content)) {
            session.messages.push({
              id: event.clientPromptId ?? nextMsgId(),
              role: 'system',
              content: event.text,
              timestamp: Date.now(),
            })
          }
          break
        }
        const outbound = this.takeOutboundPrompt(session, event.clientPromptId)
        // The host confirms delivery even when this client already inserted
        // the message. Replayed confirmations must not add a second turn.
        if (event.clientPromptId && session.messages.some((message) => message.clientPromptId === event.clientPromptId)) break
        if (event.delivery === 'steer') {
          session.currentTurnStart = 'steer'
          session.currentActivity = 'Steering...'
        }
        // A real user turn starts a new attempt, including provider-originated
        // prompts such as in-thread automations that have no optimistic bubble.
        session.currentTurnStartedAt ??= Date.now()
        session.terminalFailure = null
        this.agentConversations.closeTurn(session)
        const message: Message = {
          id: event.clientPromptId ?? nextMsgId(),
          role: 'user',
          content: event.text,
          timestamp: Date.now(),
          clientPromptId: event.clientPromptId,
          delivery: event.delivery,
        }
        // A prompt the limit held states its wait once it lands, so the bubble
        // that was dashed a moment ago closes the loop instead of vanishing.
        if (outbound?.reason === 'rate_limit' && outbound.enqueuedAt) {
          message.queuedWaitMs = Date.now() - outbound.enqueuedAt
        }
        // A prompt this client did not compose names its files beside the
        // text (`attachedFilePaths`), or, from another agent's send_session,
        // as the composer's `[Attached file: …]` lines in the text.
        const attached = outbound ? null : splitSentAttachments(event.text, runHost(session.run))
        const namedFiles = outbound ? [] : (event.attachedFilePaths ?? []).map((path, index) => attachedFile(path, index, runHost(session.run)))
        if (attached?.attachments.length) message.content = attached.text
        if (outbound?.attachments?.length) {
          message.attachments = outbound.attachments
        } else if (namedFiles.length || attached?.attachments.length || event.imageAttachmentRefs?.length || event.imageAttachments?.length) {
          message.attachments = [
            ...namedFiles,
            ...(attached?.attachments ?? []),
            ...(imageRefAttachments(event.imageAttachmentRefs) ?? []),
            ...(event.imageAttachments ?? []).map((image) => ({
              name: '',
              dataUrl: image.dataUrl,
              mimeType: image.mimeType,
              type: 'image' as const,
            })),
          ]
        }
        if (outbound?.planRefs?.length) message.planRefs = outbound.planRefs
        if (outbound?.workRefs?.length) message.workRefs = outbound.workRefs
        if (outbound?.sessionRefs?.length) message.sessionRefs = outbound.sessionRefs
        if (event.via) message.via = event.via
        if (event.sender) message.sender = event.sender
        // The host names the author; the bubble shows it when it is someone else.
        if (event.author) message.author = event.author
        if (event.suggestedBy) message.suggestedBy = event.suggestedBy
        session.messages.push(message)
        break
      }

      case 'session_queue':
        session.queueHeld = event.held
        session.queueVersion = (session.queueVersion ?? 0) + 1
        reconcileQueuedPromptsForSession(session, event.entries)
        break
      case 'prompt_queued': {
        // A queued session report is invisible plumbing — no outbound chip.
        if (event.via === 'session-report') break
        // The accepted-answer event owns the visible async Q&A receipt.
        if (event.via === 'question-answer') break
        const existing = event.clientPromptId
          ? session.outboundPrompts.find((prompt) => prompt.clientPromptId === event.clientPromptId)
          : session.outboundPrompts.find((prompt) => prompt.queueId === event.queueId)
        if (existing) {
          existing.queueId = event.queueId
          existing.state = 'queued'
          existing.enqueuedAt = event.enqueuedAt
          existing.reason = event.reason ?? 'busy'
          existing.releaseAt = event.releaseAt
          existing.rateLimitType = event.rateLimitType
          existing.images = event.images
          if (event.author) existing.author = event.author
          if (event.suggestedBy) existing.suggestedBy = event.suggestedBy
          // Only for a client that did not queue this prompt: the sender's own
          // attachments already carry its local browsers.
          if (!existing.attachments) existing.attachments = imageRefAttachments(event.imageRefs)
        } else {
          session.outboundPrompts.push({
            clientPromptId: event.clientPromptId ?? `queued:${event.queueId}`,
            queueId: event.queueId,
            text: event.text,
            state: 'queued',
            enqueuedAt: event.enqueuedAt,
            reason: event.reason ?? 'busy',
            releaseAt: event.releaseAt,
            rateLimitType: event.rateLimitType,
            images: event.images,
            attachments: imageRefAttachments(event.imageRefs),
            // The host names who is waiting, so the queue reads as a roster.
            author: event.author,
            suggestedBy: event.suggestedBy,
          })
        }
        break
      }

      case 'prompt_dequeued': {
        const idx = session.outboundPrompts.findIndex((prompt) => prompt.queueId === event.queueId)
        if (idx === -1) break
        session.outboundPrompts.splice(idx, 1)
        break
      }

      case 'prompt_queue_updated': {
        const prompt = session.outboundPrompts.find((outbound) => outbound.queueId === event.queueId)
        if (!prompt) break
        prompt.text = event.text
        break
      }

      case 'rate_limit_resolved':
        session.rateLimitInfo = null
        break

      case 'activity':
        if (event.activity.kind === 'agent_switched' && !this.hasActivity(session, event.activity.id)) {
          this.followHandoff(session, event.activity)
        }
        this.appendActivity(session, event.activity)
        break

      case 'goal_updated': {
        const isNewGoal = this.deps.applyGoalUpdated
          ? this.deps.applyGoalUpdated(sessionId, event.goal)
          : !session.goal
        if (!this.deps.applyGoalUpdated) session.goal = event.goal
        if (isNewGoal) this.deps.onGoalDefined?.(sessionId)
        break
      }

      case 'goal_cleared':
        if (this.deps.applyGoalCleared) {
          this.deps.applyGoalCleared(sessionId, event.threadId)
        } else if (!session.agentSessionId || event.threadId === session.agentSessionId) {
          session.goal = null
        }
        break

      case 'plan_rejected': {
        const planMsg = session.messages.find(
          (m) => m.role === 'plan' && m.planToolUseId === event.planToolUseId,
        )
        if (planMsg?.planId) {
          const plan = this.deps.planStore.plans[planMsg.planId]
          if (plan && plan.status === 'pending') {
            this.deps.planStore.setStatus(planMsg.planId, 'rejected')
          }
        }
        break
      }

      case 'permission_mode_changed':
        session.run.permissionMode = event.permissionMode
        break

      case 'status_change':
        session.status = event.status
        if (event.status === 'connecting' || event.status === 'running') {
          // Remote/provider-originated turns may announce their status before
          // their user_message arrives. Start the visible clock at that first
          // evidence of work instead of leaving the sidebar margin blank.
          session.currentTurnStartedAt ??= Date.now()
          // A new turn: cards closed before it have said why; they leave.
          dropExpiredRequests(session)
        } else if (event.status === 'idle') {
          session.currentTurnStartedAt = null
        }
        // The status card tracks the pre-run setup, which only runs while
        // 'connecting'. When the run starts, a card the host reported on settles:
        // it stays, folded, with its times and any warning, until the next send
        // clears it. The client's guess at Send, which the host never confirmed,
        // goes. Any other status stopped the setup; a failed card stays for its error.
        if (event.status !== 'connecting' && session.statusCard && session.statusCard.status !== 'error') {
          const started = event.status === 'running' || event.status === 'idle' || event.status === 'completed'
          session.statusCard = started && session.statusCard.status === 'active' && hostReportedSetup(session.statusCard)
            ? settleSetupCard(session.statusCard, event.status)
            : started && session.statusCard.status === 'done' ? session.statusCard : null
        }
        if (event.status === 'interrupted') {
          // Stop keeps the host's queue (plan 004 D12): held prompts leave only on
          // `prompt_dequeued`. Who stopped it arrives as a `stopped` activity.
          this.deps.closePlanModal()
          this.settleInterruptedTools(session)
        }
        if (event.status === 'idle') {
          session.isStreamingText = false
          session.permissionQueue = []
          dropBlockingQuestions(session)
          session.permissionDenied = null
        }
        break

      case 'work_created': {
        this.deps.workStreamTracker.finalizeWork(session, event)
        this.deps.worksStore.linkSessionLocal(event.workId, session.id)
        this.deps.playNotificationIfHidden(sessionId, 'work_created')
        break
      }

      case 'work_updated': {
        void this.deps.worksStore.applyRemoteUpdate(event.workId, event.title, event.content, event.updatedAt, agentWorkHost(event.organizationId, runHost(session.run)))
        this.deps.workStreamTracker.updateWork(session, event)
        break
      }

      case 'artifact_created': {
        this.deps.workStreamTracker.finalizeArtifact(session, event)
        if (event.workId) this.deps.worksStore.linkSessionLocal(event.workId, session.id)
        this.deps.playNotificationIfHidden(sessionId, 'artifact_created')
        break
      }

      case 'automation_saved': {
        session.messages.push({
          id: nextMsgId(),
          role: 'assistant',
          content: '',
          automationRef: {
            automationId: event.automationId,
            name: event.name,
            trigger: event.trigger,
            enabled: event.enabled,
          },
          timestamp: Date.now(),
        })
        // Keep the automations page/list in sync if it's open elsewhere.
        void this.deps.automationsStore.loadAll()
        this.deps.playNotificationIfHidden(sessionId, 'automation_saved')
        break
      }

      case 'task_created': {
        session.messages.push({
          id: nextMsgId(),
          role: 'assistant',
          content: '',
          taskRef: {
            issueId: event.issueId,
            title: event.title,
            url: event.url,
          },
          timestamp: Date.now(),
        })
        this.deps.playNotificationIfHidden(sessionId, 'task_created')
        break
      }

      case 'browser_snapshot_captured': {
        // A capture is a thing the agent saw, so it belongs in the transcript at
        // the moment it looked — not folded into whatever it says afterwards.
        session.messages.push({
          id: nextMsgId(),
          role: 'assistant',
          content: '',
          browserSnapshot: event.snapshot,
          timestamp: Date.now(),
        })
        break
      }

      case 'browser_recording_captured': {
        // The same rule as a capture: the user sees the recording when it
        // stops, whatever the agent writes afterwards.
        session.messages.push({
          id: nextMsgId(),
          role: 'assistant',
          content: '',
          browserRecording: event.recording,
          timestamp: Date.now(),
        })
        break
      }

      case 'agent_conversation_update': {
        const { newCard, needsAttention } = this.agentConversations.apply(session, event.update)
        // A session told the person what it did: news the person may not be looking at.
        if (event.update.phase === 'settled' && event.update.updateLine) this.markUnread(sessionId)
        // An update that ended a waiting call gets its row here: no prompt will carry it.
        const waited = this.agentConversations.waitedRelayRow(session, event.update, Date.now())
        if (waited) session.messages.push(waited)
        if (newCard) this.deps.playNotificationIfHidden(sessionId, 'agent_conversation_new_card')
        else if (needsAttention) this.deps.playNotificationIfHidden(sessionId, 'agent_conversation_needs_attention')
        break
      }
    }

    this.deps.log(event.type, session)
  }

  /**
   * End the session's run and clear the live state that belongs to it.
   *
   * `notice` writes the stop into the transcript, which is what makes the turn
   * read as "you cut this short". Pass false when the run ended because the
   * thread moved on rather than because the reader stopped it — accepting a plan
   * hands the work to the implementation session and says so with its own
   * divider, so a stop notice there would report an event that never happened.
   */
  interruptSession(sessionId: string, opts: { notice?: boolean } = {}): void {
    const { notice = true } = opts
    const session = this.deps.sessions.byId[sessionId]
    if (!session) return
    this.deps.workStreamTracker.sweep(session)
    session.status = 'interrupted'
    // Setup cards represent live work, not transcript history. Remove one
    // optimistically so Ctrl-C never leaves a stale setup step on screen while
    // the stop RPC cancels any pre-session work still in flight.
    session.statusCard = null
    this.resetSessionRunState(session)
    const lastMessage = session.messages[session.messages.length - 1]
    if (notice && (!lastMessage || !isAgentNotice(lastMessage.content))) {
      session.messages.push({
        id: nextMsgId(),
        role: 'system',
        content: AGENT_INTERRUPT_NOTICE,
        timestamp: Date.now(),
      })
    }
    this.deps.closePlanModal()
    this.deps.log('interrupt', session)
  }

  handleError(sessionId: string, error: EnrichedError): void {
    const session = this.deps.sessions.byId[sessionId]
    if (!session) return
    if (session.status === 'interrupted') return

    const lastMsg = session.messages[session.messages.length - 1]
    const alreadyHasError = lastMsg?.role === 'system' && lastMsg.content.startsWith('Error:')

    // Status can arrive before the rate-limit details on the dispatch error
    // path. Preserve the host's parked state regardless of this client's settings.
    const keepRateLimited = session.status === 'rate_limited'
    if (!keepRateLimited) session.status = 'failed'
    this.resetSessionRunState(session)
    if (keepRateLimited) {
      this.deps.log('rate_limit_error_suppressed', session)
      return
    }
    this.markUnread(sessionId)
    if (!alreadyHasError) {
      session.terminalFailure = {
        content: `Error: ${error.message}${error.stderrTail.length > 0 ? '\n\n' + error.stderrTail.slice(-5).join('\n') : ''}`,
        timestamp: Date.now(),
      }
      session.messages.push({
        id: nextMsgId(),
        role: 'system' as const,
        ...session.terminalFailure,
      })
    } else if (lastMsg) {
      session.terminalFailure = {
        content: lastMsg.content,
        timestamp: lastMsg.timestamp,
      }
    }
    this.deps.log('error', session)
  }

  /** Newest-first scan for a tool message by its tool_use id. */
  private findToolMsg(list: Message[], toolId: string): Message | undefined {
    for (let i = list.length - 1; i >= 0; i--) {
      const m = list[i]
      if (m.role === 'tool' && m.toolId === toolId) return m
    }
    return undefined
  }

  /** A tool message of the open turn: after the prompt that started it. A steer joins that turn. */
  private findToolMsgInTurn(list: Message[], toolId: string): Message | undefined {
    for (let i = list.length - 1; i >= 0; i--) {
      const m = list[i]
      if (m.role === 'user' && m.delivery !== 'steer') return undefined
      if (m.role === 'tool' && m.toolId === toolId) return m
    }
    return undefined
  }

  /** A running MCP call's own progress (docs/plans/mcp-first-class.md §5), on its card in place. */
  private applyToolProgress(session: Session, event: Extract<WireNormalizedEvent, { type: 'tool_progress' }>): void {
    // The id is the call's own: its card may sit inside a sub-agent's transcript.
    const msg = this.findToolMsg(session.messages, event.toolUseId) ?? this.findNestedToolMsg(session.messages, event.toolUseId)
    // A card whose result landed is done; a late event must not reopen it.
    if (!msg || msg.contentBytes !== undefined) return
    // Claude settles a card when the call's input ends, before the call runs; progress says it still runs.
    if (msg.toolStatus !== 'running') {
      msg.toolStatus = 'running'
      msg.toolCompletedAt = undefined
    }
    const progress: ToolProgress = { progress: event.progress }
    if (event.total !== undefined) progress.total = event.total
    if (event.message !== undefined) progress.message = event.message
    msg.toolProgress = progress
  }

  /** A tool call inside a sub-agent's transcript, newest first. */
  private findNestedToolMsg(list: Message[], toolId: string): Message | undefined {
    for (let i = list.length - 1; i >= 0; i--) {
      const nested = list[i].subMessages
      const found = nested ? this.findToolMsg(nested, toolId) : undefined
      if (found) return found
    }
    return undefined
  }

  /**
   * Land a tool_result on its tool message. The parent Agent tool's result
   * is a separate subagent_report event. This path only records the bounded
   * status metadata for ordinary main-thread and nested tool calls.
   */
  private applyToolResult(session: Session, event: Extract<WireNormalizedEvent, { type: 'tool_result' }>): void {
    const parent = event.parentToolUseId ? this.findToolMsg(session.messages, event.parentToolUseId) : undefined
    const list = parent?.subMessages ?? session.messages
    const target = this.findToolMsg(list, event.toolUseId)
    if (!target) return
    target.errorHead = event.errorHead
    target.contentBytes = event.contentBytes
    // Progress is live: the settled row shows the outcome, not the last number.
    if (target.toolProgress) target.toolProgress = undefined
    if (event.toolImages) target.toolImages = event.toolImages
    if (event.toolAudio) target.toolAudio = event.toolAudio
    if (event.toolLeftOut) target.toolLeftOut = event.toolLeftOut
    if (event.secretOutcomes) target.secretOutcomes = event.secretOutcomes
    target.toolStatus = event.status === 'error' ? 'error' : 'completed'
    if (event.status === 'error' && !event.parentToolUseId) {
      this.deps.workStreamTracker.failArtifact(session, event.toolUseId)
    }
    target.toolCompletedAt = Date.now()
    if (!event.parentToolUseId) session.currentActivity = 'Thinking...'
  }

  private applySubagentReport(session: Session, event: Extract<WireNormalizedEvent, { type: 'subagent_report' }>): void {
    const target = this.findToolMsg(session.messages, event.toolUseId)
    if (!target) return
    target.report = event.text
    target.toolStatus = event.isError ? 'error' : 'completed'
    target.toolCompletedAt = Date.now()
    session.currentActivity = 'Thinking...'
  }

  /**
   * Stop cancels the provider query, which ends every tool and sub-agent it
   * started, blocking or backgrounded. The provider sends no result for them
   * after that (Codex drops every event once its turn is interrupted), so their
   * cards settle here; a sub-agent card gets the word a reload of a stopped
   * child shows.
   */
  private settleInterruptedTools(session: Session): void {
    const now = Date.now()
    for (const message of session.messages) {
      if (message.role !== 'tool' || message.toolStatus !== 'running') continue
      message.toolStatus = 'error'
      if (message.subMessages) message.report ??= 'Interrupted'
      message.toolCompletedAt = now
      if (!message.subMessages) continue
      for (const child of message.subMessages) {
        if (child.role === 'tool' && child.toolStatus === 'running') child.toolStatus = 'error'
      }
    }
  }

  /**
   * Settle the sub-agent card for a background task. Only task_started carries the
   * spawning `tool_use_id`, so the card is tagged with its task id then and found
   * by that here — task_updated reports the outcome with no tool_use_id at all.
   */
  private findBackgroundTaskMsg(session: Session, taskId: string, toolUseId?: string): Message | undefined {
    if (toolUseId) {
      const byTool = this.findToolMsg(session.messages, toolUseId)
      if (byTool) return byTool
    }
    for (let i = session.messages.length - 1; i >= 0; i--) {
      const m = session.messages[i]
      if (m.role === 'tool' && m.backgroundTaskId === taskId) return m
    }
    return undefined
  }

  /**
   * Apply a sub-agent event to its parent tool's nested transcript, mirroring the
   * main-thread push/update/complete/text logic but scoped to `subMessages`.
   */
  private applyChildEvent(session: Session, parentToolUseId: string, event: WireNormalizedEvent): void {
    const parent = this.findToolMsg(session.messages, parentToolUseId)
    if (!parent) return
    if (!parent.subMessages) parent.subMessages = []
    const subs = parent.subMessages

    switch (event.type) {
      case 'text_chunk': {
        if (!event.text) break
        const lastSub = subs[subs.length - 1]
        if (lastSub?.role === 'assistant' && !lastSub.toolName && lastSub.isStreaming) {
          lastSub.content += event.text
        } else {
          subs.push({
            id: nextMsgId(),
            role: 'assistant',
            content: event.text,
            isStreaming: true,
            timestamp: Date.now(),
          })
        }
        break
      }

      case 'tool_call':
        // Sub-agent tool calls are synthesized from assembled assistant messages,
        // which can be re-delivered (resume/replay); skip if we already have it.
        if (event.toolId && subs.some((m) => m.role === 'tool' && m.toolId === event.toolId)) break
        subs.push({
          id: nextMsgId(),
          role: 'tool',
          content: '',
          toolName: event.toolName,
          toolId: event.toolId,
          toolInput: event.toolInput ?? '',
          toolStatus: 'running',
          timestamp: Date.now(),
        })
        break

      case 'tool_call_update':
        for (let i = subs.length - 1; i >= 0; i--) {
          const m = subs[i]
          if (
            m.role === 'tool' &&
            m.toolStatus === 'running' &&
            m.toolId === event.toolId
          ) {
            if (event.toolInput !== undefined) m.toolInput = event.toolInput
            break
          }
        }
        break

      // The sub-agent's own plan, kept on its card. Each write replaces the whole
      // list, spliced in place so the card re-reads without invalidating the
      // parent message's other derivations.
      case 'progress': {
        const todos = event.todos.map((todo) => ({
          content: todo.content,
          status: normalizeTodoStatus(todo.status),
        }))
        if (parent.subTodos) parent.subTodos.splice(0, parent.subTodos.length, ...todos)
        else parent.subTodos = todos
        break
      }

      case 'tool_call_complete':
        for (let i = subs.length - 1; i >= 0; i--) {
          const m = subs[i]
          if (
            m.role === 'tool' &&
            m.toolStatus === 'running' &&
            m.toolId === event.toolId
          ) {
            if (event.toolInput !== undefined) m.toolInput = event.toolInput
            m.toolStatus = 'completed'
            break
          }
        }
        break

      case 'assistant_message': {
        // Live sub-agent text streams first, then the assembled assistant_message
        // replaces that block authoritatively. Replay only delivers assembled
        // messages, so dedupe exact re-deliveries while preserving distinct blocks.
        if (!event.text) break
        const text = event.text
        const lastSub = subs[subs.length - 1]
        if (lastSub?.role === 'assistant' && !lastSub.toolName && lastSub.isStreaming) {
          lastSub.content = text
          delete lastSub.isStreaming
        } else if (!(lastSub?.role === 'assistant' && !lastSub.toolName && lastSub.content === text)) {
          subs.push({ id: nextMsgId(), role: 'assistant', content: text, timestamp: Date.now() })
        }
        if (event.isFinal) {
          parent.toolStatus = 'completed'
          parent.toolCompletedAt = Date.now()
        }
        break
      }
    }
  }

  private appendAssistantText(sessionId: string, session: Session, text: string): void {
    if (!text) return
    const startsTurn = this.turnStarts.delete(sessionId)
    const startsNewAssistantMessage = this.assistantMessageBoundaries.delete(sessionId)
    const lastMessage = session.messages[session.messages.length - 1]
    const separator = startsNewAssistantMessage &&
      lastMessage?.role === 'assistant' &&
      !lastMessage.toolName &&
      !lastMessage.artifact &&
      !lastMessage.workRef &&
      !lastMessage.automationRef &&
      !lastMessage.agentConversationRef
      ? '\n\n'
      : ''
    const nextText = separator + text
    // A thought between two prose blocks starts a new message, so it renders
    // where it happened — and the transcript reloads the same way.
    if (
      !startsTurn &&
      !this.hasPendingThoughts(session) &&
      lastMessage?.role === 'assistant' &&
      !lastMessage.toolName &&
      !lastMessage.artifact &&
      !lastMessage.workRef &&
      !lastMessage.automationRef &&
      !lastMessage.agentConversationRef
    ) {
      lastMessage.content += nextText
    } else {
      session.messages.push({
        id: nextMsgId(),
        role: 'assistant' as const,
        content: text,
        thoughts: this.takeThoughts(session),
        timestamp: Date.now(),
      })
    }
  }

  /** Close provider-result streaming without claiming that the whole Solus turn
   *  has settled. Background work can continue after `task_complete`, so the
   *  elapsed turn clock stays live until `turn_settled`. */
  private finishProviderResultState(session: Session): void {
    session.currentActivity = ''
    this.dropRunningCompaction(session)
    session.currentTurnStart = null
    session.isStreamingText = false
    // Empty in place, and only when non-empty: swapping the array reference
    // invalidates every $derived reading the queue; a no-op turn end writes nothing.
    if (session.permissionQueue.length) session.permissionQueue.splice(0, session.permissionQueue.length)
    dropBlockingQuestions(session)
    session.permissionDenied = null
    // Thinking that never reached a message has nowhere to be printed; drop it
    // at the turn boundary so it can't attach to the next turn's first message.
    const span = this.thinkingSpans.get(session)
    if (span) {
      span.startedAt = undefined
      span.pendingMs = 0
      span.thoughts = []
    }
  }

  resetSessionRunState(session: Session): void {
    this.finishProviderResultState(session)
    session.currentTurnStartedAt = null
    // A run that failed or died has no setup still going on. A setup card that
    // did not fail would otherwise spin at its last step for good; the failure
    // row says what went wrong.
    if (session.statusCard?.status !== 'error') session.statusCard = null
  }

  private takeOutboundPrompt(session: Session, clientPromptId?: string) {
    if (!clientPromptId) return undefined
    const index = session.outboundPrompts.findIndex((prompt) => prompt.clientPromptId === clientPromptId)
    if (index === -1) return undefined
    const [prompt] = session.outboundPrompts.splice(index, 1)
    return prompt
  }
}
