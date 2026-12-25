import { hostname } from 'node:os'
import { z } from 'zod'
import { basename } from 'node:path'
import { ROOT_CONTEXT, context, createContextKey, trace, type Context, type Span } from '@opentelemetry/api'
import { runtimeModelVariant, type NormalizedEvent, type PromptSource, type UsageData } from '@solus/contracts/types'
import { createLogger } from '../../logger'
import { hostOperatingSystem } from '../../platform/host-operating-system'
import { modelTokenCostUsd } from './model-pricing'
import {
  SPAN_KINDS,
  SPAN_SERVICES,
  type SpanAttributes,
  type SpanDimensions,
  type SpanKind,
  type SpanStatus,
} from '../../data/insights/registries'
import {
  applyTaskCompleteAttrs,
  capped,
  cappedAttrs,
  copyUsage,
  setUsageAttrs,
  spanStatusForToolOutcome,
  terminalOutcome,
  usageDelta,
  type TurnOutcome,
} from './session-emitter-support'
import { endSolusSpan, startSolusSpan, updateOpenTurn } from './tracer'
export type { TurnOutcome } from './session-emitter-support'

const PROMPT_LIMIT = 4 * 1024
const TOOL_INPUT_LIMIT = 8 * 1024
const SYSTEM_PROMPT_LIMIT = 16 * 1024
const RESPONSE_LIMIT = 8 * 1024


const EXECUTION_HOSTNAME = hostname()
const EXECUTION_HOST_OS = hostOperatingSystem()

const log = createLogger('SessionEmitter', 'session-emitter.ts')

class DispatchScope {
  open = true

  constructor(
    readonly emitter: SessionEmitter,
    readonly sessionId: string,
    readonly traceId: string,
    readonly step: string,
  ) {}
}

const DISPATCH_SCOPE = createContextKey('solus.dispatch_scope')

function toolCallAttrs(parentToolUseId: string | undefined, isSubagent: boolean): SpanAttributes {
  const attrs: SpanAttributes = { isSubagent }
  if (parentToolUseId) attrs.parentToolUseId = parentToolUseId
  return attrs
}

function backgroundTaskAttrs(toolUseId: string | undefined): SpanAttributes {
  const attrs: SpanAttributes = { blocking: false }
  if (toolUseId) attrs.toolUseId = toolUseId
  return attrs
}

function activeDispatchScope(): DispatchScope | undefined {
  const scope = context.active().getValue(DISPATCH_SCOPE)
  return scope instanceof DispatchScope ? scope : undefined
}

export function dispatchStep<T>(
  name: string,
  attrs: SpanAttributes,
  run: (annotate: (extra: SpanAttributes) => void) => Promise<T>,
): Promise<T> {
  const scope = activeDispatchScope()
  if (!scope?.open) return run(() => {})
  return scope.emitter.withStep(scope, name, attrs, run)
}

export function annotateDispatch(attrs: SpanAttributes): void {
  const scope = activeDispatchScope()
  if (!scope?.open || !scope.step) return
  trace.getSpan(context.active())?.setAttributes(cappedAttrs(attrs))
}

export function dispatchStepSync<T>(name: string, attrs: SpanAttributes, run: () => T): T {
  const scope = activeDispatchScope()
  if (!scope?.open) return run()
  return scope.emitter.withStepSync(scope, name, attrs, run)
}

export interface TurnDimensions {
  provider: string
  model: string
  contextWindow?: number | null
  requestedModel?: string
  projectRoot: string
  origin: PromptSource
  reasoningEffort?: string
  taskId?: string
  automationId?: string
  automationName?: string
  taskTitle?: string
  branch?: string
  isResume: boolean
  organizationId?: string
}

interface OpenSpan {
  span: Span
  startedAt: number
  endedAt?: number
}

interface TurnState {
  sessionId: string
  traceId: string
  startedAt: number
  root: Span
  rootContext: Context
  setup: OpenSpan
  setupContext: Context
  setupEndedAt?: number
  dimensions?: TurnDimensions
  spanDimensions: SpanDimensions
  observedModel?: string
  rootAttrs: SpanAttributes
  openSpans: Map<string, OpenSpan>
  toolSpans: Map<string, OpenSpan>
  toolNames: Map<string, string>
  toolInputStartedAt: Map<string, number>
  toolExecutionStartedAt: Map<string, number>
  toolsWaitingForPermission: Set<string>
  permissionOptions: Map<string, Set<string>>
  permissionToolKeys: Map<string, string>
  rateLimitKey?: string
  terminalStatus?: SpanStatus
  terminalAt?: number
  latestCodexUsage?: UsageData
  codexUsageBaseline?: UsageData
  taskComplete?: Extract<NormalizedEvent, { type: 'task_complete' }>
  lastAssistantText?: string
  streamedAssistantText?: string
  streamedAssistantChars?: number
  firstProviderEventAt?: number
  lastProviderEventAt?: number
  providerCompletedAt?: number
}


function attributionDimensions(actor: { userId: string; email?: string } | undefined, organizationId: string | undefined): Pick<SpanDimensions, 'userId' | 'userEmail' | 'organizationId'> {
  const dimensions: Pick<SpanDimensions, 'userId' | 'userEmail' | 'organizationId'> = {}
  if (actor?.userId) dimensions.userId = actor.userId
  if (actor?.email) dimensions.userEmail = actor.email
  if (organizationId) dimensions.organizationId = organizationId
  return dimensions
}

