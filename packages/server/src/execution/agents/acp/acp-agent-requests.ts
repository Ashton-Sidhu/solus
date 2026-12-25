import { randomUUID } from 'node:crypto'
import type { z } from 'zod'
import type { NormalizedEvent, PermissionOption } from '@solus/contracts/types'
import { resolveHomePath } from '../../../platform/paths'
import type { PermissionResponder } from '../agent-backend'
import { mcpElicitResult, mcpElicitationResponse, normalizeMcpElicitationRequest } from '../codex/codex-permissions'
import type { AcpAgent } from './acp-agent'
import type { ClientFileAccess } from './acp-client-files'
import { scopedChangeAnswer } from './acp-edit-scope'
import { acpPermissionAnswer, acpPermissionOption, solusToolPermissionAnswer } from './acp-permissions'
import type { AcpPermissionRequest, AcpToolCall } from './acp-protocol'
import type { ActiveTurn, PendingAnswer } from './acp-session-state'
import { foldOtherFields, unfoldOtherAnswers } from './antigravity-question-form'

type JsonValue = z.core.util.JSONType

export const CANCELLED_PERMISSION = { outcome: { outcome: 'cancelled' } }

export interface AcpAgentRequestHost {
  emit(threadId: string, event: NormalizedEvent): void
  record(turn: ActiveTurn, threadId: string, event: NormalizedEvent): void
  fileAccess(turn: ActiveTurn): ClientFileAccess
}

export interface AcpRequestScope {
  withdrawn: AbortSignal
  childDirectory?: string | null
  projectTool?(toolCall: AcpToolCall): NormalizedEvent[]
}

export class AcpAgentRequests {
  private readonly pending = new Map<string, PendingAnswer>()
  readonly responder: PermissionResponder

  constructor(private readonly agent: AcpAgent, private readonly host: AcpAgentRequestHost) {
    this.responder = {
      getPendingInfo: (questionId) => {
        const pending = this.pending.get(questionId)
        return pending ? { toolName: pending.toolName, sessionId: pending.threadId } : undefined
      },
      respondToPermission: (questionId, decision) => {
        const pending = this.pending.get(questionId)
        if (!pending || pending.kind !== 'permission') return false
        const chosen = pending.options.find((option) => option.optionId === decision)
        pending.finish(chosen?.optionId ?? acpPermissionOption(pending.options, decision === 'allow' || decision === 'allow-session' ? 'allow' : 'deny'))
        return true
      },
      respondToQuestion: (questionId, answers) => {
        const pending = this.pending.get(questionId)
        if (!pending || pending.kind === 'permission') return false
        if (pending.kind === 'form') {
          pending.finish(answers)
          return true
        }
        const answer = Object.values(answers)[0]
        pending.finish(pending.options.find((option) => option.name === answer)?.optionId ?? null)
        return true
      },
      clearPendingForSession: (threadId) => {
        for (const pending of this.pending.values()) if (pending.threadId === threadId) pending.finish(null)
      },
      setCurrentSessionId: () => {},
    }
  }

  hasPending(threadId: string | null): boolean {
    for (const pending of this.pending.values()) if (pending.threadId === threadId) return true
    return false
  }

  async permission(turn: ActiveTurn, threadId: string, request: AcpPermissionRequest, scope: AcpRequestScope): Promise<JsonValue> {
    const { withdrawn } = scope
    const select = (optionId: string | null): JsonValue => optionId ? { outcome: { outcome: 'selected', optionId } } : CANCELLED_PERMISSION
    const projected = scope.projectTool ? scope.projectTool(request.toolCall) : turn.normalizer.push({ ...request.toolCall, sessionUpdate: 'tool_call_update' })
    for (const event of projected) this.host.record(turn, threadId, event)
    const toolCallId = request.toolCall.toolCallId
    if (this.agent.isQuestion(toolCallId)) {
      if (turn.unattended) return CANCELLED_PERMISSION
      return select(await this.ask(turn, threadId, request, 'question', withdrawn))
    }
    const prefix = `mcp__${this.agent.mcpServerName}__`
    const presented = this.agent.nameTool(request.toolCall)?.toolName
    const solusAnswer = presented?.startsWith(prefix) ? solusToolPermissionAnswer(turn.permissionMode, presented.slice(prefix.length), turn.toolsByName) : null
    const baseAnswer = solusAnswer ?? (turn.nativeAuto
      ? 'ask'
      : await scopedChangeAnswer(turn.permissionMode, request.toolCall, acpPermissionAnswer(turn.permissionMode, request.toolCall.kind), { ...this.host.fileAccess(turn), ...(scope.childDirectory && { cwd: resolveHomePath(scope.childDirectory) }) }))
    const answer = turn.unattended ? (baseAnswer === 'allow' ? 'allow' : 'deny') : baseAnswer
    const optionId = answer === 'ask' ? await this.ask(turn, threadId, request, 'permission', withdrawn) : acpPermissionOption(request.options, answer)
    const chosen = request.options.find((option) => option.optionId === optionId)
    if (chosen && (chosen.kind === 'reject_once' || chosen.kind === 'reject_always')) {
      turn.handle.permissionDenials.push({ tool_name: request.toolCall.title ?? request.toolCall.kind ?? 'Tool', tool_use_id: toolCallId })
    }
    return select(optionId)
  }

