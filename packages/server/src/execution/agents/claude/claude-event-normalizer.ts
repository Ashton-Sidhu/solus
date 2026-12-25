import { FIVE_HOUR_WINDOW_MINS, WEEKLY_WINDOW_MINS, type BackgroundTaskKind, type ContextUsage, type NormalizedEvent, type PartialTurnUsage, type PermissionMode, type UsageData } from '@solus/contracts/types'
import type { ClaudeEvent, StreamEvent, InitEvent, StatusEvent, CompactBoundaryEvent, AssistantEvent, UserEvent, ResultEvent, RateLimitEvent, PermissionEvent, ContentDelta, ClaudeUsageData } from '@solus/contracts/claude-types'
import type { DigestWorkflow } from '@solus/contracts/session-digest'
import type { TurnNormalizer, TurnSummary } from '../turn-normalizer'
import { isRateLimitMessage, normalizeResetNumber } from '../../rate-limits'
import { isAuthFailureMessage, isClaudeLoginError } from '../auth-failure'
import { parentSubagentEvent, type SubagentTranscriptEvent } from '../subagent-events'
import { claudeToolResultText } from './claude-subagent-protocol'
import { storeToolResultImages } from '../../../data/assets/transcript-images'
import { toolResultMedia } from '../../../data/assets/tool-result-media'
import { catalogClaudeModelId } from './claude-models'
import { ClaudePartialToolInputs, type PendingToolInput } from './claude-partial-input'
import { z } from 'zod'

export const SDK_TO_UI_PERMISSION_MODE = {
  default: 'supervised',
  acceptEdits: 'accept-edits',
  auto: 'auto',
  bypassPermissions: 'full-access',
  plan: 'plan',
} satisfies Record<string, PermissionMode>

const permissionDenialSchema = z.object({
  tool_name: z.string().optional(),
  tool_use_id: z.string().optional(),
})
const permissionDenialsSchema = z.array(permissionDenialSchema)
const todoInputSchema = z.object({
  todos: z.array(z.object({
    content: z.string().optional(),
    status: z.string().optional(),
  })),
})
const exitPlanInputSchema = z.object({
  plan: z.string().optional(),
  planFilePath: z.string().optional(),
})
const permissionToolSchema = z.object({ id: z.string().optional() })

interface ClaudeTaskSystemEvent {
  subtype: string
  task_id?: string
  tool_use_id?: string
  description?: string
  usage?: {
    total_tokens?: number
    tool_uses?: number
    duration_ms?: number
  }
  last_tool_name?: string
  status?: string
  patch?: { status?: string }
  task_type?: string
  workflow_name?: string
  workflow_progress?: unknown
}

const workflowEntrySchema = z.discriminatedUnion('type', [
    z.object({ type: z.literal('workflow_phase'), index: z.number().int().nonnegative(), title: z.string() }),
    z.object({
      type: z.literal('workflow_agent'), index: z.number().int().nonnegative(), label: z.string(),
      state: z.enum(['queued', 'start', 'done', 'error']), phaseIndex: z.number().int().nonnegative().optional(),
      phaseTitle: z.string().optional(), attempt: z.number().int().positive().optional(), startedAt: z.number().optional(),
    }),
])

function workflowProgress(message: ClaudeTaskSystemEvent): DigestWorkflow | undefined {
  const entries = message.workflow_progress
  if (!Array.isArray(entries)) return undefined
  const result: DigestWorkflow = { phases: [], agents: [] }
  for (const entry of entries.slice(0, 256)) {
    const parsed = workflowEntrySchema.safeParse(entry)
    if (!parsed.success) continue
    if (parsed.data.type === 'workflow_phase') {
      result.phases.push({ index: parsed.data.index, title: parsed.data.title.slice(0, 240) })
    } else {
      const { index, label, state, phaseIndex, phaseTitle, attempt, startedAt } = parsed.data
      result.agents.push({
        index, label: label.slice(0, 240), phaseIndex, phaseTitle: phaseTitle?.slice(0, 240), attempt,
        state: state === 'done' ? 'completed' : state === 'error' ? 'failed' : state === 'start' && startedAt !== undefined ? 'running' : 'queued',
      })
    }
  }
  return result
}

const AWAITABLE_TASK_TYPES = new Set(['local_bash', 'monitor_mcp', 'monitor_ws'])

