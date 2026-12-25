import { isAgentNotice } from '@solus/client-core/conversation-notices'
import { parseOrchestrationItems, relaySourcesOf, relaySourceOfUpdate } from '@solus/contracts/session-exchange'
import { activityItem, pendingItems, type PendingItems, savedTurnItems, type Delivery, type TranscriptItem } from './transcript-item'
import { fromHistoryRow, historyToolCard, subagentFromToolName } from './transcript-history'
import { providerStartupAfter } from '@solus/client-core/provider-startup'
import { toolCallCode } from '@solus/client-core/tool-call-code'
import type { ProviderStartup } from '@solus/contracts/provider-startup'
import { EMPTY_HISTORY_META, historyMetaAfterPage, type HistoryMeta } from './history-meta'
import { backgroundCommandWake } from '@solus/client-core/background-command-wake'
import { agentActivityOfTool, type AgentActivity } from '@solus/contracts/agent-activity'
import type { Activity, WorktreeOfferResolution } from '@solus/contracts/activity'
import type { SessionFolder } from '@solus/contracts/projects'
import type { User } from '@solus/contracts/user'
import type { BackgroundTask, BackgroundTaskKind, ContextCompaction, RateLimitInfo, RequestExpiry, SessionStatus, ToolProgress, WireNormalizedEvent } from '@solus/contracts/types'
import type { HistoryFindWindow, SessionHistoryPage, SessionHistoryPageRequest, WireSessionLoadMessage } from '@solus/contracts/session-history'
import { settleSetupCard } from '@solus/contracts/setup-card'
import { AgentCards, isAgentConversationTool, updatedAgentRows, type AgentItem } from './agent-cards'
import { promptImageAttachments, splitAttachedFiles, type MessageAttachment } from './message-attachments'
import { AgentPlans } from './agent-plans'
import { TranscriptAnswers, TranscriptCards, planItem } from './transcript-cards'
import { hasOwnCard, type PendingPermission, type PendingQuestion, type QueuedPrompt } from './pending-requests'
import { ToolRowIndex, type ToolItem } from './tool-item'

export type { PendingPermission, PendingQuestion, QueuedPrompt } from './pending-requests'
export type { ToolItem } from './tool-item'

export { savedTurnItems, type Delivery, type TranscriptItem } from './transcript-item'

export type OrderChange = 'append' | 'prepend' | 'reset'

export interface TranscriptChanges {
  items: string[]
  order: OrderChange | null
  meta: boolean
}

type PermissionDecision = Extract<WireNormalizedEvent, { type: 'permission_resolved' }>['decision']

export class TranscriptModel {
  private pendingSnapshot: PendingItems | null = null
  historyRevision?: string
  private orderIds: string[] = []
  orderVersion = 0
  readonly items = new Map<string, TranscriptItem>()
  private changedItems = new Set<string>()
  private orderChange: OrderChange | null = null
  private metaChanged = false

  get order(): readonly string[] { return this.orderIds }

  private noteOrder(change: OrderChange): void {
    if (change !== 'append') this.pendingSnapshot = null
    this.orderVersion += 1
    this.orderChange = this.orderChange === null || this.orderChange === change ? change : 'reset'
  }

  private removeFromOrder(id: string): void {
    const index = this.orderIds.lastIndexOf(id)
    if (index === -1) return
    this.orderIds.splice(index, 1)
    this.noteOrder('reset')
  }

  status: SessionStatus = 'idle'
  providerStartup: ProviderStartup | null = null

  setProviderStartup(startup: ProviderStartup | null): void {
    if (this.providerStartup === startup) return
    this.providerStartup = startup
    this.metaChanged = true
  }
  backgroundWorkRunning = false
  backgroundTasks: readonly { taskId: string; kind?: BackgroundTaskKind; description?: string; needsUserAction?: boolean }[] = []
  sessionFolders: readonly SessionFolder[] = []
  agentRows: readonly (AgentItem | ToolItem)[] = []

  readonly agentTurnIds = new Map<string, string | null>()
  latestPromptId: string | null = null

  get latestTurnAuthor(): User | null {
    const prompt = this.latestPromptId ? this.items.get(this.latestPromptId) : undefined
    return prompt?.kind === 'user' ? prompt.author ?? null : null
  }

  private indexAgentTurn(item: TranscriptItem): void {
    if (item.kind === 'user' && item.delivery === 'sent' && !isAgentNotice(item.text)) this.latestPromptId = item.id
    else if (item.kind === 'agent' || (item.kind === 'tool' && item.subagent))
      this.agentTurnIds.set(item.id, this.latestPromptId)
  }

  private indexPageTurns(ids: readonly string[]): void {
    for (const id of ids) {
      const item = this.items.get(id)
      if (item) this.indexAgentTurn(item)
    }
  }

  private trackAgent(item: TranscriptItem): void {
    if (item.kind !== 'agent' && !(item.kind === 'tool' && item.subagent)) return
    const next = updatedAgentRows(this.agentRows, item)
    if (next === this.agentRows) return
    this.agentRows = next
    this.metaChanged = true
  }