const TURN_COST_SCHEMA = z.number().finite().nonnegative()
const TURN_CONTEXT_SCHEMA = z.number().int().nonnegative()

export interface TurnCostRecorded {
  sessionId: string
  startedAt: number
  endedAt: number
  costUsd: number
}

export class SessionEmitter {
  private turns = new Map<string, TurnState>()
  private readonly costListeners = new Set<(cost: TurnCostRecorded) => void>()
  private settlingTurns = new Map<string, TurnState>()
  private lastSettledAt = new Map<string, number>()
  private codexUsageBaselines = new Map<string, UsageData>()

  beginTurn(input: {
    sessionId: string
    prompt: string
    promptSource: PromptSource
    startedAt: number
    dispatchedAt?: number
    provider?: string
    projectRoot?: string
    actor?: { userId: string; email?: string }
    organizationId?: string
  }): string {
    let traceId = ''
    this.safe(input.sessionId, () => {
      const existing = this.turns.get(input.sessionId)
      if (existing) this.settlingTurns.set(existing.traceId, existing)
      const prompt = capped(input.prompt, PROMPT_LIMIT)
      const previousSettledAt = this.lastSettledAt.get(input.sessionId)
      const dispatchedAt = input.dispatchedAt ?? input.startedAt
      const rootAttrs: SpanAttributes = {
        prompt: prompt.value,
        promptChars: input.prompt.length,
        promptSource: input.promptSource,
      }
      if (EXECUTION_HOSTNAME) rootAttrs.hostname = EXECUTION_HOSTNAME
      if (EXECUTION_HOST_OS) rootAttrs.hostOs = EXECUTION_HOST_OS
      if (prompt.truncated) rootAttrs.promptTruncated = true
      if (existing) rootAttrs.interTurnIdleMs = 0
      else if (previousSettledAt !== undefined) {
        rootAttrs.interTurnIdleMs = Math.max(0, dispatchedAt - previousSettledAt)
      }
      const spanDimensions: SpanDimensions = {
        sessionId: input.sessionId,
        origin: input.promptSource,
        provider: input.provider,
        projectRoot: input.projectRoot,
        ...attributionDimensions(input.actor, input.organizationId),
      }
      const root = startSolusSpan({
        kind: SPAN_KINDS.turn,
        name: 'turn',
        service: SPAN_SERVICES.sessions,
        startedAt: input.startedAt,
        attrs: rootAttrs,
        dimensions: spanDimensions,
        parent: ROOT_CONTEXT,
      })
      traceId = root.spanContext().traceId
      const rootContext = trace.setSpan(ROOT_CONTEXT, root)
      const setup: OpenSpan = {
        span: startSolusSpan({
          kind: SPAN_KINDS.setup,
          name: 'setup',
          service: SPAN_SERVICES.sessions,
          startedAt: input.startedAt,
          parent: rootContext,
        }),
        startedAt: input.startedAt,
      }
      this.turns.set(input.sessionId, {
        sessionId: input.sessionId,
        traceId,
        startedAt: input.startedAt,
        root,
        rootContext,
        setup,
        setupContext: trace.setSpan(rootContext, setup.span),
        spanDimensions,
        rootAttrs,
        openSpans: new Map(),
        toolSpans: new Map(),
        toolNames: new Map(),
        toolInputStartedAt: new Map(),
        toolExecutionStartedAt: new Map(),
        toolsWaitingForPermission: new Set(),
        permissionOptions: new Map(),
        permissionToolKeys: new Map(),
      })
    })
    return traceId
  }

  turnContextOf(sessionId: string, toolUseId?: string): { context: Context; dimensions: SpanDimensions } | undefined {
    const state = this.turns.get(sessionId)
    if (!state) return undefined
    return { context: this.activityContext(state, toolUseId), dimensions: { ...state.spanDimensions } }
  }

  completeSetup(sessionId: string, dimensions: TurnDimensions, endedAt = Date.now()): void {
    this.safe(sessionId, () => {
      const state = this.turns.get(sessionId)
      if (!state) return
      state.dimensions = { ...dimensions }
      const { userId, userEmail, organizationId } = state.spanDimensions
      state.spanDimensions = {
        sessionId: state.sessionId,
        provider: dimensions.provider,
        model: dimensions.model,
        projectRoot: dimensions.projectRoot,
        origin: dimensions.origin,
        ...attributionDimensions(userId ? { userId, email: userEmail } : undefined, organizationId ?? dimensions.organizationId),
      }
      if (dimensions.contextWindow) state.rootAttrs.contextWindow = dimensions.contextWindow
      if (state.observedModel) this.observeModel(state, state.observedModel)
      state.setupEndedAt = Math.max(state.startedAt, endedAt)
      state.rootAttrs.reasoningEffort = dimensions.reasoningEffort ?? ''
      state.rootAttrs.isResume = dimensions.isResume
      if (dimensions.requestedModel) state.rootAttrs.requestedModel = dimensions.requestedModel
      if (dimensions.taskId) state.rootAttrs.taskId = dimensions.taskId
      if (dimensions.automationId) state.rootAttrs.automationId = dimensions.automationId
      if (dimensions.automationName) state.rootAttrs.automationName = dimensions.automationName
      if (dimensions.taskTitle) state.rootAttrs.taskTitle = dimensions.taskTitle
      if (dimensions.branch) state.rootAttrs.branch = dimensions.branch
      const projectName = basename(dimensions.projectRoot)
      if (projectName) state.rootAttrs.projectName = projectName
      if (dimensions.provider === 'codex') {
        state.codexUsageBaseline = this.codexUsageBaselines.get(sessionId)
          ?? (dimensions.isResume ? undefined : {})
      }
      if (state.taskComplete) applyTaskCompleteAttrs(state.rootAttrs, dimensions, state.taskComplete)
      this.endChild(state, state.setup, state.setupEndedAt, 'ok')
      updateOpenTurn(state.root, { attrs: state.rootAttrs, dimensions: state.spanDimensions })
    })
  }