function backgroundTaskKind(taskType: string | undefined): BackgroundTaskKind | undefined {
  if (taskType === 'local_bash') return 'command'
  if (taskType?.startsWith('monitor_')) return 'monitor'
  if (taskType === 'local_agent' || taskType === 'remote_agent') return 'subagent'
  if (taskType === 'local_workflow') return 'workflow'
  return undefined
}

function normalize(
  raw: ClaudeEvent,
  pendingToolInputs: Map<number, PendingToolInput>,
  thinkingBlocks: Map<number, string>,
  partialInputs: ClaudePartialToolInputs,
): NormalizedEvent[] {
  switch (raw.type) {
    case 'system':
      return normalizeSystem(raw as InitEvent | StatusEvent | CompactBoundaryEvent)

    case 'stream_event':
      return normalizeStreamEvent(raw as StreamEvent, pendingToolInputs, thinkingBlocks, partialInputs)

    case 'assistant':
      return normalizeAssistant(raw as AssistantEvent)

    case 'user':
      return normalizeUser(raw as UserEvent)

    case 'result':
      return normalizeResult(raw as ResultEvent)

    case 'rate_limit_event':
      return normalizeRateLimit(raw as RateLimitEvent)

    case 'permission_request':
      return normalizePermission(raw as PermissionEvent)

    default:
      return []
  }
}

export class ClaudeTurnNormalizer implements TurnNormalizer<ClaudeEvent> {
  private interrupted = false
  private forkPointId: string | undefined
  private readonly turnSummary: TurnSummary = {
    toolCallCount: 0,
    sawRateLimit: false,
    sawProtocolError: false,
    permissionDenials: [],
  }
  private readonly pendingToolInputs = new Map<number, PendingToolInput>()
  private thinkingMessageId: string | undefined
  private readonly thoughtIds = new Map<number, string>()
  private readonly snapshotOffsets = new Map<string, number>()
  private readonly snapshotBases = new Map<string, number>()
  private readonly lastThoughtUpdate = new Map<string, number>()
  private readonly lastThoughtLength = new Map<string, number>()
  private readonly thinkingBlocks = new Map<number, string>()
  private readonly childThinkingBlocks = new Map<string, Map<number, string>>()
  private readonly partialInputs: ClaudePartialToolInputs
  private readonly launchByTask = new Map<string, string>()
  private readonly launchByResumeCall = new Map<string, string>()
  private readonly subagentToolIds = new Set<string>()
  private readonly taskStopToolIds = new Set<string>()
  private isCompacting = false
  private readonly advisorUsage = new Map<string, UsageData>()
  private readonly messageUsage = new Map<string, UsageData>()
  private earlierSegmentsUsage: UsageData = {}
  private lastTotalUsd: number | undefined
  private runCostUsd: number | undefined
  private loginRefused = false

  constructor(mcpAppTools?: ReadonlySet<string>, now?: () => number) {
    this.partialInputs = new ClaudePartialToolInputs(mcpAppTools, now)
  }

  get summary(): TurnSummary {
    return this.turnSummary
  }

