import type { CallToolRequest, ElicitRequest, ElicitResult } from '@modelcontextprotocol/client'
import type { Context } from '@opentelemetry/api'
import type { Integration } from '@solus/contracts/integration-types'
import type { AgentToolContext, AgentToolResult } from '../execution/agents/tools/agent-tool'
import { mcpElicitResult, mcpElicitationResponse, normalizeMcpElicitationRequest } from '../execution/agents/codex/codex-permissions'
import { answerToolQuestionWith } from '../execution/sessions/input-requests'
import { SPAN_KINDS, SPAN_SERVICES, type SpanDimensions, type SpanStatus } from '../data/insights/registries'
import { startSolusSpan, w3cTraceparent } from '../execution/observability/tracer'
import type { ActiveCall, ToolArguments } from './upstream-session'


export type TurnContextOf = (sessionId: string, toolUseId?: string) => { context: Context; dimensions: SpanDimensions } | undefined

export interface CallSpan {
  span: ReturnType<typeof startSolusSpan>
  traceparent: string
}

export function startCallSpan(turnContextOf: TurnContextOf | null, integration: Pick<Integration, 'slug'>, tool: string, context: AgentToolContext): CallSpan | null {
  const sessionId = context.sessionId()
  const turn = sessionId ? turnContextOf?.(sessionId, context.parentToolUseId()) : undefined
  if (!turn) return null
  const span = startSolusSpan({
    kind: SPAN_KINDS.integrationCall,
    name: tool,
    service: SPAN_SERVICES.sessions,
    startedAt: Date.now(),
    attrs: { 'mcp.method.name': 'tools/call', 'gen_ai.tool.name': tool, integration: integration.slug },
    dimensions: turn.dimensions,
    parent: turn.context,
    isClientRequest: true,
  })
  return { span, traceparent: w3cTraceparent(span) }
}

export function callRequest(tool: string, input: ToolArguments, trace: { traceparent: string } | null): CallToolRequest['params'] {
  const request: CallToolRequest['params'] = { name: tool, arguments: input }
  if (trace) request._meta = { traceparent: trace.traceparent }
  return request
}

export function callSpanStatus(ended: AgentToolResult | null, context: AgentToolContext): SpanStatus {
  if (ended) return ended.ok ? 'ok' : 'error'
  return context.abortSignal.aborted ? 'interrupted' : 'error'
}

type ElicitationAnswers = Parameters<typeof mcpElicitationResponse>[1]

export async function elicitFromCall(call: ActiveCall | undefined, request: ElicitRequest): Promise<ElicitResult> {
  if (!call) return { action: 'decline' }
  const params = { ...request.params, mode: request.params.mode ?? 'form', serverName: call.integrationName }
  const normalized = normalizeMcpElicitationRequest(params)
  if (!normalized) return { action: 'decline' }
  const questionId = `integration-${crypto.randomUUID()}`
  call.pauseTimeout()
  try {
    const answers = await new Promise<ElicitationAnswers | null>((resolve) => {
      const stop = answerToolQuestionWith(questionId, (answered) => { stop(); resolve(answered) })
      const signal = call.context.abortSignal
      if (signal.aborted) { stop(); resolve(null); return }
      signal.addEventListener('abort', () => { stop(); resolve(null) }, { once: true })
      call.context.emit({ type: 'question_request', questionId, questions: normalized.questions, ...normalized.request })
    })
    if (!answers) return { action: 'cancel' }
    call.context.emit({ type: 'permission_resolved', questionId })
    return mcpElicitResult(mcpElicitationResponse(params, answers))
  } finally {
    call.resumeTimeout()
  }
}
