import { z } from 'zod'
import { permissionRequestFrom, promptTitle, questionRequestFrom, type ExchangeOutcome, type ExchangePlan, type ExchangeRequest, type SessionNotice, type SessionOutput } from '@solus/contracts/session-exchange'
import type { AgentConversationUpdate, NormalizedEvent, PromptDelivery, QuestionRequest, SessionMeta } from '@solus/contracts/types'
import type { SessionLoadMessage } from '@solus/contracts/session-history'
import { sessionReferenceMarkdown } from '@solus/contracts/session-link'
import { extractPlanTitle } from '../agents/plan-text'
import { describePendingInput } from '../sessions/pending-input'
import { addOutput, unansweredOutputs } from './session-outputs'
import type { Exchange } from './exchange'

export const CHILD_INTERRUPTED_BY_RESTART = 'The host restarted while this session was running. Its turn ended without a reply. Use solus_session_read to see how far it got, and solus_session_send to continue it.'

export function settledUpdate(
  exchange: Exchange, outcome: ExchangeOutcome, reply: string,
  metrics: { durationMs?: number; toolCallCount?: number } | undefined, taskId: string | undefined,
): Extract<AgentConversationUpdate, { phase: 'settled' }> {
  const update: Extract<AgentConversationUpdate, { phase: 'settled' }> = {
    phase: 'settled', sessionId: exchange.targetSessionId,
    messageId: exchange.exchangeId, status: outcome, replyText: reply, settledAt: Date.now(),
  }
  if (exchange.outputs.length) update.outputs = exchange.outputs
  if (taskId) update.issueId = taskId
  if (metrics?.durationMs !== undefined) update.durationMs = metrics.durationMs
  if (metrics?.toolCallCount !== undefined) update.toolCallCount = metrics.toolCallCount
  return update
}

export function promptedUpdate(exchange: Exchange, meta: SessionMeta | null, message: { prompt: string; delivery: PromptDelivery | 'auto' }, serverId?: string): AgentConversationUpdate {
  const dispatched: AgentConversationUpdate = {
    phase: 'dispatched',
    sessionId: exchange.targetSessionId,
    messageId: exchange.exchangeId,
    origin: 'prompted',
    prompt: message.prompt,
    delivery: message.delivery === 'auto' ? undefined : message.delivery,
    provider: exchange.provider,
    title: meta ? sessionTitle(meta) : exchange.targetSessionId.slice(0, 8),
    cwd: meta?.cwd ?? '',
    dispatchedAt: exchange.dispatchedAt,
  }
  if (meta?.model) dispatched.model = meta.model
  if (meta?.reasoningEffort) dispatched.reasoningEffort = meta.reasoningEffort
  if (serverId) dispatched.serverId = serverId
  return dispatched
}

function sessionTitle(meta: SessionMeta): string {
  return meta.customTitle || meta.slug || (meta.firstMessage ? promptTitle(meta.firstMessage) : '') || meta.sessionId.slice(0, 8)
}

export function sessionLinkOf(meta: SessionMeta | null): string | undefined {
  return meta ? sessionReferenceMarkdown({ sessionId: meta.sessionId, provider: meta.provider, title: sessionTitle(meta), cwd: '' }) : undefined
}

export function exchangeRequestFrom(event: NormalizedEvent): ExchangeRequest | null {
  if (event.type === 'question_request') return { kind: 'question', question: questionRequestFrom(event) }
  if (event.type === 'permission_request') return { kind: 'permission', permission: permissionRequestFrom(event) }
  if (event.type === 'plan') {
    const pending = describePendingInput([event])
    const blocking = pending?.kind === 'plan' && pending.blocking
    const plan: ExchangePlan = { title: extractPlanTitle(event.planContent), content: event.planContent, blocking }
    if (blocking) plan.questionId = event.questionId
    if (event.planToolUseId) plan.planToolUseId = event.planToolUseId
    return { kind: 'plan', plan }
  }
  return null
}

export interface TurnEnding {
  reply?: string
  error?: string
}

export function turnEnding(messages: readonly SessionLoadMessage[]): TurnEnding {
  const lastPrompt = messages.findLastIndex((message) => message.role === 'user')
  const turn = messages.slice(lastPrompt + 1)
  const reply = turn.findLast((message) => message.role === 'assistant' && !message.parentToolUseId && message.content.trim())?.content
  const error = turn.findLast((message) => message.role === 'system' && /^error\b/i.test(message.content.trim()))?.content
  const ending: TurnEnding = {}
  if (reply) ending.reply = reply
  if (error) ending.error = error.trim()
  return ending
}

const TURN_ENDING_WINDOW = 200

export async function lastTurnEnding(load: (limit?: number) => Promise<SessionLoadMessage[]>): Promise<TurnEnding> {
  const tail = await load(TURN_ENDING_WINDOW)
  const holdsTurn = tail.length < TURN_ENDING_WINDOW || tail.some((message) => message.role === 'user')
  return turnEnding(holdsTurn ? tail : await load())
}

export function finishOutputs(exchange: Exchange, branch: string | undefined, pullRequest: SessionOutput | null): void {
  for (const output of exchange.outputs) {
    if (output.kind === 'changed_files' && branch) output.branch = branch
  }
  if (exchange.state === 'awaiting_input') for (const output of unansweredOutputs(exchange.request)) addOutput(exchange.outputs, output)
  for (const question of exchange.questions ?? []) for (const output of unansweredOutputs({ kind: 'question', question })) addOutput(exchange.outputs, output)
  if (pullRequest) addOutput(exchange.outputs, pullRequest)
}

export function requestId(request: ExchangeRequest): string {
  if (request.kind === 'question') return request.question.questionId
  if (request.kind === 'permission') return request.permission.questionId
  return request.plan.questionId ?? request.plan.planToolUseId ?? request.plan.title
}

const CARD_ASKS = {
  standard: undefined,
  mcp_form: 'a form from an MCP server to fill in',
  mcp_url: 'a link from an MCP server to open',
  secret: 'a secret value',
  'host-link': 'approval to add a machine',
  'cloud-machine': 'choices for a cloud machine',
  'host-providers': 'a sign-in to the provider on the new machine',
  'continue-host': 'a choice of the machine to continue on',
  'product-feedback': 'approval to send feedback about Solus',
} satisfies { [kind in NonNullable<QuestionRequest['kind']>]: string | undefined }

export function requestNotice(exchange: Exchange, request: ExchangeRequest): SessionNotice {
  const target = { messageId: exchange.exchangeId, sessionId: exchange.targetSessionId, provider: exchange.provider }
  if (request.kind === 'question') {
    const notice: SessionNotice = {
      ...target,
      kind: 'question',
      questionId: request.question.questionId,
      questions: request.question.questions.map((question) => ({ question: question.question, options: (question.options ?? []).map((option) => option.label) })),
    }
    const ask = request.question.kind ? CARD_ASKS[request.question.kind] : undefined
    if (ask) notice.ask = ask
    return notice
  }
  if (request.kind === 'permission') {
    const command = z.string().safeParse(request.permission.toolInput?.command)
    const summary = request.permission.toolDescription ?? (command.success ? command.data : undefined)
    const notice: SessionNotice = { ...target, kind: 'permission', questionId: request.permission.questionId, tool: request.permission.toolTitle }
    if (summary) notice.summary = summary
    return notice
  }
  const notice: SessionNotice = { ...target, kind: 'plan', title: request.plan.title }
  if (request.plan.planToolUseId) notice.planToolUseId = request.plan.planToolUseId
  if (request.plan.questionId) notice.questionId = request.plan.questionId
  return notice
}