  push(raw: ClaudeEvent): NormalizedEvent[] {
    if (this.interrupted) return []

    const events: NormalizedEvent[] = []

    if (raw.type === 'result') {
      const denials = permissionDenialsSchema.safeParse(raw.permission_denials)
      if (denials.success && denials.data.length > 0) {
        this.turnSummary.permissionDenials = denials.data.map((denial) => ({
          tool_name: denial.tool_name || '',
          tool_use_id: denial.tool_use_id || '',
        }))
      }
    }

    if (raw.type === 'assistant') {
      // SAFETY: raw.type === 'assistant' was checked above.
      const { message, parent_tool_use_id, error } = raw as AssistantEvent
      if (!parent_tool_use_id && isClaudeLoginError(error)) this.loginRefused = true
      if (!parent_tool_use_id && message?.id) {
        this.advisorUsage.set(message.id, advisorUsageFrom(message.usage))
        this.messageUsage.set(message.id, normalizeClaudeUsage(message.usage))
      }
      if (!parent_tool_use_id && message?.model && message.model !== '<synthetic>') {
        this.turnSummary.executedModel = catalogClaudeModelId(message.model)
      }
    }

    let thinkingBlocks = this.thinkingBlocks
    if (raw.type === 'stream_event') {
      const parent = (raw as StreamEvent).parent_tool_use_id
      if (parent) {
        thinkingBlocks = this.childThinkingBlocks.get(parent) ?? new Map<number, string>()
        this.childThinkingBlocks.set(parent, thinkingBlocks)
      }
    }
    const normalized = normalize(raw, this.pendingToolInputs, thinkingBlocks, this.partialInputs)
    if (raw.type === 'result' && this.loginRefused) {
      for (const event of normalized) if (event.type === 'error') event.kind = 'auth'
    }
    if (raw.type === 'stream_event') {
      const frame = raw as StreamEvent
      const sub = frame.event
      if (sub?.type === 'message_start' && !frame.parent_tool_use_id) {
        this.thinkingMessageId = sub.message.id
        this.thoughtIds.clear()
        this.lastThoughtLength.clear()
      } else if (sub && 'index' in sub && this.thinkingMessageId && !frame.parent_tool_use_id) {
        if (sub.type === 'content_block_start' && sub.content_block.type === 'thinking') {
          this.thoughtIds.set(sub.index, this.thinkingMessageId + ':' + this.thoughtIds.size)
        }
        const id = this.thoughtIds.get(sub.index)
        if (id) {
          for (const event of normalized) if (event.type === 'thinking') event.thoughtId = id
          const text = this.thinkingBlocks.get(sub.index)
          const sentLen = this.lastThoughtLength.get(id) ?? 0
          if (text && text.length > sentLen && Date.now() - (this.lastThoughtUpdate.get(id) ?? 0) >= 100) {
            this.lastThoughtUpdate.set(id, Date.now())
            this.lastThoughtLength.set(id, text.length)
            if (sentLen > 0) {
              normalized.push({ type: 'thinking', state: 'update', thoughtId: id, text: text.slice(sentLen), delta: true })
            } else {
              normalized.push({ type: 'thinking', state: 'update', thoughtId: id, text })
            }
          }
        }
      }
    } else if (raw.type === 'assistant') {
      const frame = raw as AssistantEvent
      if (!frame.parent_tool_use_id && frame.message?.model !== '<synthetic>'
        && normalized.some((event) => event.type === 'assistant_message')) {
        this.forkPointId = frame.uuid
      }
      if (frame.message?.id && !frame.parent_tool_use_id) {
        const blocks = frame.message.content?.filter(block => block.type === 'thinking') ?? []
        const base = this.snapshotBases.get(frame.uuid) ?? this.snapshotOffsets.get(frame.message.id) ?? 0
        if (blocks.length) {
          this.snapshotBases.set(frame.uuid, base)
          this.snapshotOffsets.set(frame.message.id, Math.max(base + blocks.length, this.snapshotOffsets.get(frame.message.id) ?? 0))
          for (let index = blocks.length - 1; index >= 0; index--) {
            const block = blocks[index]!
            if (block.thinking) normalized.unshift({
              type: 'thinking', state: 'update', thoughtId: frame.message.id + ':' + (base + index),
              savedThoughtId: frame.uuid + ':' + index, text: block.thinking,
            })
          }
        }
      }
    }
    const failedTurnUsage = raw.type === 'result' ? this.failedTurnUsage(raw as ResultEvent) : null
    if (failedTurnUsage) normalized.push(failedTurnUsage)
    const forkPointId = this.forkPointId
    if (raw.type === 'result') this.forkPointId = undefined
    if (this.isCompacting && isBareIdleStatus(raw)) {
      normalized.push({ type: 'context_compaction', state: 'stop', trigger: 'auto', failed: true })
    }
    for (const event of normalized) {
      if (event.type === 'background_task_started' && event.kind === 'subagent' && event.toolUseId) {
        const launch = this.launchByTask.get(event.taskId)
        if (launch && launch !== event.toolUseId) {
          events.push({ type: 'subagent_running', toolUseId: launch })
          this.launchByResumeCall.set(event.toolUseId, launch)
          event.toolUseId = launch
        } else if (this.subagentToolIds.has(event.toolUseId)) {
          this.launchByTask.set(event.taskId, event.toolUseId)
        }
      } else if (event.type === 'background_task_progress' || event.type === 'background_task_settled') {
        const launch = this.launchByTask.get(event.taskId)
        if (launch) event.toolUseId = launch
      } else if ('parentToolUseId' in event && event.parentToolUseId) {
        const launch = this.launchByResumeCall.get(event.parentToolUseId)
        if (launch) {
          if (event.type === 'tool_result' && event.toolUseId === event.parentToolUseId) event.toolUseId = launch
          event.parentToolUseId = launch
        }
      }
      if (event.type === 'task_complete') {
        if (forkPointId) event.forkPointId = forkPointId
        // SAFETY: only a result message normalizes to task_complete.
        event.costUsd = this.takeRunCostUsd(raw as ResultEvent)
        for (const advisor of this.advisorUsage.values()) event.usage = addUsage(event.usage, advisor)
        this.advisorUsage.clear()
        event.usage = addUsage(event.usage, this.earlierSegmentsUsage)
        this.earlierSegmentsUsage = {}
        this.messageUsage.clear()
      }
      if (event.type === 'context_compaction') this.isCompacting = event.state === 'start'
      if (event.type === 'tool_call' && event.toolId) {
        if (event.isSubagent) this.subagentToolIds.add(event.toolId)
        if (event.toolName === 'TaskStop') this.taskStopToolIds.add(event.toolId)
      } else if (
        event.type === 'tool_result'
        && !event.isAsyncLaunch
        && this.subagentToolIds.delete(event.toolUseId)
      ) {
        event.isSubagentReport = true
      }
    }
    events.push(...normalized)

    if (raw.type === 'user') {
      const settled = this.settlementForStoppedTask(raw as UserEvent)
      if (settled) events.push(settled)
    }
    return this.emit(events)
  }