  activity: AgentActivity | null = null
  permissions: readonly PendingPermission[] = []
  questions: readonly PendingQuestion[] = []
  rateLimit: RateLimitInfo | null = null
  queued: readonly QueuedPrompt[] = []
  readonly agentPlans = new AgentPlans()
  history: HistoryMeta = EMPTY_HISTORY_META
  get olderCursor(): string | null { return this.history.historyCursor }
  private detached: { window: HistoryFindWindow; rows: WireSessionLoadMessage[]; model: TranscriptModel } | null = null
  private combinedVersion = -1
  private combinedOrder: readonly string[] = []
  historySearchAnchor: { key: string; id: string } | null = null
  get historyWindow(): HistoryFindWindow | null { return this.detached?.window ?? null }
  get historyGapOrdinal(): number | null {
    return this.detached?.window.newer ? this.detached.model.order.length : null
  }
  get visibleOrder(): readonly string[] {
    if (!this.detached) return this.order
    if (this.combinedVersion !== this.orderVersion) {
      this.combinedVersion = this.orderVersion
      this.combinedOrder = this.detached.model.order.concat(this.orderIds)
    }
    return this.combinedOrder
  }

  visibleItem(id: string): TranscriptItem | undefined {
    return this.items.get(id) ?? this.detached?.model.items.get(id)
  }

  applyFindWindow(page: SessionHistoryPage, direction?: 'older' | 'newer'): void {
    if (!page.findWindow) return
    const current = this.detached
    if (!direction) this.historySearchAnchor = null
    const rows = direction === 'older' && current ? page.messages.concat(current.rows)
      : direction === 'newer' && current ? current.rows.concat(page.messages) : page.messages
    const window = direction && current ? { ...current.window, [direction]: page.findWindow[direction] } : page.findWindow
    const model = TranscriptModel.fromHistory(this.sessionId, { messages: rows, before: window.older }, 'find:')
    this.detached = { rows, window, model }
    this.noteOrder('reset')
    this.metaChanged = true
  }

  private nextId = 0
  private readonly heldTools = new Set<string>()
  private readonly toolRows = new ToolRowIndex()
  private collecting: string[] | null = null
  private unresolvedRows: WireSessionLoadMessage[] = []
  private readonly agentCards = new AgentCards({
    get: (id) => {
      const item = this.items.get(id)
      return item?.kind === 'agent' ? item : undefined
    },
    add: (item) => this.place(item),
    update: (item) => this.replace(item),
  })
  private streamTarget: string | null = null
  get isCompacting(): boolean { return this.runningCompactionId !== null }
  private runningCompactionId: string | null = null
  private proseSinceUser = false
  private lastResponseId: string | null = null
  private readonly settledTurns = new Set<string>()
  private readonly answers = new TranscriptAnswers(this.items)
  private readonly cards = new TranscriptCards(prefix => this.mintId(prefix), item => {
    this.finishStream()
    this.append(item)
  })

  constructor(readonly sessionId: string, private readonly idPrefix = '') {}

  static fromHistory(sessionId: string, page: SessionHistoryPage, idPrefix?: string): TranscriptModel {
    const model = new TranscriptModel(sessionId, idPrefix)
    model.historyRevision = page.historyRevision
    model.orderIds = model.rowsToItems(page)
    model.answers.mergeHistory(model.orderIds, model.orderIds.length)
    model.indexPageTurns(model.orderIds)
    model.history = historyMetaAfterPage(page.before)
    model.noteOrder('reset')
    model.proseSinceUser = true
    return model
  }

  prependHistory(page: SessionHistoryPage): void {
    const older = this.rowsToItems(page)
    const latest = this.latestPromptId
    const unassigned = [...this.agentTurnIds].filter(([, prompt]) => prompt === null)
    this.latestPromptId = null
    this.indexPageTurns(older)
    if (this.latestPromptId) for (const [id] of unassigned) this.agentTurnIds.set(id, this.latestPromptId)
    this.latestPromptId = latest ?? this.latestPromptId
    this.orderIds = older.concat(this.orderIds)
    this.answers.mergeHistory(this.orderIds, older.length)
    this.history = historyMetaAfterPage(page.before)
    this.noteOrder(this.detached ? 'reset' : 'prepend')
    this.metaChanged = true
  }

  async revealWork(
    ids: readonly string[],
    load: (request: Pick<SessionHistoryPageRequest, 'before' | 'turnLimit' | 'workKeys'>) => Promise<SessionHistoryPage | null>,
    current: () => boolean,
  ): Promise<boolean> {
    const groups = new Map<string, { before?: string; turnLimit: number; workKeys: string[] }>()
    for (const id of ids) {
      const item = this.items.get(id)
      if (item?.kind !== 'tool' || !item.deferredWork) continue
      const { key, before, turnLimit } = item.deferredWork
      const group = JSON.stringify([before, turnLimit])
      const request = groups.get(group) ?? { before, turnLimit, workKeys: [] }
      request.workKeys.push(key)
      groups.set(group, request)
    }
    const details: NonNullable<SessionHistoryPage['workDetails']> = {}
    for (const group of groups.values()) {
      for (let i = 0; i < group.workKeys.length; i += 128) {
        let missing = group.workKeys.slice(i, i + 128)
        let before = group.before
        // New replies can move a formerly visible turn off the opening page.
        for (let retry = 0; retry < 4 && current(); retry++) {
          const page = await load({ before, turnLimit: group.turnLimit, workKeys: missing })
          if (!current() || !page?.workDetails) return false
          Object.assign(details, page.workDetails)
          missing = missing.filter(key => !details[key]?.length)
          if (!missing.length || !page.before || before === page.before) break
          before = page.before
        }
        if (missing.length) return false
      }
    }
    if (!current()) return false
    this.restoreWork(details)
    return true
  }