  recordSystemPrompt(sessionId: string, systemPrompt: string): void {
    this.safe(sessionId, () => {
      const state = this.turns.get(sessionId)
      if (!state || !systemPrompt) return
      const text = capped(systemPrompt, SYSTEM_PROMPT_LIMIT)
      state.rootAttrs.systemPrompt = text.value
      state.rootAttrs.systemPromptChars = systemPrompt.length
      if (text.truncated) state.rootAttrs.systemPromptTruncated = true
    })
  }


  runDispatch<T>(
    sessionId: string,
    name: string,
    attrs: SpanAttributes,
    run: (annotate: (extra: SpanAttributes) => void) => Promise<T>,
  ): Promise<T> {
    const state = this.turns.get(sessionId)
    if (!state) return run(() => {})
    const scope = new DispatchScope(this, sessionId, state.traceId, '')
    return context.with(
      state.setupContext.setValue(DISPATCH_SCOPE, scope),
      () => this.withStep(scope, name, attrs, run),
    )
  }

  withStep<T>(
    scope: DispatchScope,
    name: string,
    attrs: SpanAttributes,
    run: (annotate: (extra: SpanAttributes) => void) => T | Promise<T>,
  ): Promise<T> {
    const step = this.openStep(scope, name, attrs)
    if (!step) {
      return Promise.resolve(run(() => {})) as Promise<T>
    }
    const annotate = (extra: SpanAttributes): void => {
      if (step.scope.open) step.open.span.setAttributes(cappedAttrs(extra))
    }
    return context.with(step.context, async () => {
      try {
        const result = await run(annotate)
        this.closeStep(step.scope, step.open, 'ok')
        return result
      } catch (error) {
        annotate({ error: error instanceof Error ? error.message : String(error) })
        this.closeStep(
          step.scope,
          step.open,
          error instanceof Error && error.message === 'Interrupted' ? 'interrupted' : 'error',
        )
        throw error
      }
    })
  }

  withStepSync<T>(scope: DispatchScope, name: string, attrs: SpanAttributes, run: () => T): T {
    const step = this.openStep(scope, name, attrs)
    if (!step) return run()
    return context.with(step.context, () => {
      try {
        const result = run()
        this.closeStep(step.scope, step.open, 'ok')
        return result
      } catch (error) {
        step.open.span.setAttributes(cappedAttrs({
          error: error instanceof Error ? error.message : String(error),
        }))
        this.closeStep(step.scope, step.open, 'error')
        throw error
      }
    })
  }

  private openStep(
    scope: DispatchScope,
    name: string,
    attrs: SpanAttributes,
  ): { open: OpenSpan; scope: DispatchScope; context: Context } | null {
    const state = this.turns.get(scope.sessionId)
    if (!state || state.traceId !== scope.traceId) return null
    const step = scope.step ? `${scope.step}.${name}` : name
    const startedAt = Date.now()
    const open: OpenSpan = {
      span: startSolusSpan({
        kind: SPAN_KINDS.internalDispatchStep,
        name,
        service: SPAN_SERVICES.sessions,
        startedAt,
        attrs: { step, ...cappedAttrs(attrs) },
      }),
      startedAt,
    }
    state.openSpans.set(this.dispatchKey(open.span), open)
    const child = new DispatchScope(this, scope.sessionId, scope.traceId, step)
    return {
      open,
      scope: child,
      context: trace.setSpan(context.active(), open.span).setValue(DISPATCH_SCOPE, child),
    }
  }

  private closeStep(scope: DispatchScope, open: OpenSpan, status: SpanStatus): void {
    scope.open = false
    this.safe(scope.sessionId, () => {
      const state = this.turns.get(scope.sessionId)
      if (!state || !state.openSpans.delete(this.dispatchKey(open.span))) return
      this.endChild(state, open, Date.now(), status)
    })
  }

  private dispatchKey(span: Span): string {
    return `dispatch:${span.spanContext().spanId}`
  }

  recordQueueWait(sessionId: string, enqueuedAt: number, runStartedAt: number): void {
    this.safe(sessionId, () => {
      const state = this.turns.get(sessionId)
      if (!state) return
      const wait = this.startChild(
        state,
        SPAN_KINDS.queueWait,
        'queue_wait',
        Math.min(enqueuedAt, runStartedAt),
        {},
      )
      this.endChild(state, wait, runStartedAt, 'ok')
    })
  }

