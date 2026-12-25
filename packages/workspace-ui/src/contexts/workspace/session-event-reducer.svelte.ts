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
import { AGENT_INTERRUPT_NOTICE, followThreadProvider, findLastUserIndex, isAgentNotice, normalizeTodoStatus, nextMsgId, imageRefAttachments, inlineImageAttachments, attachedFile, splitSentAttachments, progressFromTodos, removeAssistantPlanDuplicate, toPermissionRequest, toQuestionRequest, expireRequest, dropExpiredRequests, dropBlockingQuestions } from './session.utils'
import { mergeRemoteDispatchProgress } from '../../lib/remote-dispatch-card'
import { hostReportedSetup, isWorktreeSetupCard, settleSetupCard } from '@solus/contracts/setup-card'
import { serverConnections } from '@solus/client-core/server-connections'
import type { UserId } from '@solus/contracts/user'
import type { Activity } from '@solus/contracts/activity'
import { showsActivity } from '../../components/activity/lib/activity-line'
import { restoredModelConfig } from './model-options'
import { foldWorktreeOfferDecision } from '../../components/conversation/lib/worktree-offer'
import { signInReturns } from '../../components/connections/sign-in-return.svelte'
import { canDriveSession } from '../sharing/resource-roles'
import { folderLocation, adoptGit, checkoutGit, checkoutPlace, chooseProject, homeHost, runDirectoryName, landClone, pendingClone, projectRoot, runHost, startsWorktree, workingPlace } from './run-location'
import { mcpAppLiveToolName } from '@solus/contracts/mcp-apps'

type ThinkingSpan = { startedAt?: number; pendingMs: number; thoughts: string[] }

function assistantById(messages: Message[], messageId: string): Message | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]
    if (message.role === 'user' && message.delivery !== 'steer') break
    if (message.role === 'assistant' && message.id === messageId) return message
  }
  return undefined
}

export interface SessionEventReducerDeps {
  registry: TabRegistry
  sessions: SessionRecords
  settings: SettingsContext
  planStore: PlanStore
  worksStore: WorksStore
  issuesStore: IssuesStore
  automationsStore: AutomationsStore
  workStreamTracker: WorkStreamTracker
  addChangedFilesFromMessage(sessionId: string, message: Message): void
  onReplySettled?(sessionId: string, message: Message): void
  refreshTurnSnapshots(sessionId: string): void
  setGitStatus(serverId: string, cwd: string, status: GitState | null): void
  onWorktreeSetupDone?(sessionId: string): void
  onSessionProject?(sessionId: string): void
  closePlanModal(): void
  onTurnSettled(sessionId: string, cwd: string | null): void
  onGoalDefined?(sessionId: string): void
  applyGoalUpdated?(sessionId: string, goal: ThreadGoal): boolean
  applyGoalCleared?(sessionId: string, threadId: string): void
  onSessionInitialized?(sessionId: string): void
  onLoginRefused?(sessionId: string, session: Session): void
  handlePendingInputSync(session: Session, events: Extract<WireNormalizedEvent, { type: 'pending_input_sync' }>['pendingInputEvents']): void
  currentUserId?(serverId: string): UserId | null
  log(eventType: string, session: Session): void
}

export class SessionEventReducer {
  private assistantMessageBoundaries = new Set<string>()
  private turnStarts = new Set<string>()
  private thoughtIndexes = new WeakMap<Session, Map<string, number>>()
  private thinkingSpans = new WeakMap<Session, ThinkingSpan>()
  private runningCompactions = new WeakMap<Session, Message>()
  private settledTurnIds = new WeakMap<Session, string>()
  private agentConversations = new AgentConversationCards()

  private heldEvents = new Map<string, { serverId: string; events: Array<{ event: WireNormalizedEvent; cursor?: string }> }>()
  private appliedCursors = new Map<string, string>()

  constructor(private deps: SessionEventReducerDeps) {}

  private settleReply(sessionId: string, session: Session): void {
    for (let i = session.messages.length - 1; i >= 0; i--) {
      const message = session.messages[i]
      if (message.role === 'user') return
      if (message.role === 'assistant' && !message.toolName && message.content) {
        this.deps.onReplySettled?.(sessionId, message)
        return
      }
    }
  }