  interrupt(): void {
    this.interrupted = true
  }

  private failedTurnUsage(result: ResultEvent): NormalizedEvent | null {
    if (isAbortSeamResult(result)) {
      this.earlierSegmentsUsage = addUsage(this.earlierSegmentsUsage, this.takeSegmentUsage(result))
      this.takeRunCostUsd(result)
      return null
    }
    if (!result.is_error && result.subtype === 'success') return null
    return this.takeUnreportedUsage(result)
  }

  takeUnreportedUsage(result?: ResultEvent): NormalizedEvent | null {
    let usage = addUsage(this.earlierSegmentsUsage, this.takeSegmentUsage(result))
    for (const advisor of this.advisorUsage.values()) usage = addUsage(usage, advisor)
    this.advisorUsage.clear()
    this.earlierSegmentsUsage = {}
    if (usageTokens(usage) === 0) return null

    const partialTurn: PartialTurnUsage = { usage }
    const costUsd = result ? this.takeRunCostUsd(result) : this.runCostUsd
    if (costUsd !== undefined) partialTurn.costUsd = costUsd
    if (result?.duration_ms) partialTurn.durationMs = result.duration_ms
    return { type: 'usage', partialTurn }
  }

  /**
   * What this run has cost so far. Claude's total belongs to the session: a resumed or forked run starts from
   * the total its transcript saved, and /clear starts it again from 0. There, only the model usage since the
   * last result is the run's own. Claude Code older than 2.1.314 does not send it, so the cost stays unknown.
   */
  private takeRunCostUsd(result: ResultEvent): number | undefined {
    const totalUsd = result.total_cost_usd
    if (!totalUsd && result.is_error) return this.runCostUsd
    const lastTotalUsd = this.lastTotalUsd
    const spentUsd = lastTotalUsd !== undefined && totalUsd >= lastTotalUsd ? totalUsd - lastTotalUsd : costSinceLastResult(result)
    if (spentUsd === undefined) return this.runCostUsd
    this.lastTotalUsd = totalUsd
    this.runCostUsd = (this.runCostUsd ?? 0) + spentUsd
    return this.runCostUsd
  }

  private takeSegmentUsage(result?: ResultEvent): UsageData {
    const reported = result ? normalizeClaudeUsage(result.usage) : {}
    let usage: UsageData = {}
    if (usageTokens(reported) > 0) usage = reported
    else for (const call of this.messageUsage.values()) usage = addUsage(usage, call)
    this.messageUsage.clear()
    return usage
  }

  private emit(events: NormalizedEvent[]): NormalizedEvent[] {
    for (const event of events) {
      if (event.type === 'tool_call') this.turnSummary.toolCallCount++
      if (event.type === 'rate_limit' && event.status !== 'allowed') {
        this.turnSummary.sawRateLimit = true
      }
    }
    return events
  }