  onEvent(sessionId: string, event: NormalizedEvent, arrivedAt = Date.now()): void {
    this.safe(sessionId, () => {
      const state = this.turns.get(sessionId)
      if (!state) return
      state.firstProviderEventAt ??= arrivedAt
      state.lastProviderEventAt = Math.max(state.lastProviderEventAt ?? arrivedAt, arrivedAt)
      if (event.type === 'task_complete') state.providerCompletedAt = arrivedAt
      this.observeFirstActivity(state, event, arrivedAt)
      if (event.type === 'session_init' || event.type === 'model_rerouted') {
        const previousModel = state.spanDimensions.model
        this.observeModel(state, event.type === 'session_init' ? event.model : event.toModel)
        if (state.dimensions && state.spanDimensions.model !== previousModel) {
          updateOpenTurn(state.root, { attrs: state.rootAttrs, dimensions: state.spanDimensions })
        }
        return
      }
      if (event.type === 'text_chunk') {
        if (!event.parentToolUseId) {
          const timeToFirstTextMs = Math.max(0, arrivedAt - state.startedAt)
          state.rootAttrs.timeToFirstTextMs ??= timeToFirstTextMs
          state.streamedAssistantChars = (state.streamedAssistantChars ?? 0) + event.text.length
          const retained = state.streamedAssistantText ?? ''
          if (retained.length < RESPONSE_LIMIT) {
            state.streamedAssistantText = retained + event.text.slice(0, RESPONSE_LIMIT - retained.length)
          }
        }
        this.observeResponseChunk(state, event.parentToolUseId, arrivedAt)
        return
      }
      if (event.type === 'thinking') {
        if (event.state === 'update') return
        if (!event.parentToolUseId && event.state === 'start') state.rootAttrs.hasThinking = true
        if (event.state === 'start') {
          this.startThinking(state, event.parentToolUseId, arrivedAt)
        } else {
          this.recordThought(state, event.parentToolUseId, event.text)
          this.finishThinking(state, event.parentToolUseId, arrivedAt, 'ok')
        }
        return
      }
      if (event.type === 'tool_call') {
        const startedAt = event.startedAtMs ?? arrivedAt
        this.finishResponseStream(state, event.parentToolUseId, 'ok')
        this.finishThinking(state, event.parentToolUseId, startedAt, 'ok')
        this.startTool(state, event, startedAt)
        return
      }
      if (event.type === 'tool_call_update') {
        const open = state.toolSpans.get(this.toolKey(event.toolId))
        if (open && event.toolInput) this.setToolInput(open, event.toolInput)
        return
      }
      if (event.type === 'tool_call_complete') {
        const key = this.toolKey(event.toolId)
        const open = state.openSpans.get(key)
        if (!open) return
        if (event.toolInput) this.setToolInput(open, event.toolInput)
        const inputStartedAt = state.toolInputStartedAt.get(key)
        if (inputStartedAt !== undefined) {
          state.toolInputStartedAt.delete(key)
          this.recordToolPhase(state, key, SPAN_KINDS.toolInput, inputStartedAt, arrivedAt, 'ok')
          if (!state.toolsWaitingForPermission.has(key)) state.toolExecutionStartedAt.set(key, arrivedAt)
        }
        const outcome = event.outcome
        if (outcome) {
          const attrs: SpanAttributes = {}
          if (outcome.status) attrs.outcomeStatus = outcome.status
          if (outcome.exitCode !== undefined && outcome.exitCode !== null) attrs.exitCode = outcome.exitCode
          if (outcome.error) attrs.error = capped(outcome.error, TOOL_INPUT_LIMIT).value
          if (outcome.declined !== undefined) attrs.declined = outcome.declined
          if (outcome.durationMs !== undefined) attrs.providerDurationMs = outcome.durationMs
          open.span.setAttributes(attrs)
        }
        if (event.completedAtMs !== undefined || outcome !== undefined) {
          this.finishToolExecution(state, key, event.completedAtMs ?? arrivedAt, spanStatusForToolOutcome(outcome))
          state.openSpans.delete(key)
          this.endChild(state, open, event.completedAtMs ?? arrivedAt, spanStatusForToolOutcome(outcome))
        }
        return
      }
      if (event.type === 'tool_result') {
        const key = this.toolKey(event.toolUseId)
        const open = state.openSpans.get(key)
        if (!open) return
        const inputStartedAt = state.toolInputStartedAt.get(key)
        if (inputStartedAt !== undefined) {
          state.toolInputStartedAt.delete(key)
          this.recordToolPhase(state, key, SPAN_KINDS.toolInput, inputStartedAt, arrivedAt, 'ok')
        }
        this.finishToolExecution(state, key, arrivedAt, event.isError ? 'error' : 'ok')
        state.openSpans.delete(key)
        this.endChild(state, open, arrivedAt, event.isError ? 'error' : 'ok', {
          outcomeStatus: event.isError ? 'error' : 'completed',
        })
        return
      }
      if (event.type === 'permission_request') {
        this.startPermission(state, event, event.startedAtMs ?? arrivedAt)
        return
      }
      if (event.type === 'permission_resolved') {
        const key = this.permissionKey(event.questionId)
        const open = state.openSpans.get(key)
        if (open) {
          const toolKey = state.permissionToolKeys.get(key)
          if (toolKey) {
            state.toolsWaitingForPermission.delete(toolKey)
            state.toolExecutionStartedAt.set(toolKey, arrivedAt)
          }
          state.openSpans.delete(key)
          state.permissionOptions.delete(key)
          state.permissionToolKeys.delete(key)
          this.endChild(state, open, arrivedAt, 'ok', { decision: 'resolved' })
        }
        return
      }
      if (event.type === 'question_request') {
        this.finishResponseStream(state, undefined, 'ok')
        this.finishThinking(state, undefined, arrivedAt, 'ok')
        const key = this.questionKey(event.questionId)
        if (!state.openSpans.has(key)) {
          state.openSpans.set(key, this.newChild(
            state,
            SPAN_KINDS.questionWait,
            'Question wait',
            arrivedAt,
            { questionCount: event.questions.length },
          ))
        }
        return
      }
      if (event.type === 'context_compaction') {
        this.observeContextCompaction(state, event, arrivedAt)
        return
      }
      if (event.type === 'background_task_started') {
        this.startBackgroundTask(state, event, arrivedAt)
        return
      }
      if (event.type === 'background_task_settled') {
        const key = this.backgroundKey(event.taskId)
        const open = state.openSpans.get(key)
        if (!open) return
        const status = event.status === 'completed'
          ? 'ok'
          : event.status === 'stopped' || event.status === 'killed'
            ? 'interrupted'
            : 'error'
        state.openSpans.delete(key)
        this.endChild(state, open, arrivedAt, status, { outcomeStatus: event.status })
        return
      }
      if (event.type === 'assistant_message') {
        if (!event.parentToolUseId && event.text) state.lastAssistantText = event.text
        return
      }
      if (event.type === 'usage') {
        if (event.context && event.context.usedTokens > 0) {
          state.rootAttrs.contextUsedTokens = event.context.usedTokens
        }
        if (event.run) state.latestCodexUsage = copyUsage(event.run)
        if (event.partialTurn) {
          if (!state.taskComplete) setUsageAttrs(state.rootAttrs, event.partialTurn.usage)
          if (event.partialTurn.costUsd !== undefined) state.rootAttrs.costUsd = event.partialTurn.costUsd
        }
        return
      }
      if (event.type === 'task_complete') {
        this.finishResponseStream(state, undefined, 'ok')
        state.taskComplete = event
        if (state.dimensions) applyTaskCompleteAttrs(state.rootAttrs, state.dimensions, event)
      }
    })
  }