  private restoreWork(details: NonNullable<SessionHistoryPage['workDetails']>): void {
    const replacements = new Map<string, string[]>()
    for (const [key, messages] of Object.entries(details)) {
      const id = 'work:' + key
      const marker = this.items.get(id)
      if (marker?.kind !== 'tool' || marker.deferredWork?.key !== key || !messages.length) continue
      const work = TranscriptModel.fromHistory(this.sessionId, { messages, before: null }, id + ':')
      for (const item of work.items.values()) {
        this.items.set(item.id, item)
        if (item.kind === 'tool') this.toolRows.add(item.toolId, item.id)
      }
      this.items.delete(id)
      replacements.set(id, [...work.order])
    }
    if (replacements.size) {
      this.orderIds = this.orderIds.flatMap(id => replacements.get(id) ?? id)
      this.noteOrder('reset')
    }
  }

  private rowsToItems(page: SessionHistoryPage): string[] {
    const rows = this.unresolvedRows.length ? page.messages.concat(this.unresolvedRows) : page.messages
    this.unresolvedRows = []
    const resultsByTool = new Map(rows.flatMap((row) =>
      row.role === 'tool_result' && row.toolResultForId
        ? [[row.toolResultForId, row] as const]
        : []))
    const ids: string[] = []
    this.collecting = ids
    for (const row of rows) {
      const callId = row.parentToolUseId ?? (row.role === 'tool_result' ? row.toolResultForId : undefined)
      if (callId && page.before !== null && !this.toolRows.find(this, callId)) {
        this.unresolvedRows.push(row)
        continue
      }
      if (row.parentToolUseId) {
        const { parentToolUseId, ...message } = row
        this.childTranscript(parentToolUseId, (child) => {
          const added = child.rowsToItems({ messages: [message], before: null })
          child.orderIds.push(...added)
          child.noteOrder('append')
        })
      } else if (row.role === 'tool_result') this.applyHistoryResult(row)
      else if (row.activity?.kind === 'worktree_offer_decided') this.setWorktreeOfferResolution(row.activity.offerId, row.activity.resolution)
      else {
        const result = row.toolId ? resultsByTool.get(row.toolId) : undefined
        const item = fromHistoryRow(row, row.messageId ?? this.mintId('h'), this.sessionId, this.agentCards)
        if (!item || this.items.has(item.id)) continue
        if (row.turnItem) savedTurnItems.set(item, row.turnItem)
        if (item.kind === 'tool') {
          this.toolRows.add(item.toolId, item.id)
          if (isAgentConversationTool(item.toolName)) {
            this.agentCards.applyToolRow(item.toolName, item.input ?? undefined, row.agentConversationResults ?? result?.agentConversationResults ?? [], row.timestamp)
            if (item.status !== 'error') {
              this.items.set(item.id, item)
              this.heldTools.add(item.id)
              continue
            }
          }
          const card = historyToolCard(item, result ?? row)
          if (!card || item.toolName !== 'ImageGeneration') this.place(item)
          if (card) this.place(card)
        } else this.place(item)
      }
    }
    this.collecting = null
    return ids
  }

  private place(item: TranscriptItem): void {
    if (this.collecting) {
      this.items.set(item.id, item)
      this.trackAgent(item)
      this.collecting.push(item.id)
    } else {
      this.append(item)
    }
  }

  private applyHistoryResult(row: WireSessionLoadMessage): void {
    if (!row.toolResultForId) return
    this.patchToolById(row.toolResultForId, false, (tool) => ({
      ...tool,
      status: row.status === 'error' ? 'error' : 'completed',
      errorHead: row.errorHead ?? null,
      report: row.report ?? tool.report,
      providerTaskId: row.providerTaskId ?? tool.providerTaskId,
      completedAt: row.timestamp,
      questionResult: row.questionResult ?? tool.questionResult,
      questionAnswer: row.questionAnswer ?? tool.questionAnswer,
      images: row.toolImages ?? tool.images,
      audio: row.toolAudio ?? tool.audio,
      leftOut: row.toolLeftOut ?? tool.leftOut,
      secretOutcomes: row.secretOutcomes ?? tool.secretOutcomes,
    }))
  }

  apply(event: WireNormalizedEvent): void {
    if (this.status === 'interrupted' && DROPPED_WHILE_INTERRUPTED.has(event.type)) return
    if ('parentToolUseId' in event && event.parentToolUseId) {
      const { parentToolUseId, ...childEvent } = event
      this.childTranscript(parentToolUseId, (child) => child.apply(childEvent))
      return
    }
    this.setProviderStartup(providerStartupAfter(this.providerStartup, event) ?? null)
    this.trackActivity(event)
    if (event.type === 'background_task_started' && event.kind === 'subagent' && event.toolUseId) {
      this.patchToolById(event.toolUseId, false, tool => ({ ...tool, providerTaskId: event.taskId }))
    }
    if (event.type === 'background_task_progress') this.applyBackgroundProgress(event)
    if (this.applyStream(event) || this.cards.apply(event) || this.applyTurn(event) || this.applyRequest(event)) return
    this.applyQueue(event)
  }