  private settlementForStoppedTask(event: UserEvent): NormalizedEvent | null {
    const taskId = event.tool_use_result?.task_id
    const content = event.message?.content
    if (!taskId || !Array.isArray(content)) return null
    for (const block of content) {
      if (block.type !== 'tool_result' || !block.tool_use_id || block.is_error) continue
      if (!this.taskStopToolIds.delete(block.tool_use_id)) continue
      return { type: 'background_task_settled', taskId, status: 'stopped' }
    }
    return null
  }
}

function isBareIdleStatus(raw: ClaudeEvent): boolean {
  if (raw.type !== 'system' || raw.subtype !== 'status') return false
  const status = raw as StatusEvent
  return status.status === null && status.compact_result === undefined && status.permissionMode === undefined
}

function normalizeSystem(event: InitEvent | StatusEvent | CompactBoundaryEvent): NormalizedEvent[] {
  const sys = event as ClaudeTaskSystemEvent
  if (sys.subtype === 'task_started' && sys.task_id) {
    const started: Extract<NormalizedEvent, { type: 'background_task_started' }> = { type: 'background_task_started', taskId: sys.task_id, toolUseId: sys.tool_use_id }
    if (sys.task_type && AWAITABLE_TASK_TYPES.has(sys.task_type)) started.awaitable = true
    const kind = backgroundTaskKind(sys.task_type)
    if (kind) started.kind = kind
    if (sys.description?.trim()) started.description = sys.description.trim().slice(0, 240)
    if (sys.task_type === 'local_workflow' || sys.task_type === 'local_agent') {
      const kind = sys.task_type === 'local_workflow' ? 'workflow' : 'subagent'
      started.lineageTask = { kind, title: (sys.workflow_name || sys.description || (kind === 'workflow' ? 'Workflow' : 'Sub-agent')).slice(0, 240) }
    }
    return [started]
  }
  if (sys.subtype === 'task_progress' && sys.task_id) {
    const workflow = workflowProgress(sys)
    return [{
      type: 'background_task_progress',
      taskId: sys.task_id,
      toolUseId: sys.tool_use_id,
      description: sys.description,
      toolUses: sys.usage?.tool_uses,
      totalTokens: sys.usage?.total_tokens,
      durationMs: sys.usage?.duration_ms,
      lastToolName: sys.last_tool_name,
      ...(workflow && { workflow }),
    }]
  }
  if (sys.subtype === 'task_updated' && sys.task_id) {
    const patchStatus = sys.patch?.status
    if (patchStatus === 'completed' || patchStatus === 'failed' || patchStatus === 'killed') {
      return [{ type: 'background_task_settled', taskId: sys.task_id, status: patchStatus, toolUseId: sys.tool_use_id }]
    }
    return []
  }
  if (sys.subtype === 'task_notification' && sys.task_id) {
    const status = sys.status === 'failed' || sys.status === 'stopped' ? sys.status : 'completed'
    return [{ type: 'background_task_settled', taskId: sys.task_id, status, toolUseId: sys.tool_use_id }]
  }

  if (event.subtype === 'init') {
    const init = event as InitEvent
    return [{
      type: 'session_init',
      sessionId: init.session_id,
      model: init.model || 'unknown',
      skills: init.skills || [],
    }]
  }

  if (event.subtype === 'status') {
    const status = event as StatusEvent
    const events: NormalizedEvent[] = []
    if (status.status === 'compacting') {
      events.push({ type: 'context_compaction', state: 'start', trigger: 'auto' })
    } else if (status.compact_result) {
      const stop: Extract<NormalizedEvent, { type: 'context_compaction' }> = { type: 'context_compaction', state: 'stop', trigger: 'auto' }
      if (status.compact_result === 'failed') stop.failed = true
      events.push(stop)
    }
    const uiMode = status.permissionMode ? SDK_TO_UI_PERMISSION_MODE[status.permissionMode] : undefined
    if (uiMode) events.push({ type: 'permission_mode_changed', permissionMode: uiMode })
    return events
  }

  if (event.subtype === 'compact_boundary') {
    const compaction: Extract<NormalizedEvent, { type: 'context_compaction' }> = {
      type: 'context_compaction',
      state: 'stop',
      trigger: event.compact_metadata.trigger,
    }
    if (event.compact_metadata.duration_ms !== undefined) {
      compaction.durationMs = event.compact_metadata.duration_ms
    }
    compaction.preTokens = event.compact_metadata.pre_tokens
    if (event.compact_metadata.post_tokens !== undefined) {
      compaction.postTokens = event.compact_metadata.post_tokens
    }
    return [compaction]
  }

  return []
}