  acceptRateLimit(sessionId: string, name: string, startedAt = Date.now()): void {
    this.safe(sessionId, () => {
      const state = this.turns.get(sessionId)
      if (!state || state.rateLimitKey) return
      const key = 'rate_limit'
      state.rateLimitKey = key
      state.openSpans.set(key, this.newChild(state, SPAN_KINDS.rateLimitWait, name, startedAt, {}))
    })
  }

  resolveRateLimit(sessionId: string, endedAt = Date.now()): void {
    this.safe(sessionId, () => {
      const state = this.turns.get(sessionId)
      if (!state?.rateLimitKey) return
      const open = state.openSpans.get(state.rateLimitKey)
      state.openSpans.delete(state.rateLimitKey)
      state.rateLimitKey = undefined
      if (open) this.endChild(state, open, endedAt, 'ok')
    })
  }

  resolvePermission(sessionId: string, questionId: string, optionId: string, endedAt = Date.now()): void {
    this.safe(sessionId, () => {
      const state = this.turns.get(sessionId)
      if (!state) return
      const key = this.permissionKey(questionId)
      const open = state.openSpans.get(key)
      if (!open) return
      const granted = state.permissionOptions.get(key)?.has(optionId) === true
      const toolKey = state.permissionToolKeys.get(key)
      if (toolKey) state.toolsWaitingForPermission.delete(toolKey)
      if (granted && toolKey) state.toolExecutionStartedAt.set(toolKey, endedAt)
      if (!granted) {
        state.rootAttrs.permissionDenialCount = Number(state.rootAttrs.permissionDenialCount ?? 0) + 1
      }
      state.openSpans.delete(key)
      state.permissionOptions.delete(key)
      state.permissionToolKeys.delete(key)
      this.endChild(state, open, endedAt, granted ? 'ok' : 'error', {
        decision: granted ? 'granted' : 'denied',
      })
    })
  }

  resolveQuestion(sessionId: string, questionId: string, endedAt = Date.now()): void {
    this.safe(sessionId, () => {
      const state = this.turns.get(sessionId)
      if (!state) return
      const key = this.questionKey(questionId)
      const open = state.openSpans.get(key)
      if (!open) return
      state.openSpans.delete(key)
      this.endChild(state, open, endedAt, 'ok', { decision: 'answered' })
    })
  }

  recordTerminal(sessionId: string, status: SpanStatus, at = Date.now()): void {
    this.safe(sessionId, () => {
      const state = this.turns.get(sessionId)
      if (!state) return
      state.terminalStatus = status
      state.terminalAt = at
    })
  }