  holdEvents(sessionId: string, serverId: string): void {
    this.heldEvents.set(sessionId, { serverId, events: [] })
  }

  heldHostOf(sessionId: string): string | undefined {
    return this.heldEvents.get(sessionId)?.serverId
  }

  dropHeldEvents(sessionId: string): void {
    const held = this.heldEvents.get(sessionId)
    if (held) held.events = []
  }

  releaseEvents(sessionId: string): void {
    const held = this.heldEvents.get(sessionId)
    this.heldEvents.delete(sessionId)
    for (const { event, cursor } of held?.events ?? []) this.apply(sessionId, event, cursor)
  }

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

  private appendActivity(session: Session, activity: Activity): void {
    if (activity.kind === 'worktree_offer_decided') {
      foldWorktreeOfferDecision(session.messages, activity)
      return
    }
    if (!showsActivity(activity, this.reader(session))) return
    if (this.hasActivity(session, activity.id)) return
    if (session.historyTruncated && activity.at < (session.messages[0]?.timestamp ?? -Infinity)) return
    const message = activityMessage(activity, `activity:${activity.id}`, activity.at)
    const last = session.messages.length - 1
    const precedesPrompt = activity.kind === 'forked' || activity.kind === 'agent_switched' || activity.kind === 'codebase_formed' || activity.kind === 'moved_to_folder'
    if (precedesPrompt && session.messages[last]?.role === 'user') session.messages.splice(last, 0, message)
    else session.messages.push(message)
  }

  private hasActivity(session: Session, activityId: string): boolean {
    for (let index = session.messages.length - 1; index >= 0; index--) {
      if (session.messages[index].activity?.id === activityId) return true
    }
    return false
  }

  private followHandoff(session: Session, activity: Extract<Activity, { kind: 'agent_switched' }>): void {
    if (!followThreadProvider(session, activity.provider)) return
    const modelId = activity.model ?? null
    session.run.modelConfig = restoredModelConfig(activity.provider, modelId,
      modelId ? this.deps.settings.modelOptionsByProvider[activity.provider]?.[modelId] : undefined)
    session.sessionModel = null
  }

  private startCompactionDivider(session: Session, event: Extract<WireNormalizedEvent, { type: 'context_compaction' }>): void {
    if (this.runningCompactions.has(session)) return
    session.messages.push({ id: nextMsgId(), role: 'system', content: '', timestamp: event.startedAtMs ?? Date.now(), compaction: { isRunning: true } })
    this.runningCompactions.set(session, session.messages.at(-1)!)
  }

  private dropRunningCompaction(session: Session): void {
    const running = this.runningCompactions.get(session)
    if (!running) return
    this.runningCompactions.delete(session)
    const index = session.messages.lastIndexOf(running)
    if (index !== -1) session.messages.splice(index, 1)
  }