  private applyStream(event: WireNormalizedEvent): boolean {
    switch (event.type) {
      case 'session_init':
        this.metaChanged = true
        return true
      case 'thinking': {
        if (!event.text || (!event.thoughtId && event.state !== 'stop')) return true
        const saved = event.savedThoughtId && `thought:${event.savedThoughtId}`
        const id = saved && this.items.has(saved) ? saved : event.thoughtId ? `thought:${event.thoughtId}` : this.mintId('thought')
        const existing = this.items.get(id)
        if (existing?.kind === 'thought') this.replace({ ...existing, text: event.delta ? existing.text + event.text : event.text })
        else if (event.text.trim()) {
          this.finishStream()
          this.append({ kind: 'thought', id, text: event.text })
        }
        return true
      }
      case 'text_chunk':
        this.streamText(event.text, event.messageId)
        return true
      case 'assistant_message':
        this.addProseOnce(event.text, event.messageId)
        return true
      case 'tool_call': {
        this.finishStream()
        const loadedId = this.toolRows.find(this, event.toolId)
        const loaded = loadedId ? this.items.get(loadedId) : undefined
        if (loadedId && loaded?.kind === 'tool' && this.order.indexOf(loadedId) > this.order.indexOf(this.latestPromptId ?? '')) {
          const launch = event.isSubagent ? { toolName: event.toolName, subagent: event.subagentType ?? 'agent' } : null
          this.replace({ ...loaded, ...launch, status: 'running', input: event.toolInput ?? loaded.input }, loadedId)
          return true
        }
        const item: TranscriptItem = {
          kind: 'tool', id: this.mintId('t'), toolId: event.toolId, toolName: event.toolName,
          input: event.toolInput ?? null, status: 'running', errorHead: null, childCount: 0,
          subagent: event.isSubagent ? event.subagentType ?? 'agent' : subagentFromToolName(event.toolName),
          report: null,
        }
        this.toolRows.add(event.toolId, item.id)
        if (isAgentConversationTool(event.toolName)) {
          this.items.set(item.id, item)
          this.heldTools.add(item.id)
        } else {
          this.append(item)
        }
        return true
      }
      case 'tool_call_update':
        this.updateToolInput(event.toolId, event.toolInput)
        if (event.toolImages || event.toolAudio || event.toolLeftOut) {
          this.patchToolById(event.toolId, true, (tool) => ({
            ...tool,
            images: event.toolImages ?? tool.images,
            audio: event.toolAudio ?? tool.audio,
            leftOut: event.toolLeftOut ?? tool.leftOut,
          }))
        }
        return true
      case 'tool_call_complete':
        this.completeTool(event)
        return true
      case 'tool_progress':
        this.applyToolProgress(event)
        return true
      case 'tool_result':
        this.patchToolById(event.toolUseId, false, (tool) => ({
          ...tool,
          progress: undefined,
          status: event.status === 'error' ? 'error' : 'completed', completedAt: Date.now(),
          errorHead: event.errorHead ?? null,
          images: event.toolImages ?? tool.images,
          audio: event.toolAudio ?? tool.audio,
          leftOut: event.toolLeftOut ?? tool.leftOut,
          secretOutcomes: event.secretOutcomes ?? tool.secretOutcomes,
        }))
        return true
      case 'subagent_running':
        this.patchToolById(event.toolUseId, false, tool => ({ ...tool, status: 'running', completedAt: undefined, report: null }))
        return true
      case 'subagent_report':
        this.patchToolById(event.toolUseId, false, (tool) => ({
          ...tool,
          report: event.text,
          status: event.isError ? 'error' : 'completed',
          completedAt: tool.completedAt ?? Date.now(),
        }))
        return true
      case 'user_message':
        this.applyUserMessage(event)
        return true
      case 'context_compaction':
        this.applyCompaction(event)
        return true
      case 'activity':
        this.applyActivity(event.activity)
        return true
      default:
        return false
    }
  }

  private applyTurn(event: WireNormalizedEvent): boolean {
    switch (event.type) {
      case 'status_card': {
        const id = `setup:${event.card.id}`
        const item: TranscriptItem = { kind: 'setup', id, card: event.card }
        if (this.items.has(id)) this.replace(item)
        else this.append(item)
        this.metaChanged = true
        return true
      }
      case 'status_change':
        this.setStatus(event.status)
        return true
      case 'session_folders':
        this.sessionFolders = event.folders
        this.metaChanged = true
        return true
      case 'background_task_started':
      case 'background_task_progress': {
        const previous = this.backgroundTasks.find(task => task.taskId === event.taskId)
        const description = event.description ?? previous?.description
        const kind = (event.type === 'background_task_started' ? event.kind : undefined) ?? previous?.kind
        if (!previous || (description && previous.description !== description) || kind !== previous.kind) {
          this.backgroundTasks = [...this.backgroundTasks.filter(task => task !== previous), {...previous, taskId: event.taskId, ...(kind && {kind}), ...(description && {description})}]
          this.metaChanged = true
        }
        return true
      }
      case 'background_task_action':
        this.backgroundTasks = this.backgroundTasks.map(task =>
          task.taskId === event.taskId ? { ...task, needsUserAction: event.needsUserAction } : task)
        this.metaChanged = true
        return true
      case 'background_task_settled':
        if (event.toolUseId) {
          const id = this.toolRows.find(this, event.toolUseId, true)
          const tool = id ? this.items.get(id) : undefined
          if (tool?.kind === 'tool' && tool.subagent) {
            this.replace({ ...tool, status: event.status === 'completed' ? 'completed' : 'error', completedAt: Date.now() })
          }
        }
        this.backgroundTasks = this.backgroundTasks.filter(task => task.taskId !== event.taskId)
        this.metaChanged = true
        return true
      case 'background_work':
        this.setBackgroundWorkRunning(event.running)
        return true
      case 'task_complete':
        this.dropRunningCompaction()
        this.addProseOnce(event.result)
        const response = this.lastResponseId ? this.items.get(this.lastResponseId) : undefined
        if (response?.kind === 'assistant' && event.forkPointId) {
          this.replace({ ...response, forkPointId: event.forkPointId, sourceSessionId: event.sessionId })
        }
        this.clearRequests()
        return true
      case 'turn_started':
        this.finishStream()
        this.proseSinceUser = false
        this.lastResponseId = null
        return true
      case 'turn_settled':
        if (!this.settledTurns.has(event.turnId)) {
          this.finishStream()
          this.metaChanged = true
        }
        this.settledTurns.add(event.turnId)
        return true
      case 'error':
        this.addNotice(`Error: ${event.message}`, 'error')
        return true
      case 'session_dead':
        this.addNotice('Error: the agent process ended unexpectedly.', 'error')
        return true
      case 'rate_limit':
        if (event.status === 'allowed' || event.isUsingOverage) return true
        this.rateLimit = event.info ?? { resetsAt: event.resetsAt, rateLimitType: event.rateLimitType, prompt: '', queuedPrompt: '' }
        this.clearRequests()
        this.metaChanged = true
        return true
      case 'rate_limit_resolved':
        this.setRateLimit(null)
        return true
      case 'plan':
        this.applyPlan(event)
        return true
      case 'plan_rejected':
        for (const [id, item] of this.items) {
          if (item.kind === 'plan' && item.planToolUseId === event.planToolUseId) this.replace({ ...item, decision: 'rejected' }, id)
        }
        return true
      default:
        return false
    }
  }