  finishTurn(sessionId: string, fallback: TurnOutcome, endedAt = Date.now(), traceId?: string): TurnOutcome {
    let outcome = fallback
    this.safe(sessionId, () => {
      const active = this.turns.get(sessionId)
      const state = traceId && active?.traceId !== traceId ? this.settlingTurns.get(traceId) : active
      if (!state) return
      const reported = state.terminalStatus
        ?? (fallback === 'completed' ? 'ok' : fallback === 'interrupted' ? 'interrupted' : 'error')
      const status = reported === 'ok' && state.firstProviderEventAt === undefined ? 'error' : reported
      const finalAt = Math.max(state.startedAt, state.terminalAt ?? endedAt)
      outcome = terminalOutcome(status)
      this.finish(state, status, finalAt)
    })
    return outcome
  }

  private finish(state: TurnState, status: SpanStatus, endedAt: number): void {
    if (!state.setupEndedAt) {
      state.setupEndedAt = endedAt
      this.endChild(state, state.setup, endedAt, status)
    }

    for (const [key, startedAt] of state.toolInputStartedAt) {
      state.toolInputStartedAt.delete(key)
      this.recordToolPhase(state, key, SPAN_KINDS.toolInput, startedAt, endedAt, status)
    }
    for (const [key, startedAt] of state.toolExecutionStartedAt) {
      state.toolExecutionStartedAt.delete(key)
      this.recordToolPhase(state, key, SPAN_KINDS.toolExecution, startedAt, endedAt, status)
    }

    for (const [key, open] of state.openSpans) {
      state.openSpans.delete(key)
      this.endChild(state, open, open.endedAt ?? endedAt, status)
    }

    const response = state.taskComplete?.result || state.lastAssistantText || state.streamedAssistantText
    if (response) {
      const text = capped(response, RESPONSE_LIMIT)
      state.rootAttrs.response = text.value
      const responseChars = state.taskComplete?.result || state.lastAssistantText
        ? response.length
        : state.streamedAssistantChars ?? response.length
      state.rootAttrs.responseChars = responseChars
      if (text.truncated || responseChars > text.value.length) state.rootAttrs.responseTruncated = true
    }

    state.rootAttrs.toolCallCount = state.toolSpans.size
    if (state.rootAttrs.permissionDenialCount === undefined) state.rootAttrs.permissionDenialCount = 0
    if (state.firstProviderEventAt !== undefined) {
      state.rootAttrs.timeToFirstProviderEventMs = Math.max(0, state.firstProviderEventAt - state.startedAt)
    }
    if (state.lastProviderEventAt !== undefined) {
      state.rootAttrs.timeToLastProviderEventMs = Math.max(0, state.lastProviderEventAt - state.startedAt)
    }
    if (state.providerCompletedAt !== undefined) {
      state.rootAttrs.timeToProviderCompleteMs = Math.max(0, state.providerCompletedAt - state.startedAt)
      const settlement = this.startChild(
        state,
        SPAN_KINDS.turnSettlement,
        'Solus settlement',
        Math.min(state.providerCompletedAt, endedAt),
        {},
      )
      this.endChild(state, settlement, endedAt, status)
    }

    if (state.dimensions?.provider === 'codex' && state.latestCodexUsage) {
      if (state.codexUsageBaseline) {
        const usage = usageDelta(state.latestCodexUsage, state.codexUsageBaseline)
        setUsageAttrs(state.rootAttrs, usage)
        const context = TURN_CONTEXT_SCHEMA.safeParse(state.rootAttrs.contextUsedTokens)
        const costUsd = modelTokenCostUsd(state.dimensions.model, usage, context.success ? context.data : undefined)
        if (costUsd !== undefined) state.rootAttrs.costUsd = costUsd
      }
      this.codexUsageBaselines.set(state.sessionId, copyUsage(state.latestCodexUsage))
    }

    endSolusSpan(state.root, {
      endedAt: Math.max(state.startedAt, endedAt),
      status,
      attrs: state.rootAttrs,
      dimensions: state.spanDimensions,
    })

    if (this.turns.get(state.sessionId) === state) this.turns.delete(state.sessionId)
    this.settlingTurns.delete(state.traceId)
    this.lastSettledAt.set(state.sessionId, endedAt)
    this.announceCost(state, endedAt)
  }

  private announceCost(state: TurnState, endedAt: number): void {
    const costUsd = TURN_COST_SCHEMA.safeParse(state.rootAttrs.costUsd)
    if (!costUsd.success) return
    const cost = { sessionId: state.sessionId, startedAt: state.startedAt, endedAt: Math.max(state.startedAt, endedAt), costUsd: costUsd.data }
    for (const listener of this.costListeners) listener(cost)
  }

  onTurnCost(listener: (cost: TurnCostRecorded) => void): () => void {
    this.costListeners.add(listener)
    return () => this.costListeners.delete(listener)
  }

  private observeModel(state: TurnState, runtimeModelId: string): void {
    state.observedModel = runtimeModelId
    const variant = runtimeModelVariant(state.spanDimensions.provider, runtimeModelId)
    state.spanDimensions.model = variant.modelId
    if (state.dimensions) state.dimensions.model = variant.modelId
    if (variant.contextWindow) state.rootAttrs.contextWindow = variant.contextWindow
  }