function normalizeStreamEvent(
  event: StreamEvent,
  pendingToolInputs: Map<number, PendingToolInput>,
  thinkingBlocks: Map<number, string>,
  partialInputs: ClaudePartialToolInputs,
): NormalizedEvent[] {
  const sub = event.event
  if (!sub) return []

  const parentToolUseId = event.parent_tool_use_id || undefined
  const events = normalizeStreamSub(sub, pendingToolInputs, thinkingBlocks)
  if (parentToolUseId) return events.map((normalized) => parentSubagentEvent(normalized, parentToolUseId))
  const partial = partialInputs.follow(sub, pendingToolInputs)
  return partial ? [...events, partial] : events
}

function normalizeStreamSub(
  sub: NonNullable<StreamEvent['event']>,
  pendingToolInputs: Map<number, PendingToolInput>,
  thinkingBlocks: Map<number, string>,
): SubagentTranscriptEvent[] {
  switch (sub.type) {
    case 'content_block_start': {
      if (sub.content_block.type === 'thinking') {
        thinkingBlocks.set(sub.index, sub.content_block.thinking ?? '')
        return [{ type: 'thinking', state: 'start' }]
      }
      if (sub.content_block.type === 'tool_use') {
        pendingToolInputs.set(sub.index, { toolId: sub.content_block.id || '', input: '' })
        const toolName = sub.content_block.name || 'unknown'
        const baseToolName = toolName.slice(toolName.lastIndexOf('.') + 1)
        return [{
          type: 'tool_call',
          toolName,
          toolId: sub.content_block.id || '',
          index: sub.index,
          ...(baseToolName === 'codex_subagent'
            ? { isSubagent: true, subagentType: 'codex' as const }
            : baseToolName === 'claude_subagent' || toolName === 'Task' || toolName === 'Agent'
              ? { isSubagent: true, subagentType: 'claude' as const }
              : {}),
        }]
      }
      return []
    }

    case 'content_block_delta': {
      const delta = sub.delta as ContentDelta
      if (delta.type === 'text_delta') {
        return [{ type: 'text_chunk', text: delta.text }]
      }
      if (delta.type === 'input_json_delta') {
        const pending = pendingToolInputs.get(sub.index)
        if (pending) pending.input += delta.partial_json
        return []
      }
      appendThought(thinkingBlocks, sub.index, delta)
      return []
    }

    case 'content_block_stop': {
      const thinkingStop = closeThinkingBlock(thinkingBlocks, sub.index)
      if (thinkingStop) return [thinkingStop]
      const pending = pendingToolInputs.get(sub.index)
      pendingToolInputs.delete(sub.index)
      if (!pending?.toolId) return []
      const event: NormalizedEvent = {
        type: 'tool_call_complete',
        index: sub.index,
        toolId: pending.toolId,
      }
      if (pending.input) event.toolInput = pending.input
      return [event]
    }

    case 'message_start':
      pendingToolInputs.clear()
      thinkingBlocks.clear()
      return []

    case 'message_delta':
    case 'message_stop':
      return []

    default:
      return []
  }
}

function appendThought(thinkingBlocks: Map<number, string>, index: number, delta: ContentDelta): void {
  if (delta.type !== 'thinking_delta') return
  const thought = thinkingBlocks.get(index)
  if (thought !== undefined) thinkingBlocks.set(index, thought + delta.thinking)
}

function closeThinkingBlock(
  thinkingBlocks: Map<number, string>,
  index: number,
): Extract<NormalizedEvent, { type: 'thinking' }> | null {
  const thought = thinkingBlocks.get(index)
  if (thought === undefined) return null
  thinkingBlocks.delete(index)
  const event: Extract<NormalizedEvent, { type: 'thinking' }> = { type: 'thinking', state: 'stop' }
  const text = thought.trim()
  if (text) event.text = text
  return event
}