  private setQuestions(next: readonly PendingQuestion[]): void {
    for (const question of this.questions) {
      if (!hasOwnCard(question) || next.some(q => q.questionId === question.questionId && hasOwnCard(q))) continue
      const id = `host-question:${question.questionId}`
      this.items.delete(id)
      this.removeFromOrder(id)
    }
    for (const question of next) {
      if (!hasOwnCard(question)) continue
      const id = `host-question:${question.questionId}`
      const previous = this.items.get(id)
      if (previous?.kind === 'host_question' && previous.question === question) continue
      const item = { kind: 'host_question' as const, id, question }
      if (previous) this.replace(item)
      else {
        this.finishStream()
        this.append(item)
      }
    }
    this.questions = next
  }

  private applyRequest(event: WireNormalizedEvent): boolean {
    switch (event.type) {
      case 'permission_request':
        if (this.permissions.some((request) => request.questionId === event.questionId)) return true
        this.permissions = [...this.permissions, {
          questionId: event.questionId,
          toolName: event.toolName,
          description: event.toolDescription ?? null,
          code: event.toolInput?.command ? toolCallCode('Bash', JSON.stringify(event.toolInput)) : null,
          options: event.options,
          ...(event.turnAuthor && { turnAuthor: event.turnAuthor }),
          ...(event.supportsFeedback && { supportsFeedback: true as const }),
          ...(event.subagent && { subagent: event.subagent }),
        }]
        this.metaChanged = true
        return true
      case 'permission_resolved':
        if (event.expired) this.expireRequest(event.questionId, event.expired)
        else this.resolveRequest(event.questionId, event.decision)
        return true
      case 'question_request':
        if (this.questions.some((question) => question.questionId === event.questionId)) return true
        this.setQuestions([...this.questions, event])
        this.metaChanged = true
        return true
      case 'question_answered': {
        const item = this.answers.record(this.order, event)
        if (item?.kind === 'tool') this.replace(item)
        else if (item) {
          this.finishStream()
          this.append(item)
        }
        this.resolveRequest(event.answer.questionId)
        return true
      }
      case 'agent_conversation_update': {
        this.agentPlans.apply(event.update)
        this.agentCards.apply(event.update)
        const source = relaySourceOfUpdate(event.update)
        if (source) this.append({ kind: 'relay', id: this.mintId('relay'), sources: [source], joinsTurn: this.agentCards.joinsTurn([source]) })
        this.metaChanged = true
        return true
      }
      case 'pending_input_sync':
        this.permissions = []
        const questions = this.questions.filter(question => question.responseMode === 'message')
        for (const pending of event.pendingInputEvents) {
          if (pending.type === 'question_request') {
            if (!questions.some(question => question.questionId === pending.questionId)) questions.push(pending)
          } else if (pending.type === 'permission_request' || pending.type === 'plan') this.apply(pending)
        }
        this.setQuestions(questions)
        this.metaChanged = true
        return true
      default:
        return false
    }
  }

  private applyQueue(event: WireNormalizedEvent): void {
    switch (event.type) {
      case 'prompt_queued':
        if (this.queued.some((queued) => queued.queueId === event.queueId)) return
        this.queued = [...this.queued, { queueId: event.queueId, text: event.text, clientPromptId: event.clientPromptId }]
        if (event.clientPromptId) this.markDelivery(event.clientPromptId, 'queued')
        this.metaChanged = true
        return
      case 'prompt_dequeued':
        this.setQueued(this.queued.filter((queued) => queued.queueId !== event.queueId))
        return
      case 'prompt_queue_updated':
        this.setQueued(this.queued.map((queued) => (queued.queueId === event.queueId ? { ...queued, text: event.text } : queued)))
        return
      default:
        return
    }
  }

  private finishStream(): void {
    const item = this.streamTarget ? this.items.get(this.streamTarget) : undefined
    this.streamTarget = null
    if (item?.kind === 'assistant' && item.streaming) this.replace({ ...item, streaming: false })
  }

  private streamText(text: string, messageId?: string): void {
    if (!text) return
    if (messageId && messageId !== this.streamTarget) this.finishStream()
    const id = messageId ?? this.streamTarget ?? this.mintId('a')
    const target = this.items.get(id)
    if (target?.kind === 'assistant') {
      this.replace({ ...target, text: target.text + text, streaming: true })
    } else {
      this.append({ kind: 'assistant', id, text, streaming: true })
    }
    this.streamTarget = id
    this.lastResponseId = id
    this.proseSinceUser = true
  }