  async form(turn: ActiveTurn, threadId: string, params: JsonValue | undefined, withdrawn: AbortSignal): Promise<JsonValue> {
    if (turn.unattended) return { action: 'cancel' }
    const form = normalizeMcpElicitationRequest(params)
    if (form?.request.kind !== 'mcp_form') return { action: 'decline' }
    const agentAnswerableForm = this.agent.id === 'antigravity' && !form.request.serverName && form.requiredFields &&
      !form.questions.some((question) => question.id === '__action')
      ? { requiredFields: form.requiredFields }
      : undefined
    const questions = agentAnswerableForm ? foldOtherFields(form.questions) : form.questions
    const answers = await this.waitForAnswer<Record<string, string>>(turn, threadId, (finish) => ({ kind: 'form', threadId, toolName: 'AskUserQuestion', finish }), (questionId) => ({
      type: 'question_request',
      questionId,
      questions,
      kind: 'mcp_form',
      agentAnswerableForm,
    }), withdrawn)
    if (!answers) return { action: 'cancel' }
    const fields = agentAnswerableForm ? unfoldOtherAnswers(form.questions, questions, answers) : answers
    const result = mcpElicitResult(mcpElicitationResponse(params, fields))
    return result.action === 'accept' ? { action: 'accept', content: result.content ?? {} } : { action: result.action }
  }

  private waitForAnswer<Answer>(
    turn: ActiveTurn,
    threadId: string,
    entry: (finish: (answer: Answer | null) => void) => PendingAnswer,
    event: (questionId: string) => NormalizedEvent,
    withdrawn: AbortSignal,
  ): Promise<Answer | null> {
    const questionId = randomUUID()
    const signal = AbortSignal.any([turn.handle.abortController.signal, withdrawn])
    if (withdrawn.aborted) return Promise.resolve(null)
    return new Promise((resolve) => {
      const finish = (answer: Answer | null) => {
        if (!this.pending.delete(questionId)) return
        signal.removeEventListener('abort', onAbort)
        this.host.emit(threadId, { type: 'permission_resolved', questionId })
        resolve(answer)
      }
      const onAbort = () => finish(null)
      this.pending.set(questionId, entry(finish))
      signal.addEventListener('abort', onAbort, { once: true })
      this.host.emit(threadId, event(questionId))
    })
  }

  private ask(turn: ActiveTurn, threadId: string, request: AcpPermissionRequest, kind: 'permission' | 'question', withdrawn: AbortSignal): Promise<string | null> {
    const toolName = request.toolCall.title ?? request.toolCall.kind ?? 'Tool'
    if (kind === 'permission') turn.handle.sawPermissionRequest = true
    return this.waitForAnswer<string>(turn, threadId, (finish) => ({ threadId, toolName, kind, options: request.options, finish }), (questionId) => kind === 'question'
        ? {
            type: 'question_request',
            questionId,
            questions: [{ id: request.toolCall.toolCallId, question: toolName, options: request.options.map((option) => ({ label: option.name })), multiSelect: false }],
          }
        : {
            type: 'permission_request',
            questionId,
            toolName,
            toolUseId: request.toolCall.toolCallId,
            options: request.options.map((option): PermissionOption => ({ id: option.optionId, label: option.name, kind: option.kind.startsWith('allow') ? 'allow' : 'deny' })),
            startedAtMs: Date.now(),
          }, withdrawn)
  }
}