function normalizeAssistant(event: AssistantEvent): NormalizedEvent[] {
  const parentToolUseId = event.parent_tool_use_id || undefined
  const events: NormalizedEvent[] = []

  if (!parentToolUseId) {
    const context = contextUsageFrom(event.message?.usage)
    if (context) events.push({ type: 'usage', context })
  }

  const content = event.message?.content
  if (Array.isArray(content)) {
    const text = content
      .filter((block) => block.type === 'text' && block.text)
      .map((block) => block.text!)
      .join('')
      .trim()
    if (text) {
      events.push(parentToolUseId
        ? { type: 'assistant_message', text, parentToolUseId }
        : { type: 'assistant_message', text })
    }

    content.forEach((block, index) => {
      if (block.type === 'tool_use' && block.name === 'TodoWrite') {
        const parsed = todoInputSchema.safeParse(block.input)
        if (parsed.success) {
          events.push({
            type: 'progress',
            todos: parsed.data.todos.map((todo) => ({
              content: todo.content || '',
              status: todo.status || 'pending',
            })),
            parentToolUseId,
          })
        }
      }

      if (block.type === 'tool_use' && parentToolUseId) {
        events.push({
          type: 'tool_call',
          toolName: block.name || 'unknown',
          toolId: block.id || '',
          index,
          toolInput: block.input !== undefined ? JSON.stringify(block.input) : '',
          parentToolUseId,
        })
      }
    })
  }

  return events
}

function normalizeUser(event: UserEvent): NormalizedEvent[] {
  const parentToolUseId = event.parent_tool_use_id || undefined
  const content = event.message?.content
  if (!Array.isArray(content)) return []

  const isAsyncLaunch = event.tool_use_result?.status === 'async_launched' || event.tool_use_result?.isAsync === true

  const events: NormalizedEvent[] = []
  for (const block of content) {
    if (block.type !== 'tool_result' || !block.tool_use_id) continue
    const result: NormalizedEvent = {
      type: 'tool_result',
      toolUseId: block.tool_use_id,
      content: claudeToolResultText(block.content),
      isError: block.is_error,
      parentToolUseId,
    }
    if (isAsyncLaunch) result.isAsyncLaunch = true
    const toolImages = storeToolResultImages(block.content)
    if (toolImages) result.toolImages = toolImages
    Object.assign(result, toolResultMedia(result.content))
    events.push(result)
  }
  return events
}

export function isAbortSeamResult(event: ResultEvent): boolean {
  return event.terminal_reason === 'aborted_streaming'
    || event.terminal_reason === 'aborted_tools'
}

function resultErrorMessage(event: ResultEvent): string {
  const errors = event.errors?.filter(Boolean).join('\n')
  if (errors) return errors
  if (event.result) return event.result
  return event.terminal_reason
    ? `${event.subtype} (${event.terminal_reason})`
    : event.subtype
}

function normalizeResult(event: ResultEvent): NormalizedEvent[] {
  if (isAbortSeamResult(event)) return []

  if (event.is_error || event.subtype !== 'success') {
    const message = resultErrorMessage(event)
    if (isRateLimitMessage(message)) {
      return [{ type: 'rate_limit', status: 'limited', resetsAt: null, rateLimitType: 'Claude', isUsingOverage: false }]
    }
    const failure: NormalizedEvent = { type: 'error', message, isError: true, sessionId: event.session_id }
    if (event.subtype === 'error_max_structured_output_retries') failure.kind = 'structured_output'
    else if (isAuthFailureMessage(message)) failure.kind = 'auth'
    return [failure]
  }

  const parsedDenials = permissionDenialsSchema.safeParse(event.permission_denials)
  const denials = parsedDenials.success
    ? parsedDenials.data.map((denial) => ({
        toolName: denial.tool_name || '',
        toolUseId: denial.tool_use_id || '',
      }))
    : undefined

  const completed: NormalizedEvent = {
    type: 'task_complete',
    result: event.structured_output ? JSON.stringify(event.structured_output) : event.result || '',
    durationMs: event.duration_ms || 0,
    numTurns: event.num_turns || 0,
    usage: normalizeClaudeUsage(event.usage),
    sessionId: event.session_id,
  }
  if (denials && denials.length > 0) completed.permissionDenials = denials
  return [completed]
}