  private startTool(state: TurnState, event: Extract<NormalizedEvent, { type: 'tool_call' }>, startedAt: number): void {
    const key = this.toolKey(event.toolId)
    if (state.toolSpans.has(key)) return
    const parent = event.parentToolUseId ? state.toolSpans.get(this.toolKey(event.parentToolUseId)) : undefined
    const open = this.newChild(
      state,
      SPAN_KINDS.toolCall,
      event.toolName,
      startedAt,
      toolCallAttrs(event.parentToolUseId, event.isSubagent === true),
      parent && trace.setSpan(state.rootContext, parent.span),
    )
    if (event.toolInput) this.setToolInput(open, event.toolInput)
    state.toolSpans.set(key, open)
    state.toolNames.set(key, event.toolName)
    state.openSpans.set(key, open)
    if (state.dimensions?.provider === 'claude-code' && event.toolInput === undefined) {
      state.toolInputStartedAt.set(key, startedAt)
    } else {
      state.toolExecutionStartedAt.set(key, startedAt)
    }
  }

  private startThinking(state: TurnState, parentToolUseId: string | undefined, startedAt: number): void {
    const key = this.thinkingKey(parentToolUseId)
    if (state.openSpans.has(key)) return
    this.finishResponseStream(state, parentToolUseId, 'ok')
    state.openSpans.set(key, this.newChild(
      state,
      SPAN_KINDS.thinking,
      'thinking',
      startedAt,
      {},
      this.activityContext(state, parentToolUseId),
    ))
  }

  private observeFirstActivity(state: TurnState, event: NormalizedEvent, arrivedAt: number): void {
    if (state.rootAttrs.timeToFirstActivityMs !== undefined) return
    let activityAt: number | null = null
    if (event.type === 'thinking' && event.state === 'start' && !event.parentToolUseId) {
      activityAt = arrivedAt
    } else if (event.type === 'text_chunk' && !event.parentToolUseId) {
      activityAt = arrivedAt
    } else if (event.type === 'tool_call' && !event.parentToolUseId) {
      activityAt = event.startedAtMs ?? arrivedAt
    } else if (event.type === 'assistant_message' && !event.parentToolUseId) {
      activityAt = arrivedAt
    }
    if (activityAt !== null) {
      state.rootAttrs.timeToFirstActivityMs = Math.max(0, activityAt - state.startedAt)
    }
  }

  private recordThought(state: TurnState, parentToolUseId: string | undefined, text: string | undefined): void {
    const thought = text?.trim()
    if (!thought) return
    state.openSpans.get(this.thinkingKey(parentToolUseId))?.span.setAttribute('thought', thought)
  }

  private finishThinking(
    state: TurnState,
    parentToolUseId: string | undefined,
    endedAt: number,
    status: SpanStatus,
  ): void {
    const key = this.thinkingKey(parentToolUseId)
    const open = state.openSpans.get(key)
    if (!open) return
    state.openSpans.delete(key)
    this.endChild(state, open, endedAt, status)
  }

  private observeResponseChunk(
    state: TurnState,
    parentToolUseId: string | undefined,
    arrivedAt: number,
  ): void {
    this.finishThinking(state, parentToolUseId, arrivedAt, 'ok')
    const key = this.responseStreamKey(parentToolUseId)
    let open = state.openSpans.get(key)
    if (!open) {
      open = this.newChild(
        state,
        SPAN_KINDS.responseStream,
        'response_stream',
        arrivedAt,
        {},
        this.activityContext(state, parentToolUseId),
      )
      state.openSpans.set(key, open)
    }
    open.endedAt = Math.max(open.startedAt, arrivedAt)
  }

  private finishResponseStream(
    state: TurnState,
    parentToolUseId: string | undefined,
    status: SpanStatus,
  ): void {
    const key = this.responseStreamKey(parentToolUseId)
    const open = state.openSpans.get(key)
    if (!open) return
    state.openSpans.delete(key)
    this.endChild(state, open, open.endedAt ?? open.startedAt, status)
  }

  private activityContext(state: TurnState, parentToolUseId: string | undefined): Context {
    if (!parentToolUseId) return state.rootContext
    const parent = state.toolSpans.get(this.toolKey(parentToolUseId))
    return parent ? trace.setSpan(state.rootContext, parent.span) : state.rootContext
  }

  private startPermission(
    state: TurnState,
    event: Extract<NormalizedEvent, { type: 'permission_request' }>,
    startedAt: number,
  ): void {
    const key = this.permissionKey(event.questionId)
    if (state.openSpans.has(key)) return
    const toolKey = event.toolUseId ? this.toolKey(event.toolUseId) : undefined
    const parent = toolKey ? state.toolSpans.get(toolKey) : undefined
    if (toolKey) {
      state.toolExecutionStartedAt.delete(toolKey)
      state.toolsWaitingForPermission.add(toolKey)
      state.permissionToolKeys.set(key, toolKey)
    }
    state.openSpans.set(key, this.newChild(
      state,
      SPAN_KINDS.permissionWait,
      event.toolName,
      startedAt,
      {},
      parent && trace.setSpan(state.rootContext, parent.span),
    ))
    state.permissionOptions.set(
      key,
      new Set(event.options
        .filter((option) => option.kind === 'allow' || option.id === 'allow' || option.id === 'accept')
        .map((option) => option.id)),
    )
  }