  private addProseOnce(text: string, messageId?: string): void {
    const target = messageId ? this.items.get(messageId) : undefined
    if (target?.kind === 'assistant') {
      if (text && target.text !== text) this.replace({ ...target, text })
    } else if ((messageId || !this.proseSinceUser) && text.trim()) {
      const id = messageId ?? this.mintId('a')
      this.append({ kind: 'assistant', id, text })
      this.lastResponseId = id
      this.proseSinceUser = true
    }
    this.finishStream()
  }

  private updateToolInput(toolId: string, input: string | undefined): void {
    if (input === undefined) return
    this.patchToolById(toolId, true, (tool) => ({ ...tool, input }))
  }

  private applyToolProgress(event: Extract<WireNormalizedEvent, { type: 'tool_progress' }>): void {
    if (this.hasRunningTool(event.toolUseId)) {
      const progress: ToolProgress = { progress: event.progress }
      if (event.total !== undefined) progress.total = event.total
      if (event.message !== undefined) progress.message = event.message
      this.patchToolById(event.toolUseId, true, (tool) => ({ ...tool, progress }))
      return
    }
    for (const item of this.items.values()) {
      if (item.kind === 'tool' && item.children?.hasRunningTool(event.toolUseId)) {
        this.childTranscript(item.toolId, (child) => child.apply(event))
        return
      }
    }
  }

  private trackActivity(event: WireNormalizedEvent): void {
    if (event.type === 'thinking') {
      if (event.state !== 'stop') this.activity = 'think'
    } else if (event.type === 'tool_call') {
      this.activity = agentActivityOfTool(event.toolName) ?? this.activity
    } else if (event.type === 'text_chunk') {
      this.activity = 'reply'
    } else if (event.type === 'turn_settled') {
      this.activity = null
    }
  }

  private applyBackgroundProgress(event: Extract<WireNormalizedEvent, { type: 'background_task_progress' }>): void {
    const { toolUseId, lastToolName } = event
    if (!toolUseId || !lastToolName) return
    const id = this.toolRows.find(this, toolUseId, true)
    const item = id ? this.items.get(id) : undefined
    if (!id || item?.kind !== 'tool' || !item.subagent || item.lastToolName === lastToolName) return
    this.replace({ ...item, lastToolName }, id)
  }

  hasRunningTool(toolId: string): boolean {
    return this.toolRows.find(this, toolId, true) !== undefined
  }

  private completeTool(event: Extract<WireNormalizedEvent, { type: 'tool_call_complete' }>): void {
    this.updateToolInput(event.toolId, event.toolInput)
    if (!event.outcome && event.completedAtMs === undefined) return
    const failed = !!event.outcome?.error || (event.outcome?.exitCode ?? 0) !== 0
    this.patchToolById(event.toolId, true, (tool) => ({ ...tool, status: failed ? 'error' : 'completed', errorHead: event.outcome?.error ?? tool.errorHead }))
  }

  private applyPlan(event: Extract<WireNormalizedEvent, { type: 'plan' }>): void {
    if (!event.planContent.trim()) return
    this.finishStream()
    const item = planItem(this.sessionId, this.items, event, this.mintId('p'))
    if (this.items.has(item.id)) this.replace(item)
    else this.append(item)
  }

  get pendingItems(): PendingItems {
    if (this.pendingSnapshot) return this.pendingSnapshot
    this.pendingSnapshot = pendingItems(this.items, this.order)
    return this.pendingSnapshot
  }

  addOptimisticUser(clientPromptId: string, text: string, delivery: Delivery = 'sending', attachments: readonly MessageAttachment[] = [], waitsForTurn = false, timestamp?: number): void {
    if (this.items.has(clientPromptId)) return
    this.append({ kind: 'user', id: clientPromptId, text, timestamp, delivery, error: null, attachments, ...(waitsForTurn && { waitsForTurn }) })
    if (!waitsForTurn) {
      this.agentCards.closeTurn()
      this.finishStream()
      this.proseSinceUser = false
      this.lastResponseId = null
    }
  }

  setOptimisticAttachments(clientPromptId: string, attachments: readonly MessageAttachment[]): void {
    const item = this.items.get(clientPromptId)
    if (item?.kind !== 'user') return
    this.replace({ ...item, attachments })
  }

  dropOptimisticUser(clientPromptId: string): void {
    const item = this.items.get(clientPromptId)
    if (item?.kind !== 'user' || item.delivery !== 'sending') return
    this.items.delete(clientPromptId)
    this.removeFromOrder(clientPromptId)
  }

  markDelivery(clientPromptId: string, delivery: Delivery, error: string | null = null): void {
    const item = this.items.get(clientPromptId)
    if (item?.kind !== 'user') return
    if (item.delivery === delivery && item.error === error) return
    if (delivery === "sent" && item.delivery !== "sent") this.latestPromptId = item.id
    this.replace({ ...item, delivery, error })
  }

  setBackgroundWorkRunning(running: boolean, taskIds?: readonly string[], namedTasks?: readonly BackgroundTask[]): void {
    if (taskIds || !running) {
      this.backgroundTasks = running
        ? (taskIds ?? []).map(taskId => namedTasks?.find(task => task.taskId === taskId) ?? this.backgroundTasks.find(task => task.taskId === taskId) ?? {taskId})
        : []
      this.metaChanged = true
    }
    if (this.backgroundWorkRunning === running) return
    this.backgroundWorkRunning = running
    this.metaChanged = true
  }