function costSinceLastResult(result: ResultEvent): number | undefined {
  const usage = result.model_usage_since_last_result
  return usage && Object.values(usage).reduce((sum, model) => sum + model.costUSD, 0)
}

function contextUsageFrom(usage: ClaudeUsageData | undefined): ContextUsage | null {
  if (!usage) return null
  const inputTokens = usage.input_tokens ?? 0
  const cacheReadTokens = usage.cache_read_input_tokens ?? 0
  const cacheCreationTokens = usage.cache_creation_input_tokens ?? 0
  const usedTokens = inputTokens + cacheReadTokens + cacheCreationTokens
  if (usedTokens <= 0) return null
  return { usedTokens, inputTokens, cacheReadTokens, cacheCreationTokens }
}

function normalizeClaudeUsage(usage: ClaudeUsageData | undefined): UsageData {
  if (!usage) return {}
  return {
    inputTokens: usage.input_tokens,
    outputTokens: usage.output_tokens,
    cacheReadTokens: usage.cache_read_input_tokens,
    cacheCreationTokens: usage.cache_creation_input_tokens,
    reasoningTokens: usage.reasoning_output_tokens,
  }
}

function advisorUsageFrom(usage: ClaudeUsageData | undefined): UsageData {
  let advisor: UsageData = {}
  for (const iteration of usage?.iterations ?? []) {
    if (iteration.type !== 'advisor_message') continue
    advisor = addUsage(advisor, normalizeClaudeUsage(iteration))
  }
  return advisor
}

function usageTokens(usage: UsageData): number {
  return (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0) + (usage.cacheReadTokens ?? 0) + (usage.cacheCreationTokens ?? 0)
}

function addUsage(total: UsageData, extra: UsageData): UsageData {
  const sum = { ...total }
  for (const key of ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheCreationTokens', 'reasoningTokens'] as const) {
    if (extra[key] !== undefined) sum[key] = (sum[key] ?? 0) + extra[key]
  }
  return sum
}

function claudeWindowDurationMins(rateLimitType: string): number | null {
  const name = rateLimitType.replace(/[\s_-]/g, '').toLowerCase()
  if (name === 'fivehour' || name === 'session' || name === '5h') return FIVE_HOUR_WINDOW_MINS
  if (name === 'sevenday' || name === 'weekly' || name === 'week' || name === '7d') return WEEKLY_WINDOW_MINS
  return null
}

function normalizeRateLimit(event: RateLimitEvent): NormalizedEvent[] {
  const info = event.rate_limit_info
  if (!info) return []
  const resetsAt = normalizeResetNumber(info.resetsAt)
  if (!resetsAt) return []

  const windowDurationMins = claudeWindowDurationMins(info.rateLimitType)
  const events: NormalizedEvent[] = windowDurationMins === null ? [] : [{
    type: 'usage_limits',
    windows: [{ windowDurationMins, usedPercent: null, resetsAt: resetsAt * 1000 }],
  }]

  if (info.status === 'allowed_warning') return events

  events.push({
    type: 'rate_limit',
    status: info.status,
    resetsAt,
    rateLimitType: info.rateLimitType,
    windowDurationMins: windowDurationMins ?? undefined,
    isUsingOverage: info.isUsingOverage,
  })
  return events
}

function normalizePermission(event: PermissionEvent): NormalizedEvent[] {
  const toolName = event.tool?.name || 'unknown'
  const toolUseId = permissionToolSchema.parse(event.tool || {}).id || undefined

  if (toolName === 'ExitPlanMode') {
    const input = exitPlanInputSchema.parse(event.tool?.input || {})
    const plan = input.plan || ''
    const planFilePath = input.planFilePath || ''
    if (plan) {
      return [{
        type: 'plan',
        planContent: plan,
        planFilePath,
        questionId: event.question_id,
        planToolUseId: toolUseId || '',
        options: (event.options || []).map((o) => ({
          id: o.id,
          label: o.label,
          kind: o.kind,
        })),
      }]
    }
  }

  return [{
    type: 'permission_request',
    questionId: event.question_id,
    toolName,
    toolUseId,
    toolDescription: event.tool?.description,
    toolInput: event.tool?.input,
    options: (event.options || []).map((o) => ({
      id: o.id,
      label: o.label,
      kind: o.kind,
    })),
  }]
}
