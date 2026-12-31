import type { ProviderStartupPhase } from '@solus/contracts/provider-startup'
import type { RunOutputJsonSchema } from '@solus/contracts/run-output-schema'
import { enforce, hostPolicies } from '../../host/policy/host-policy-store'
import type { ProviderRuntime } from '../seats/provider-runtime'
import { ROOT_CONTEXT, type Span } from '@opentelemetry/api'
import type { AgentBackend, RunHandle } from './agent-backend'
import type { AgentTool, RunToolChanges } from './tools/agent-tool'
import type { ProjectBlock } from './runtime-instructions'
import type { PromptFileAttachment } from './prompt-file-refs'
import type { IntegrationInstruction } from '../../integrations/integration-tools'
import type { RunCliSkip } from '../../integrations/cli-skips'
import { assertUniqueAgentTools } from './tools/agent-tool'
import type {
  AgentId,
  NormalizedEvent,
  PermissionMode,
  PromptOptions,
  ReasoningEffort,
} from '@solus/contracts/types'
import { createLogger } from '../../logger'
import {
  SPAN_KINDS,
  type SpanAttributes,
  type SpanService,
  type SpanStatus,
} from '../../data/insights/registries'
import { endSolusSpan, startSolusSpan } from '../observability/tracer'
import type { TurnSeat } from '../seats/seat-manager'

const log = createLogger('AgentRunner', 'agent-runner.ts')

function agentRunAttrs(promptChars: number, reasoningEffort: string | undefined): SpanAttributes {
  const attrs: SpanAttributes = { promptChars }
  if (reasoningEffort) attrs.reasoningEffort = reasoningEffort
  return attrs
}

export type ProviderConversation =
  | { kind: 'start' }
  | { kind: 'resume'; threadId: string }
  | { kind: 'fork'; sourceThreadId: string; excludeLatestTurn?: boolean; pointId?: string }

export interface AgentRunRequest {
  provider: AgentId
  organizationId: string
  providerRuntime?: ProviderRuntime
  projectRoot?: string
  approvalProject?: { id: string; name: string; tools: ReadonlySet<string> }
  prompt: string
  cwd: string
  tools: AgentTool[]
  toolChanges?: RunToolChanges
  model?: string | null
  reasoningEffort?: ReasoningEffort
  permissionMode: PermissionMode
  persistence: 'session' | 'ephemeral'
  service: SpanService
  unattended?: boolean
  conversation?: ProviderConversation
  operation?: 'compact'
  additionalDirectories?: string[]
  project?: ProjectBlock
  projectInstructions?: string
  imageAttachments?: PromptOptions['imageAttachments']
  fileAttachments?: PromptFileAttachment[]
  contextWindow?: number | null
  fastMode?: boolean
  systemPrompt?: string
  integrationInstructions?: IntegrationInstruction[]
  delegationInstructions?: string
  hasDefaultWorkerModel?: boolean
  cliSkip?: RunCliSkip
  maxTurns?: number
  maxBudgetUsd?: number
  timeoutMs?: number
  bare?: { webAccess: boolean }
  seat?: TurnSeat
  environment?: Readonly<Record<string, string>>
  outputSchema?: RunOutputJsonSchema
  onEvent?: (event: NormalizedEvent) => void
}

export interface AgentRunSessionState {
  personKey?: string
  sessionId: string
  turnTraceId?: string
  reportStartupPhase?: (phase: ProviderStartupPhase) => void
}

export interface AgentRunResult {
  sessionId: string | null
  output: string
  toolCallCount: number
  permissionDenials: Array<{ tool_name: string; tool_use_id: string }>
  exitCode: number | null
  signal: string | null
}

export interface AgentRun {
  sessionId: Promise<string | null>
  done: Promise<AgentRunResult>
  cancel(): void
  handle: RunHandle
}

export interface AgentDispatcher {
  runAgent(request: AgentRunRequest): AgentRun
}

export class AgentRunner {
  constructor(private readonly backends: Map<AgentId, AgentBackend>) {}