  setStatus(status: SessionStatus): void {
    if (this.status === status) return
    this.status = status
    if (status !== 'connecting' && status !== 'running') this.setProviderStartup(null)
    if (status !== 'connecting') this.settleSetupCards(status)
    if (status === 'idle' || status === 'interrupted') this.finishStream()
    if (status === 'idle') this.clearRequests()
    if (status === 'interrupted') this.settleInterruptedTools()
    if (status !== 'running' && status !== 'connecting') this.dropRunningCompaction()
    if (status === 'running' || status === 'connecting') {
      this.permissions = this.permissions.filter((request) => !request.expired)
      this.setQuestions(this.questions.filter((question) => !question.expired))
    }
    this.metaChanged = true
  }

  private applyCompaction(event: Extract<WireNormalizedEvent, { type: 'context_compaction' }>): void {
    if (event.state === 'start') {
      if (this.runningCompactionId) return
      this.finishStream()
      const id = this.mintId('c')
      this.runningCompactionId = id
      this.append({ kind: 'compaction', id, compaction: { isRunning: true } })
      return
    }
    if (event.failed) {
      this.dropRunningCompaction()
      return
    }
    const compaction: ContextCompaction = {}
    if (event.trigger) compaction.trigger = event.trigger
    if (event.preTokens !== undefined) compaction.preTokens = event.preTokens
    if (event.postTokens !== undefined) compaction.postTokens = event.postTokens
    const runningId = this.runningCompactionId
    if (runningId) this.metaChanged = true
    this.runningCompactionId = null
    if (runningId && this.items.has(runningId)) {
      this.replace({ kind: 'compaction', id: runningId, compaction })
      return
    }
    const lastId = this.order.at(-1)
    const last = lastId ? this.items.get(lastId) : undefined
    if (last?.kind === 'compaction') {
      this.replace({
        ...last,
        compaction: event.preTokens !== undefined ? { ...last.compaction, ...compaction } : { ...compaction, ...last.compaction },
      })
      return
    }
    this.finishStream()
    this.append({ kind: 'compaction', id: this.mintId('c'), compaction })
  }

  private dropRunningCompaction(): void {
    const id = this.runningCompactionId
    if (!id) return
    this.runningCompactionId = null
    this.items.delete(id)
    this.removeFromOrder(id)
  }

  setRateLimit(info: RateLimitInfo | null): void {
    this.rateLimit = info
    this.metaChanged = true
  }

  setQueued(queued: readonly QueuedPrompt[]): void {
    this.queued = queued
    this.metaChanged = true
  }

  setReview(item: Extract<TranscriptItem, { kind: 'review' }>): void {
    if (this.items.has(item.id)) this.replace(item)
    else this.append(item)
  }

  addNotice(text: string, tone: 'error' | 'info'): void {
    this.finishStream()
    this.append({ kind: 'notice', id: this.mintId('n'), text, tone })
  }

  setPlanDecision(planId: string, decision: 'pending' | 'accepted' | 'rejected'): void {
    for (const [id, item] of this.items) {
      if (item.kind === 'plan' && item.planId === planId && item.decision !== decision) this.replace({ ...item, decision }, id)
    }
  }

  setWorktreeOfferResolution(offerId: string, resolution: WorktreeOfferResolution): void {
    for (const [id, item] of this.items) {
      if (item.kind === 'worktree_offer' && item.offerId === offerId) this.replace({ ...item, resolution }, id)
    }
  }

  takeChanges(): TranscriptChanges {
    const changes = { items: [...this.changedItems], order: this.orderChange, meta: this.metaChanged }
    this.changedItems.clear()
    this.orderChange = null
    this.metaChanged = false
    return changes
  }

  private applyReport(event: Extract<WireNormalizedEvent, { type: 'user_message' }>): void {
    const sources = relaySourcesOf(parseOrchestrationItems(event.text) ?? [])
    const id = event.clientPromptId ?? this.mintId('relay')
    if (sources.length && !this.items.has(id)) {
      this.finishStream()
      this.append({ kind: 'relay', id, sources, joinsTurn: this.agentCards.joinsTurn(sources) })
    }
  }

  private applyUserMessage(event: Extract<WireNormalizedEvent, { type: 'user_message' }>): void {
    if (event.via === 'question-answer') return
    if (event.via === 'session-report') return this.applyReport(event)
    if (isAgentNotice(event.text)) return this.addNotice(event.text, 'info')
    this.agentCards.closeTurn()
    this.finishStream()
    this.proseSinceUser = false
    this.lastResponseId = null
    if (event.clientPromptId) {
      this.queued = this.queued.filter((queued) => queued.clientPromptId !== event.clientPromptId)
      const existing = this.items.get(event.clientPromptId)
      if (existing?.kind === 'user') {
        if (existing.waitsForTurn) {
          this.removeFromOrder(existing.id)
          this.orderIds.push(existing.id)
          this.noteOrder('reset')
          this.replace({ ...existing, sender: event.sender, promptDelivery: event.delivery, via: event.via, ...(event.author && { author: event.author }), text: splitAttachedFiles(event.text).text, waitsForTurn: false })
        } else if (event.sender || event.via || event.author || event.delivery) {
          this.replace({ ...existing, sender: event.sender, promptDelivery: event.delivery, via: event.via, ...(event.author && { author: event.author }) })
        }
        this.markDelivery(event.clientPromptId, 'sent')
        return
      }
    }
    const backgroundCommand = event.via === 'background-command' ? backgroundCommandWake(event.text) : null
    if (backgroundCommand) {
      this.append({ kind: 'user', sender: event.sender, promptDelivery: event.delivery, via: event.via, id: event.clientPromptId ?? this.mintId('u'), text: event.text, delivery: 'sent', error: null, attachments: [], backgroundCommand })
      return
    }
    const { text, files } = splitAttachedFiles(event.text, event.attachedFilePaths)
    const attachments = [...promptImageAttachments(event.imageAttachments, event.imageAttachmentRefs), ...files]
    this.append({ kind: 'user', sender: event.sender, promptDelivery: event.delivery, ...(event.author && { author: event.author }), ...(event.suggestedBy && { suggestedBy: event.suggestedBy }), via: event.via, id: event.clientPromptId ?? this.mintId('u'), text, delivery: 'sent', error: null, attachments })
  }