  private finishCompactionDivider(session: Session, event: Extract<WireNormalizedEvent, { type: 'context_compaction' }>): void {
    const compaction: ContextCompaction = {}
    if (event.trigger) compaction.trigger = event.trigger
    if (event.preTokens !== undefined) compaction.preTokens = event.preTokens
    if (event.postTokens !== undefined) compaction.postTokens = event.postTokens
    const running = this.runningCompactions.get(session)
    this.runningCompactions.delete(session)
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

  applySessionProject(session: Session, projectId: string): void {
    session.run.location = chooseProject(session.run.location, projectId)
    this.deps.onSessionProject?.(session.id)
  }

  applySessionWorkspace(session: Session, workspace: { cwd: string; projectRoot: string | null }): void {
    if (workingPlace(session.run)?.path === workspace.cwd) return
    const serverId = runHost(session.run)
    session.run.location = folderLocation({ serverId, path: workspace.cwd }, {
      project: workspace.projectRoot ? { serverId, path: workspace.projectRoot } : undefined,
    })
    session.statusCard = null
    session.sessionFolders = []
    this.deps.onSessionProject?.(session.id)
  }

  closeAgentConversationTurn(session: Session): void {
    this.agentConversations.closeTurn(session)
  }

  rebuildAgentConversations(session: Session): void {
    this.agentConversations.rebuild(session)
  }

  private takeThinkingMs(session: Session): number | undefined {
    const span = this.thinkingSpan(session)
    const ms = span.pendingMs
    span.pendingMs = 0
    return ms > 0 ? ms : undefined
  }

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

  private noteWorktreeSetup(sessionId: string, card: StatusCardState): void {
    if (card.status === 'done' && isWorktreeSetupCard(card)) this.deps.onWorktreeSetupDone?.(sessionId)
  }

  apply(sessionId: string, event: WireNormalizedEvent, cursor?: string): void {
    const held = this.heldEvents.get(sessionId)
    if (held) {
      held.events.push({ event, cursor })
      return
    }
    if (cursor) this.appliedCursors.set(sessionId, cursor)
    const session = this.deps.sessions.byId[sessionId]
    if (!session) return

    if (session.status === 'interrupted' && !['task_complete', 'turn_started', 'turn_settled', 'checkpoint', 'session_init', 'user_message', 'status_change', 'git_context', 'git_status', 'session_folders', 'session_project', 'goal_updated', 'goal_cleared', 'activity', 'background_work', 'background_task_started', 'background_task_action', 'background_task_settled'].includes(event.type)) {
      return
    }

    const startup = providerStartupAfter(session.providerStartup, event)
    if (startup !== session.providerStartup) {
      if (startup === null) session.currentActivity = ''
      session.providerStartup = startup
    }

    if (event.type === 'tool_result') {
      this.applyToolResult(session, event)
      return
    }
    if (event.type === 'subagent_report') {
      this.applySubagentReport(session, event)
      return
    }
    if (event.type === 'subagent_running') {
      const target = this.findToolMsgAtAnyDepth(session.messages, event.toolUseId)
      if (target) {
        target.toolStatus = 'running'
        target.toolCompletedAt = undefined
        target.report = undefined
      }
      return
    }

    const parentToolUseId = 'parentToolUseId' in event ? event.parentToolUseId : undefined

    if (event.type === 'context_compaction') {
      if (parentToolUseId) return
      session.currentActivity = event.state === 'start' ? 'Compacting...' : 'Thinking...'
      if (event.state === 'start') this.startCompactionDivider(session, event)
      else if (event.failed) this.dropRunningCompaction(session)
      else this.finishCompactionDivider(session, event)
      return
    }

    if (event.type === 'thinking') {
      if (parentToolUseId) {
        this.applyChildEvent(session, parentToolUseId, event)
        return
      }
      const span = this.thinkingSpan(session)
      if (event.state === 'start') {
        session.currentActivity = 'Thinking...'
        span.startedAt = Date.now()
      } else if (event.state === 'stop' && span.startedAt !== undefined) {
        span.pendingMs += Date.now() - span.startedAt
        span.startedAt = undefined
      }
      if (event.thoughtId && (event.delta ? !!event.text : !!event.text?.trim())) {
        let indexes = this.thoughtIndexes.get(session)
        if (!indexes) {
          const initialIndexes = new Map<string, number>()
          session.messages.forEach((row, index) => {
            if (row.id.startsWith('thought:')) initialIndexes.set(row.id, index)
          })
          this.thoughtIndexes.set(session, initialIndexes)
          indexes = initialIndexes
        }
        const liveId = 'thought:' + event.thoughtId
        const savedId = event.savedThoughtId && 'thought:' + event.savedThoughtId
        const id = savedId && indexes.has(savedId) ? savedId : liveId
        let index = indexes.get(id)
        if (index !== undefined && session.messages[index]?.id !== id) {
          index = session.messages.findIndex(row => row.id === id)
        }
        const row = index === undefined ? undefined : session.messages[index]
        if (row?.thoughts && index !== undefined) {
          indexes.set(id, index)
          row.thoughts[0] = event.delta ? (row.thoughts[0] ?? '') + event.text! : event.text!
        } else if (event.text?.trim()) {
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
      this.appendAssistantText(sessionId, session, event)
      session.isStreamingText = event.streaming === true
      return
    }

    switch (event.type) {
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
        const taskServerId = homeHost(session.run)
        const pendingTaskId = existingTaskId(session.task)
        if (
          pendingTaskId
          && session.currentTurnStart === 'fresh'
          && runHost(session.run) !== taskServerId
          && canDriveSession(runHost(session.run), session.id)
        ) {
          this.deps.issuesStore.get(pendingTaskId).trackSessionStart(taskSessionId, taskServerId)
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
            session.task = { kind: 'existing', issueId: task.id }
          })
          .catch(() => null)
        this.deps.onSessionInitialized?.(sessionId)
        break

      case 'tool_call': {
        session.currentActivity = ''
        const loaded = event.toolId ? this.findToolMsgInTurn(session.messages, event.toolId) : undefined
        if (loaded) {
          loaded.toolStatus = 'running'
          loaded.toolCompletedAt = undefined
          if (event.toolInput) loaded.toolInput = event.toolInput
          if (event.isSubagent) {
            loaded.toolName = event.toolName
            loaded.subMessages ??= []
            loaded.subagentType = event.subagentType
          }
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
            if (event.toolInput !== undefined) m.toolInput = event.toolInput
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
          this.deps.addChangedFilesFromMessage(sessionId, completedFileMsg)
          this.deps.onTurnSettled(sessionId, checkoutPlace(session.run)?.path ?? null)
        }
        session.currentActivity = 'Thinking...'
        break
      }

      case 'assistant_message': {
        if (event.messageId) {
          this.appendAssistantText(sessionId, session, event)
          break
        }
        const lastUserIdx = findLastUserIndex(session.messages)
        let hasStreamedText = false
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
        this.settleReply(sessionId, session)
        break
      }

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

      case 'background_task_started': {
        if (event.toolUseId) {
          const msg = this.findToolMsg(session.messages, event.toolUseId)
          if (msg) msg.backgroundTaskId = event.taskId
        }
        const existing = session.backgroundTasks?.find((task) => task.taskId === event.taskId)
        if (existing && event.description) existing.description = event.description
        if (event.kind && !existing) {
          session.backgroundTasks ??= []
          session.backgroundTasks.push({ taskId: event.taskId, kind: event.kind, ...(event.description && { description: event.description }) })
        }
        break
      }

      case 'background_task_action': {
        const task = session.backgroundTasks?.find((task) => task.taskId === event.taskId)
        if (task) task.needsUserAction = event.needsUserAction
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
        msg.backgroundTaskSettledAt = Date.now()
        if (msg.toolStatus === 'running') {
          msg.toolStatus = event.status === 'completed' ? 'completed' : 'error'
          msg.toolCompletedAt = msg.backgroundTaskSettledAt
        }
        break
      }

      case 'task_complete':
        this.finishProviderResultState(session)
        session.lastResult = {
          totalCostUsd: event.costUsd ?? 0,
          durationMs: event.durationMs,
          numTurns: event.numTurns,
          sessionId: event.sessionId,
        }
        if (Object.keys(event.usage).length > 0) session.runUsage = event.usage
        if (event.result) {
          const lastUserIdx2 = findLastUserIndex(session.messages)
          let hasAnyText = false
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
            this.settleReply(sessionId, session)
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
        break

      case 'error':
        if (session.status === 'interrupted') break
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
        this.resetSessionRunState(session)
        this.deps.workStreamTracker.sweep(session)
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
        break

      case 'question_request':
        if (!session.questionQueue.some((question) => question.questionId === event.questionId)) {
          if (event.responseMode === 'message') session.questionQueue.push(toQuestionRequest(event))
          else {
            const firstAsync = session.questionQueue.findIndex((question) => question.responseMode === 'message')
            session.questionQueue.splice(firstAsync === -1 ? session.questionQueue.length : firstAsync, 0, toQuestionRequest(event))
          }
        }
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
        signInReturns.cardClosed(resolvedId)
        const permIdx = session.permissionQueue.findIndex((p) => p.questionId === resolvedId)
        if (event.expired) {
          expireRequest(session, resolvedId, event.expired)
          break
        }
        if (event.decision && permIdx === -1) this.applyPlanDecision(session, event)
        if (permIdx !== -1) session.permissionQueue.splice(permIdx, 1)
        const qIdx = session.questionQueue.findIndex((q) => q.questionId === resolvedId)
        if (qIdx !== -1) session.questionQueue.splice(qIdx, 1)
        break
      }

      case 'rate_limit':
        if (event.status === 'allowed' || event.isUsingOverage || !event.info) break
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
        session.sessionFolders = event.folders
        break

      case 'session_project':
        this.applySessionProject(session, event.projectId)
        break

      case 'git_context': {
        if (session.sessionFolders.some((folder) => sameHostPath(folder.path, event.cwd))) break
        const known = checkoutGit(session.run)
        if (known?.repoRoot && event.gitContext.repoRoot && !sameHostPath(known.repoRoot, event.gitContext.repoRoot)
          && !pendingClone(session.run) && !startsWorktree(session.run)) break
        const clonedPath = pendingClone(session.run) ? event.gitContext.worktreePath ?? event.gitContext.repoRoot : undefined
        if (clonedPath) session.run.location = landClone(session.run.location, clonedPath)
        const working = workingPlace(session.run)
        if (working) session.run.location = adoptGit(session.run.location, working, event.gitContext, event.gitContext.worktreePath ? null : undefined)
        if (session.agentSessionId && event.gitContext.branch) {
          const taskSessionId = session.id
          const taskServerId = homeHost(session.run)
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
        this.deps.setGitStatus(runHost(session.run), event.cwd, event.state)
        break

      case 'user_message': {
        if (event.via === 'session-report') {
          const id = event.clientPromptId ?? nextMsgId()
          if (session.messages.some((message) => message.id === id)) break
          const relay = this.agentConversations.relayRow(session, event.text, id, Date.now())
          if (relay) session.messages.push(relay)
          break
        }
        if (event.via === 'question-answer') break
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
        session.terminalFailure = null
        if (event.clientPromptId && session.messages.some((message) => message.clientPromptId === event.clientPromptId)) break
        if (event.delivery === 'steer') {
          session.currentTurnStart = 'steer'
          session.currentActivity = 'Steering...'
        }
        session.currentTurnStartedAt ??= Date.now()
        this.agentConversations.closeTurn(session)
        const message: Message = {
          id: event.clientPromptId ?? nextMsgId(),
          role: 'user',
          content: event.text,
          timestamp: Date.now(),
          clientPromptId: event.clientPromptId,
          delivery: event.delivery,
        }
        if (outbound?.reason === 'rate_limit' && outbound.enqueuedAt) {
          message.queuedWaitMs = Date.now() - outbound.enqueuedAt
        }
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
            ...inlineImageAttachments(event.imageAttachments ?? []),
          ]
        }
        if (outbound?.planRefs?.length) message.planRefs = outbound.planRefs
        if (outbound?.workRefs?.length) message.workRefs = outbound.workRefs
        if (outbound?.sessionRefs?.length) message.sessionRefs = outbound.sessionRefs
        if (event.via) message.via = event.via
        if (event.sender) message.sender = event.sender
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
        if (event.via === 'session-report') break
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
          if (event.sender) existing.sender = event.sender
          if (event.suggestedBy) existing.suggestedBy = event.suggestedBy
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
            author: event.author,
            sender: event.sender,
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
          session.currentTurnStartedAt ??= Date.now()
          dropExpiredRequests(session)
        } else if (event.status === 'idle') {
          session.currentTurnStartedAt = null
        }
        if (event.status !== 'connecting' && session.statusCard && session.statusCard.status !== 'error') {
          const started = event.status === 'running' || event.status === 'idle' || event.status === 'completed'
          session.statusCard = started && session.statusCard.status === 'active' && hostReportedSetup(session.statusCard)
            ? settleSetupCard(session.statusCard, event.status)
            : started && session.statusCard.status === 'done' ? session.statusCard : null
        }
        if (event.status === 'interrupted') {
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
        void this.deps.automationsStore.loadAll()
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
        break
      }

      case 'browser_snapshot_captured': {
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
        this.agentConversations.apply(session, event.update)
        const waited = this.agentConversations.waitedRelayRow(session, event.update, Date.now())
        if (waited) session.messages.push(waited)
        break
      }
    }

    this.deps.log(event.type, session)
  }

  interruptSession(sessionId: string, opts: { notice?: boolean } = {}): void {
    const { notice = true } = opts
    const session = this.deps.sessions.byId[sessionId]
    if (!session) return
    this.deps.workStreamTracker.sweep(session)
    session.status = 'interrupted'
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

    const keepRateLimited = session.status === 'rate_limited'
    if (!keepRateLimited) session.status = 'failed'
    this.resetSessionRunState(session)
    if (keepRateLimited) {
      this.deps.log('rate_limit_error_suppressed', session)
      return
    }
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
    if (error.kind === 'auth') this.deps.onLoginRefused?.(sessionId, session)
    this.deps.log('error', session)
  }

  private findToolMsg(list: Message[], toolId: string): Message | undefined {
    for (let i = list.length - 1; i >= 0; i--) {
      const m = list[i]
      if (m.role === 'tool' && m.toolId === toolId) return m
    }
    return undefined
  }

  private findToolMsgInTurn(list: Message[], toolId: string): Message | undefined {
    for (let i = list.length - 1; i >= 0; i--) {
      const m = list[i]
      if (m.role === 'user' && m.delivery !== 'steer') return undefined
      if (m.role === 'tool' && m.toolId === toolId) return m
    }
    return undefined
  }

  private applyToolProgress(session: Session, event: Extract<WireNormalizedEvent, { type: 'tool_progress' }>): void {
    const msg = this.findToolMsgAtAnyDepth(session.messages, event.toolUseId)
    if (!msg || msg.contentBytes !== undefined) return
    if (msg.toolStatus !== 'running') {
      msg.toolStatus = 'running'
      msg.toolCompletedAt = undefined
    }
    const progress: ToolProgress = { progress: event.progress }
    if (event.total !== undefined) progress.total = event.total
    if (event.message !== undefined) progress.message = event.message
    msg.toolProgress = progress
  }

  private findToolMsgAtAnyDepth(list: Message[], toolId: string): Message | undefined {
    const direct = this.findToolMsg(list, toolId)
    if (direct) return direct
    for (let i = list.length - 1; i >= 0; i--) {
      const nested = list[i].subMessages
      const found = nested ? this.findToolMsgAtAnyDepth(nested, toolId) : undefined
      if (found) return found
    }
    return undefined
  }

  private applyToolResult(session: Session, event: Extract<WireNormalizedEvent, { type: 'tool_result' }>): void {
    const parent = event.parentToolUseId ? this.findToolMsgAtAnyDepth(session.messages, event.parentToolUseId) : undefined
    const list = parent?.subMessages ?? session.messages
    const target = this.findToolMsg(list, event.toolUseId)
    if (!target) return
    target.errorHead = event.errorHead
    target.contentBytes = event.contentBytes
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
    const target = this.findToolMsgAtAnyDepth(session.messages, event.toolUseId)
    if (!target) return
    target.report = event.text
    target.toolStatus = event.isError ? 'error' : 'completed'
    target.toolCompletedAt = Date.now()
    session.currentActivity = 'Thinking...'
  }

  private settleInterruptedTools(session: Session): void {
    const now = Date.now()
    for (const message of session.messages) {
      if (message.role !== 'tool' || message.toolStatus !== 'running') continue
      message.toolStatus = 'error'
      if (message.subMessages) message.report ??= 'Interrupted'
      message.toolCompletedAt = now
      if (message.subMessages) this.settleInterruptedChildren(message.subMessages)
    }
  }

  private settleInterruptedChildren(children: Message[]): void {
    for (const child of children) {
      if (child.isStreaming) delete child.isStreaming
      if (child.role !== 'tool' || child.toolStatus !== 'running') continue
      child.toolStatus = 'error'
      if (child.subMessages) this.settleInterruptedChildren(child.subMessages)
    }
  }

  private findBackgroundTaskMsg(session: Session, taskId: string, toolUseId?: string): Message | undefined {
    if (toolUseId) {
      const byTool = this.findToolMsgAtAnyDepth(session.messages, toolUseId)
      if (byTool) return byTool
    }
    for (let i = session.messages.length - 1; i >= 0; i--) {
      const m = session.messages[i]
      if (m.role === 'tool' && m.backgroundTaskId === taskId) return m
    }
    return undefined
  }

  private applyChildEvent(session: Session, parentToolUseId: string, event: WireNormalizedEvent): void {
    const parent = this.findToolMsgAtAnyDepth(session.messages, parentToolUseId)
    if (!parent) return
    if (!parent.subMessages) parent.subMessages = []
    const subs = parent.subMessages

    switch (event.type) {
      case 'thinking': {
        const hasText = event.delta ? !!event.text : !!event.text?.trim()
        if (!hasText || (event.state !== 'stop' && !event.thoughtId)) break
        const id = event.thoughtId ? 'thought:' + event.thoughtId : nextMsgId()
        const row = event.thoughtId ? subs.find((m) => m.id === id) : undefined
        if (row?.thoughts) row.thoughts[0] = event.delta ? (row.thoughts[0] ?? '') + event.text! : event.text!.trim()
        else if (event.text?.trim()) subs.push({ id, role: 'system', content: '', thoughts: [event.text.trim()], timestamp: Date.now() })
        break
      }

      case 'text_chunk': {
        if (!event.text) break
        const target = event.messageId ? assistantById(subs, event.messageId) : subs.at(-1)
        if (target?.role === 'assistant' && !target.toolName && (event.messageId || target.isStreaming)) {
          target.content += event.text
        } else {
          subs.push({
            id: event.messageId ?? nextMsgId(),
            role: 'assistant',
            content: event.text,
            isStreaming: true,
            timestamp: Date.now(),
          })
        }
        break
      }

      case 'tool_call':
        if (event.toolId && subs.some((m) => m.role === 'tool' && m.toolId === event.toolId)) break
        subs.push({
          id: nextMsgId(),
          role: 'tool',
          content: '',
          toolName: event.toolName,
          toolId: event.toolId,
          toolInput: event.toolInput ?? '',
          toolStatus: 'running',
          subMessages: event.isSubagent ? [] : undefined,
          subagentType: event.subagentType,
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
        if (!event.text) break
        const text = event.text
        const target = event.messageId ? assistantById(subs, event.messageId) : subs.at(-1)
        if (target?.role === 'assistant' && !target.toolName && (event.messageId || target.isStreaming)) {
          target.content = text
          delete target.isStreaming
        } else if (!(target?.role === 'assistant' && !target.toolName && target.content === text)) {
          subs.push({ id: event.messageId ?? nextMsgId(), role: 'assistant', content: text, timestamp: Date.now() })
        }
        if (event.isFinal) {
          parent.toolStatus = 'completed'
          parent.toolCompletedAt = Date.now()
        }
        break
      }
    }
  }

  private appendAssistantText(sessionId: string, session: Session, event: Extract<WireNormalizedEvent, { type: 'text_chunk' | 'assistant_message' }>): void {
    const { text, messageId } = event
    if (!text) return
    const startsTurn = this.turnStarts.delete(sessionId)
    const boundary = this.assistantMessageBoundaries.delete(sessionId)
    const target = messageId ? assistantById(session.messages, messageId) : session.messages.at(-1)
    if (
      (messageId || (!startsTurn && !this.hasPendingThoughts(session))) &&
      target?.role === 'assistant' &&
      !target.toolName &&
      !target.artifact &&
      !target.workRef &&
      !target.automationRef &&
      !target.agentConversationRef
    ) {
      if (event.type === 'assistant_message') target.content = text
      else target.content += (boundary && !messageId ? '\n\n' : '') + text
    } else {
      session.messages.push({
        id: messageId ?? nextMsgId(),
        role: 'assistant' as const,
        content: text,
        thoughts: this.takeThoughts(session),
        timestamp: Date.now(),
      })
    }
  }

  private finishProviderResultState(session: Session): void {
    session.currentActivity = ''
    this.dropRunningCompaction(session)
    session.currentTurnStart = null
    session.isStreamingText = false
    if (session.permissionQueue.length) session.permissionQueue.splice(0, session.permissionQueue.length)
    dropBlockingQuestions(session)
    session.permissionDenied = null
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