  run(request: AgentRunRequest, sessionState?: AgentRunSessionState): AgentRun {
    assertUniqueAgentTools(request.tools)
    const backend = this.backends.get(request.provider)
    if (!backend) throw new Error(`Unknown agent provider: ${request.provider}`)
    enforce(hostPolicies().forWork(request.organizationId).runDenial({ mode: request.permissionMode, provider: request.provider, model: request.model }))

    let agentSpan: Span | undefined
    if (request.persistence === 'ephemeral') {
      try {
        agentSpan = startSolusSpan({
          kind: SPAN_KINDS.agentRun,
          name: 'agent_run',
          service: request.service,
          startedAt: Date.now(),
          dimensions: {
            provider: request.provider,
            model: request.model ?? undefined,
            projectRoot: request.cwd,
          },
          attrs: agentRunAttrs(request.prompt.length, request.reasoningEffort),
          parent: ROOT_CONTEXT,
        })
      } catch (error) {
        log.warn('span_write_failed', {
          provider: request.provider,
          service: request.service,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }
    const finishAgentSpan = (status: SpanStatus, attrs: SpanAttributes = {}) => {
      const span = agentSpan
      if (!span) return
      agentSpan = undefined
      try {
        endSolusSpan(span, { endedAt: Date.now(), status, attrs })
      } catch (error) {
        log.warn('span_write_failed', {
          provider: request.provider,
          service: request.service,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }

    let handle!: RunHandle
    let exitCode: number | null = null
    let signal: string | null = null
    let streamedText = ''
    let settled = false
    let sessionSettled = false
    let resolveSession!: (sessionId: string | null) => void
    let rejectSession!: (error: Error) => void
    const sessionId = new Promise<string | null>((resolve, reject) => {
      resolveSession = resolve
      rejectSession = reject
    })
    void sessionId.catch(() => {})

    const belongsToRun = (eventSessionId: string | null): boolean =>
      !!handle && (
        eventSessionId === handle.agentSessionId ||
        (!eventSessionId && !handle.agentSessionId)
      )

    const onNormalized = (eventSessionId: string | null, event: NormalizedEvent) => {
      if (!belongsToRun(eventSessionId)) return
      if (event.type === 'text_chunk' && !event.parentToolUseId) streamedText += event.text
      if (event.type === 'task_complete' && event.result) handle.resultText = event.result
      if (event.type === 'session_init' && !sessionSettled) {
        sessionSettled = true
        resolveSession(event.sessionId)
      }
      request.onEvent?.(event)
    }
    const onExit = (eventSessionId: string | null, code: number | null, runSignal: string | null) => {
      if (!belongsToRun(eventSessionId)) return
      exitCode = code
      signal = runSignal
    }
    backend.on('normalized', onNormalized)
    backend.on('exit', onExit)

    try {
      handle = backend.startRun(request, sessionState)
      if (sessionState?.personKey) handle.personKey = sessionState.personKey
    } catch (error) {
      backend.off('normalized', onNormalized)
      backend.off('exit', onExit)
      finishAgentSpan('error', { error: error instanceof Error ? error.message : String(error) })
      throw error
    }

    if (handle.agentSessionId && !sessionSettled) {
      sessionSettled = true
      resolveSession(handle.agentSessionId)
    }

    let timeout: ReturnType<typeof setTimeout> | undefined
    let rejectTimeout!: (error: Error) => void
    const timeoutPromise = new Promise<never>((_, reject) => {
      rejectTimeout = reject
    })
    if (request.timeoutMs) {
      timeout = setTimeout(() => {
        rejectTimeout(new Error(`Agent run timed out after ${request.timeoutMs}ms`))
        cancel()
      }, request.timeoutMs)
      timeout.unref()
    }

    const cancel = () => {
      if (settled || handle.abortController.signal.aborted) return
      if (handle.agentSessionId) {
        if (!backend.cancelSession(handle.agentSessionId)) handle.abortController.abort()
      } else {
        handle.abortController.abort()
      }
    }

    const completion = request.timeoutMs
      ? Promise.race([handle.runPromise, timeoutPromise])
      : handle.runPromise
    const done = completion.then<AgentRunResult>(() => ({
      sessionId: handle.agentSessionId,
      output: handle.resultText ?? streamedText,
      toolCallCount: handle.toolCallCount,
      permissionDenials: handle.permissionDenials,
      exitCode,
      signal,
    })).then(
      (result) => {
        const interrupted = result.signal === 'SIGINT' || handle.abortController.signal.aborted
        const failed = result.exitCode !== null && result.exitCode !== 0
        const attrs: SpanAttributes = {
          toolCallCount: result.toolCallCount,
          permissionDenialCount: result.permissionDenials.length,
        }
        if (result.exitCode !== null) attrs.exitCode = result.exitCode
        finishAgentSpan(interrupted ? 'interrupted' : failed ? 'error' : 'ok', attrs)
        return result
      },
      (error) => {
        const isTimeout = error instanceof Error && error.message.includes('timed out after')
        finishAgentSpan(isTimeout || !handle.abortController.signal.aborted ? 'error' : 'interrupted', {
          error: error instanceof Error ? error.message : String(error),
          timedOut: isTimeout,
        })
        throw error
      },
    ).finally(() => {
      settled = true
      if (timeout) clearTimeout(timeout)
      backend.off('normalized', onNormalized)
      backend.off('exit', onExit)
      if (!sessionSettled) {
        sessionSettled = true
        if (handle.agentSessionId) resolveSession(handle.agentSessionId)
        else rejectSession(new Error(handle.abortController.signal.aborted ? 'Interrupted' : 'Agent run completed before session initialization'))
      }
    })
    void done.catch(() => {})

    return { sessionId, done, cancel, handle }
  }
}