  removeQuestion(questionId: string): void {
    const remaining = this.questions.filter((question) => question.questionId !== questionId)
    if (remaining.length === this.questions.length) return
    this.setQuestions(remaining)
    this.metaChanged = true
  }

  private resolveRequest(questionId: string, decision?: PermissionDecision): void {
    const before = this.permissions.length
    this.permissions = this.permissions.filter((request) => request.questionId !== questionId)
    if (this.permissions.length !== before) this.metaChanged = true
    this.removeQuestion(questionId)
    for (const [id, item] of this.items) {
      if (item.kind !== 'plan' || item.questionId !== questionId || item.decision !== 'pending') continue
      this.replace({ ...item, decision: decision === 'denied' ? 'rejected' : 'accepted' }, id)
    }
  }

  expireRequest(questionId: string, expiry: RequestExpiry): void {
    const permissions = this.permissions.map((request) => request.questionId === questionId ? { ...request, expired: expiry } : request)
    const questions = this.questions.map((question) =>
      question.questionId === questionId && (expiry === 'closed' || question.responseMode !== 'message') ? { ...question, expired: expiry } : question)
    if (permissions.some((request, index) => request !== this.permissions[index])
      || questions.some((question, index) => question !== this.questions[index])) this.metaChanged = true
    this.permissions = permissions
    this.setQuestions(questions)
  }

  private settleInterruptedTools(): void {
    for (const [id, item] of this.items) {
      if (item.kind !== 'tool' || item.status !== 'running') continue
      this.replace(item.subagent ? { ...item, status: 'error', report: item.report ?? 'Interrupted' } : { ...item, status: 'error' }, id)
    }
  }

  private clearRequests(): void {
    if (this.permissions.length === 0 && this.questions.every((question) => question.responseMode === 'message')) return
    this.permissions = []
    this.setQuestions(this.questions.filter((question) => question.responseMode === 'message'))
    this.metaChanged = true
  }

  private patchToolById(toolId: string, runningOnly: boolean, patch: (tool: Extract<TranscriptItem, { kind: 'tool' }>) => Extract<TranscriptItem, { kind: 'tool' }>): void {
    const id = this.toolRows.find(this, toolId, runningOnly)
    const item = id ? this.items.get(id) : undefined
    if (!id || item?.kind !== 'tool') return
    const next = patch(item)
    const body = savedTurnItems.get(item)
    if (body && next.input === item.input && next.toolName === item.toolName) savedTurnItems.set(next, body)
    this.replace(next, id)
    if (next.status === 'error' && this.heldTools.delete(id)) {
      if (this.collecting) this.collecting.push(id)
      else {
        this.orderIds.push(id)
        this.noteOrder('append')
      }
    }
  }

  private settleSetupCards(status: SessionStatus): void {
    for (const [id, item] of this.items) {
      if (item.kind !== 'setup' || item.card.status !== 'active') continue
      this.replace({ ...item, card: settleSetupCard(item.card, status) }, id)
    }
  }

  private childTranscript(toolId: string, apply: (child: TranscriptModel) => void): void {
    this.patchToolById(toolId, false, (tool) => {
      const children = tool.children ?? new TranscriptModel(`${this.sessionId}:${toolId}`)
      apply(children)
      return { ...tool, children, childCount: children.order.length }
    })
  }

  private applyActivity(activity: Activity): void {
    if (activity.kind === 'worktree_offer_decided') return this.setWorktreeOfferResolution(activity.offerId, activity.resolution)
    const item = activityItem(activity)
    if (!item || this.items.has(item.id)) return
    this.finishStream()
    const lastId = this.order.at(-1)
    const precedesPrompt = activity.kind === 'agent_switched' || activity.kind === 'forked' || activity.kind === 'codebase_formed' || activity.kind === 'moved_to_folder'
    if (precedesPrompt && lastId && this.items.get(lastId)?.kind === 'user') {
      this.items.set(item.id, item)
      this.orderIds.splice(this.orderIds.length - 1, 0, item.id)
      this.noteOrder('reset')
    } else this.append(item)
  }

  private invalidatePending(item: TranscriptItem): void {
    if (item.kind !== 'user' && item.kind !== 'plan' && item.kind !== 'setup') return
    this.pendingSnapshot = null
    this.metaChanged = true
  }

  private append(item: TranscriptItem): void {
    this.invalidatePending(item)
    if (item.timestamp === undefined) item.timestamp = Date.now()
    this.items.set(item.id, item)
    this.trackAgent(item)
    this.indexAgentTurn(item)
    this.orderIds.push(item.id)
    this.noteOrder('append')
  }

  private replace(item: TranscriptItem, id = item.id): void {
    this.invalidatePending(item)
    this.items.set(id, item)
    this.trackAgent(item)
    this.changedItems.add(id)
  }

  private mintId(prefix: string): string {
    return `${this.idPrefix}${prefix}${++this.nextId}`
  }
}

const DROPPED_WHILE_INTERRUPTED = new Set<WireNormalizedEvent['type']>([
  'text_chunk', 'assistant_message', 'thinking', 'tool_call', 'tool_call_update', 'tool_call_complete', 'tool_progress', 'plan',
])