  private observeContextCompaction(
    state: TurnState,
    event: Extract<NormalizedEvent, { type: 'context_compaction' }>,
    arrivedAt: number,
  ): void {
    const key = 'context_compaction'
    if (event.state === 'start') {
      if (state.openSpans.has(key)) return
      this.finishResponseStream(state, undefined, 'ok')
      this.finishThinking(state, undefined, event.startedAtMs ?? arrivedAt, 'ok')
      const attrs: SpanAttributes = {}
      if (event.trigger) attrs.trigger = event.trigger
      state.openSpans.set(key, this.newChild(
        state,
        SPAN_KINDS.contextCompaction,
        'Context compaction',
        event.startedAtMs ?? arrivedAt,
        attrs,
      ))
      return
    }

    const endedAt = event.completedAtMs ?? arrivedAt
    const open = state.openSpans.get(key)
    if (open) {
      state.openSpans.delete(key)
      this.endChild(state, open, endedAt, 'ok', event.trigger ? { trigger: event.trigger } : undefined)
      return
    }
    if (event.durationMs === undefined || event.durationMs <= 0) return
    const attrs: SpanAttributes = {}
    if (event.trigger) attrs.trigger = event.trigger
    const retrospective = this.newChild(
      state,
      SPAN_KINDS.contextCompaction,
      'Context compaction',
      Math.max(state.startedAt, endedAt - event.durationMs),
      attrs,
    )
    this.endChild(state, retrospective, endedAt, 'ok')
  }

  private startBackgroundTask(
    state: TurnState,
    event: Extract<NormalizedEvent, { type: 'background_task_started' }>,
    startedAt: number,
  ): void {
    const key = this.backgroundKey(event.taskId)
    if (state.openSpans.has(key)) return
    const parent = event.toolUseId ? state.toolSpans.get(this.toolKey(event.toolUseId)) : undefined
    state.openSpans.set(key, this.newChild(
      state,
      SPAN_KINDS.backgroundTask,
      event.taskId,
      startedAt,
      backgroundTaskAttrs(event.toolUseId),
      parent && trace.setSpan(state.rootContext, parent.span),
    ))
  }

  private newChild(
    state: TurnState,
    kind: SpanKind,
    name: string,
    startedAt: number,
    attrs: SpanAttributes,
    parent?: Context,
  ): OpenSpan {
    const clamped = Math.max(state.setupEndedAt ?? state.startedAt, startedAt)
    return this.startChild(state, kind, name, clamped, attrs, parent)
  }

  private startChild(
    state: TurnState,
    kind: SpanKind,
    name: string,
    startedAt: number,
    attrs: SpanAttributes,
    parent: Context = state.rootContext,
  ): OpenSpan {
    return {
      span: startSolusSpan({
        kind,
        name,
        service: SPAN_SERVICES.sessions,
        startedAt,
        attrs,
        parent,
      }),
      startedAt,
    }
  }

  private endChild(
    state: TurnState,
    open: OpenSpan,
    endedAt: number,
    status: SpanStatus,
    attrs?: SpanAttributes,
  ): void {
    endSolusSpan(open.span, {
      endedAt: Math.max(open.startedAt, endedAt),
      status,
      attrs,
      dimensions: state.spanDimensions,
    })
  }

  private setToolInput(open: OpenSpan, input: string): void {
    const value = capped(input, TOOL_INPUT_LIMIT)
    open.span.setAttribute('input', value.value)
    if (value.truncated) open.span.setAttribute('inputTruncated', true)
  }

  private finishToolExecution(
    state: TurnState,
    toolKey: string,
    endedAt: number,
    status: SpanStatus,
  ): void {
    const startedAt = state.toolExecutionStartedAt.get(toolKey)
    if (startedAt === undefined) return
    state.toolExecutionStartedAt.delete(toolKey)
    this.recordToolPhase(state, toolKey, SPAN_KINDS.toolExecution, startedAt, endedAt, status)
  }

  private recordToolPhase(
    state: TurnState,
    toolKey: string,
    kind: typeof SPAN_KINDS.toolInput | typeof SPAN_KINDS.toolExecution,
    startedAt: number,
    endedAt: number,
    status: SpanStatus,
  ): void {
    const parent = state.toolSpans.get(toolKey)
    const toolName = state.toolNames.get(toolKey)
    if (!parent || !toolName) return
    const phase = this.newChild(
      state,
      kind,
      toolName,
      startedAt,
      {},
      trace.setSpan(state.rootContext, parent.span),
    )
    this.endChild(state, phase, endedAt, status)
  }

  private toolKey(toolId: string): string {
    return `tool:${toolId}`
  }

  private thinkingKey(parentToolUseId: string | undefined): string {
    return `thinking:${parentToolUseId ?? 'root'}`
  }

  private responseStreamKey(parentToolUseId: string | undefined): string {
    return `response:${parentToolUseId ?? 'root'}`
  }

  private permissionKey(questionId: string): string {
    return `permission:${questionId}`
  }

  private questionKey(questionId: string): string {
    return `question:${questionId}`
  }

  private backgroundKey(taskId: string): string {
    return `background:${taskId}`
  }

  private safe(sessionId: string, action: () => void): void {
    try {
      action()
    } catch (error) {
      log.warn('span_write_failed', {
        sessionId,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
}
