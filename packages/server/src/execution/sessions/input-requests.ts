import { questionReply } from '@solus/contracts/question-history'
import { addMachineOutcomeAnswers, hostProvidersSkipAnswers } from '@solus/contracts/add-machine'
import { cloudMachineAnswers } from '@solus/contracts/cloud-machine-card'
import { productFeedbackAnswers } from '@solus/contracts/product-feedback'
import { CONTINUE_HOST_LABEL_KEY, parseContinueHostAnswers } from '@solus/contracts/session-continuation'
import { createLogger } from '../../logger'
import { captureServerEvent } from '../../analytics'
import { asyncQuestionStore } from '../../data/sessions/async-questions'
import type { ResolvedInput } from '../orchestration/session-outputs'
import type { AgentBackend } from '../agents/agent-backend'
import type { NormalizedEvent, PermissionDecision, QuestionAnswer } from '@solus/contracts/types'
import { privateProviderInstances } from '../seats/provider-instances'
import { isHostAdmin } from '../../admission/principal'
import { attributionOf, ownerKeyOf, type Actor, type AgentVia } from '../../admission/actor'
import { mayAnswerFor } from './turn-organization'
import type { SessionRuntime } from '../session-runtime'
import { declineSecretRequests } from './secret-requests'
import { permissionAsk, questionAsk, requestText } from './pending-input'
import { sameUser, userKey } from '@solus/contracts/user'
import { notify } from '../../data/notifications/store'
import { getDatabase } from '../../db/database'
import { LOCAL_ORGANIZATION_ID } from '../../host/machine-kind'

const log = createLogger('SessionRuntime', 'input-requests.ts')

interface PendingInput {
  sessionId: string
  backend: AgentBackend
  event: NormalizedEvent
}

function permissionAnswer(
  pendingEvent: NormalizedEvent | undefined,
  toolName: string | undefined,
  optionId: string,
  updatedPlan: string | undefined,
): ResolvedInput {
  const options = pendingEvent?.type === 'permission_request' || pendingEvent?.type === 'plan' ? pendingEvent.options : []
  const allowed = options.find((option) => option.id === optionId)?.kind === 'allow'
  return toolName === 'ExitPlanMode' || pendingEvent?.type === 'plan'
    ? { kind: 'plan', allowed, edited: !!updatedPlan }
    : { kind: 'permission', toolName, allowed }
}

export function permissionDecisionFor(pendingEvent: NormalizedEvent | undefined, optionId: string): PermissionDecision | undefined {
  const options = pendingEvent?.type === 'permission_request' || pendingEvent?.type === 'plan' ? pendingEvent.options : []
  const option = options.find((candidate) => candidate.id === optionId)
  if (option?.kind === 'deny') return 'denied'
  if (option?.kind !== 'allow') return undefined
  if (optionId === 'acceptForProject') return 'approved_for_project'
  return /session|always/i.test(`${option.id} ${option.label}`) ? 'approved_for_session' : 'approved'
}

function takesFeedback(pendingEvent: NormalizedEvent, optionId: string): boolean {
  return pendingEvent.type === 'permission_request' && !!pendingEvent.supportsFeedback && permissionDecisionFor(pendingEvent, optionId) === 'denied'
}

export function eventHasQuestionId(event: NormalizedEvent, questionId: string): boolean {
  return 'questionId' in event && event.questionId === questionId
}

function isStandardQuestion(event: NormalizedEvent): event is Extract<NormalizedEvent, { type: 'question_request' }> & { kind?: 'standard' } {
  return event.type === 'question_request' && (!event.kind || event.kind === 'standard')
}

export function isAgentAnswerableQuestion(event: NormalizedEvent): event is Extract<NormalizedEvent, { type: 'question_request' }> {
  return isStandardQuestion(event) || (event.type === 'question_request' && event.kind === 'mcp_form' && !!event.agentAnswerableForm)
}

const toolQuestionAnswerers = new Map<string, (answers: Record<string, string>) => void>()

export function answerToolQuestionWith(questionId: string, answer: (answers: Record<string, string>) => void): () => void {
  toolQuestionAnswerers.set(questionId, answer)
  return () => { if (toolQuestionAnswerers.get(questionId) === answer) toolQuestionAnswerers.delete(questionId) }
}

function answerToolQuestion(questionId: string, answers: Record<string, string>): boolean {
  const answer = toolQuestionAnswerers.get(questionId)
  if (!answer) return false
  toolQuestionAnswerers.delete(questionId)
  answer(answers)
  return true
}

export class InputRequests {
  private permissionAnswers = new Map<string, PermissionDecision>()
  questionIdToSession = new Map<string, string>()

  constructor(private readonly rt: SessionRuntime) {}

  pendingInputEventsForSession(sessionId: string): NormalizedEvent[] {
    return [...(this.rt.activeSessions.get(sessionId)?.pendingInputEvents ?? []), ...asyncQuestionStore.pendingQuestions(sessionId)]
  }

  isPendingAttentionLive(agentSessionId: string): boolean {
    const sessionId = this.rt.agentSessionToSession.get(agentSessionId)
    if (!sessionId) return false
    const session = this.rt.activeSessions.get(sessionId)
    if (!session?.pendingInputEvents.some(
      (event) => event.type === 'permission_request' || event.type === 'question_request',
    )) return false
    return !!this.rt.watchers.watches.get(sessionId)?.size
  }

  stampTurnAuthor(sessionId: string, event: NormalizedEvent): void {
    if (event.type !== 'permission_request' && event.type !== 'question_request' && event.type !== 'rate_limit') return
    const actor = this.rt.actorOfSession(sessionId)
    if (actor?.user) event.turnAuthor = actor.user
  }

  async remindTurnAuthor(sessionId: string, questionId: string, actor: Actor): Promise<boolean> {
    const pending = this.pendingQuestion(sessionId, questionId)
    if (!pending) return false
    const { event } = pending
    if (event.type !== 'permission_request' && event.type !== 'question_request') return false
    const author = event.turnAuthor
    if (!author || !actor.user || sameUser(author.id, actor.user.id)) return false
    const organizationId = await this.rt.turnOrganization(sessionId) ?? LOCAL_ORGANIZATION_ID
    if (organizationId === LOCAL_ORGANIZATION_ID) return false
    const meta = await this.rt.history.sessionInfoOrRecord(sessionId)
    if (!this.pendingQuestion(sessionId, questionId)) return false
    await notify(getDatabase(), {
      organizationId,
      eventId: `session.answer_requested:${questionId}:${userKey(actor.user.id)}`,
      recipients: [userKey(author.id)],
      facts: { kind: 'session.answer_requested', request: event.type === 'permission_request' ? permissionAsk(event) : questionAsk(event) },
      subject: { kind: 'session', sessionId, requestId: questionId },
      by: { kind: 'user', user: actor.user },
      title: meta?.customTitle ?? meta?.firstMessage ?? 'A session',
      text: requestText(event),
    })
    log.info('turn_author_reminded', { sessionId, questionId })
    return true
  }

  pendingRequestIds(sessionId: string): string[] {
    const ids = this.pendingInputEventsForSession(sessionId).flatMap((event) => 'questionId' in event ? [event.questionId] : [])
    const userAction = this.rt.backgroundTasks.userAction(sessionId)
    return userAction ? [...ids, userAction.taskId] : ids
  }

  nameDecision(event: Extract<NormalizedEvent, { type: 'permission_resolved' }>): void {
    const decision = this.permissionAnswers.get(event.questionId)
    this.permissionAnswers.delete(event.questionId)
    event.decision ??= decision
  }

  private sendPermissionDecision(
    pending: PendingInput, questionId: string, optionId: string, actor: Actor, updatedPlan?: string, feedback?: string,
  ) {
    const { sessionId, backend: b, event: pendingEvent } = pending
    if (feedback !== undefined && !takesFeedback(pendingEvent, optionId)) throw new Error('This request does not take feedback')
    const pendingInfo = b.permissions.getPendingInfo(questionId)
    const decision = permissionDecisionFor(pendingEvent, optionId)
    if (optionId === 'acceptForProject') {
      const project = pendingInfo?.toolApproval?.project
      if (b.id !== 'codex' || decision !== 'approved_for_project' || !project
        || !isHostAdmin(actor.principal) || project.personKey !== ownerKeyOf(actor)) return false
      privateProviderInstances().approveCodexTool(project.personKey, project.approval)
    }
    if (!b.permissions.respondToPermission(questionId, optionId === 'acceptForProject' ? 'accept' : optionId, updatedPlan, feedback)) return false
    if (decision === 'approved_for_project') this.rt.emit('provider-instances-changed')
    if (b.id === 'codex' && !pendingInfo?.toolApproval) {
      if (decision) this.permissionAnswers.set(questionId, decision)
    } else {
      this.rt.publish(sessionId, { type: 'permission_resolved', questionId, decision })
    }
    return { pendingInfo, decision }
  }

  respondToPermission(askingSessionId: string, questionId: string, optionId: string, updatedPlan: string | undefined, actor: Actor, feedback?: string): boolean {
    const pending = this.pendingQuestion(askingSessionId, questionId)
    if (!pending) return false
    const result = this.sendPermissionDecision(pending, questionId, optionId, actor, updatedPlan, feedback)
    if (!result) return false
    const { sessionId, backend: b, event: pendingEvent } = pending
    const { pendingInfo, decision } = result
    if (decision && actor.user) {
      const tool = pendingInfo?.toolName ?? (pendingEvent.type === 'permission_request' ? pendingEvent.toolName : 'a permission request')
      void this.rt.recordActivity({ kind: 'session', id: sessionId }, actor, { kind: 'permission_decided', questionId, tool, decision })
    }
    this.rt.sessionEmitter.resolvePermission(sessionId, questionId, optionId)
    const resolved = permissionAnswer(pendingEvent, pendingInfo?.toolName, optionId, updatedPlan)
    this.rt.reportToActiveRun(sessionId, (run) => this.rt.orchestration?.received.inputResolved(run, resolved))
    this.clearPendingInputEvent(questionId)
    this.questionIdToSession.delete(questionId)
    const analytics = { decision: optionId, tool_name: pendingInfo?.toolName }
    captureServerEvent('permission_responded', analytics)
    if (pendingInfo?.toolName === 'ExitPlanMode') {
      captureServerEvent('plan_responded', { approved: optionId === 'allow' })
    }
    if (pendingInfo?.toolName === 'ExitPlanMode' && optionId === 'deny') {
      const agentSessionId = pendingInfo.sessionId
      if (agentSessionId) b.cancelSession(agentSessionId)
      this.rt.statuses.endTurn(sessionId, 'interrupted')
    }
    return true
  }

  async respondToQuestion(askingSessionId: string, questionId: string, answers: Record<string, string>, actor: Actor, agent?: AgentVia): Promise<boolean> {
    const sessionId = askingSessionId
    const admission = this.rt.dispatch.admission
    if (agent && admission && !await mayAnswerFor(actor.principal, sessionId, admission)) return false
    const asyncQuestion = asyncQuestionStore.claim(sessionId, questionId)
    if (asyncQuestion) {
      await this.respondToAsyncQuestion(sessionId, asyncQuestion.agentSessionId, { questionId, questions: asyncQuestion.questions, answers }, actor, agent)
      return true
    }
    const pending = this.pendingQuestion(askingSessionId, questionId)
    if (!pending || pending.event.type !== 'question_request' || (agent && !isAgentAnswerableQuestion(pending.event))) return false
    const { sessionId: pendingSessionId, backend: b, event: question } = pending
    if (!answerToolQuestion(questionId, answers) && !b.permissions.respondToQuestion(questionId, answers)) return false
    this.rt.reportToActiveRun(pendingSessionId, (run) => this.rt.orchestration?.received.inputResolved(run, { kind: 'question', questions: question.questions, answers }))
    this.rt.sessionEmitter.resolveQuestion(pendingSessionId, questionId)
    if (isStandardQuestion(question) || (agent && question.agentAnswerableForm)) {
      this.recordQuestionAnswer(pendingSessionId, { questionId, questions: question.questions, answers }, actor, agent)
    } else if (question.kind === 'continue-host') {
      const chosen = parseContinueHostAnswers(answers)
      const label = chosen?.status === 'chosen' ? question.continueHost?.targets.find((target) => target.hostId === chosen.hostId)?.label : undefined
      const answer = { questionId, questions: question.questions, answers: label ? { ...answers, [CONTINUE_HOST_LABEL_KEY]: label } : answers }
      this.rt.publish(pendingSessionId, { type: 'question_answered', answer, timestamp: Date.now() })
    }
    this.clearPendingInputEvent(questionId)
    this.questionIdToSession.delete(questionId)
    return true
  }

  private async respondToAsyncQuestion(sessionId: string, agentSessionId: string, answer: QuestionAnswer, actor: Actor, agent?: AgentVia): Promise<void> {
    const { questionId, answers } = answer
    const reply = questionReply(answer)
    if (!reply) {
      this.rt.reportToActiveRun(sessionId, (run) => this.rt.orchestration?.received.questionClosed(run, questionId, null))
      asyncQuestionStore.settle(questionId, 'dismissed')
      this.rt.publish(sessionId, { type: 'permission_resolved', questionId })
      this.rt.statuses.questionsChanged(agentSessionId, sessionId)
      return
    }
    try {
      asyncQuestionStore.saveAnswer(questionId, answers)
      this.rt.reportToActiveRun(sessionId, (run) => this.rt.orchestration?.received.questionClosed(run, questionId, { kind: 'question', questions: answer.questions, answers }))
      const sender = agent && attributionOf(actor, agent)
      const delivery = agent && this.rt.activeSessions.get(sessionId)?.hasPendingInput ? 'queue' : 'steer'
      await this.rt.dispatch.promptSession(sessionId, reply, delivery, {
        actor, via: 'question-answer', sender: sender?.kind === 'agent' ? sender : undefined,
      })
    } catch (error) {
      asyncQuestionStore.settle(questionId, 'pending')
      throw error
    }
    asyncQuestionStore.settle(questionId, 'answered')
    this.rt.statuses.questionsChanged(agentSessionId, sessionId)
    this.recordQuestionAnswer(sessionId, answer, actor, agent)
  }

  private recordQuestionAnswer(sessionId: string, answer: QuestionAnswer, actor: Actor, agent?: AgentVia): void {
    this.rt.publish(sessionId, { type: 'question_answered', answer, timestamp: Date.now() })
    if (actor.user || agent) {
      void this.rt.recordActivity({ kind: 'session', id: sessionId }, actor, { kind: 'question_answered', questionId: answer.questionId }, undefined, agent)
    }
  }

  async declineForMessage(sessionId: string, actor: Actor): Promise<void> {
    declineSecretRequests(sessionId)
    for (const event of [...(this.rt.activeSessions.get(sessionId)?.pendingInputEvents ?? [])]) {
      // A sub-agent's request belongs to the session, not to the turn this message answers.
      if (event.type === 'permission_request' && event.toolName !== 'ExitPlanMode' && !event.subagent) {
        const deny = event.options.find((option) => option.kind === 'deny')
        if (deny) this.respondToPermission(sessionId, event.questionId, deny.id, undefined, actor)
      } else if (event.type === 'question_request' && event.kind === 'host-link') {
        await this.respondToQuestion(sessionId, event.questionId, addMachineOutcomeAnswers({ status: 'declined' }), actor)
      } else if (event.type === 'question_request' && event.kind === 'host-providers') {
        await this.respondToQuestion(sessionId, event.questionId, hostProvidersSkipAnswers(), actor)
      } else if (event.type === 'question_request' && event.kind === 'cloud-machine') {
        await this.respondToQuestion(sessionId, event.questionId, cloudMachineAnswers({ status: 'declined' }), actor)
      } else if (event.type === 'question_request' && event.kind === 'product-feedback') {
        await this.respondToQuestion(sessionId, event.questionId, productFeedbackAnswers({ status: 'declined' }), actor)
      } else if (event.type === 'question_request' && (event.kind === 'mcp_form' || event.kind === 'mcp_url')) {
        await this.respondToQuestion(sessionId, event.questionId, { __action: 'decline' }, actor)
      } else continue
      log.info('pending_input_declined_by_message', { sessionId, questionId: event.questionId, type: event.type })
    }
  }

  private pendingQuestion(
    askingSessionId: string,
    questionId: string,
  ): PendingInput | null {
    const sessionId = askingSessionId
    const owner = this.questionIdToSession.get(questionId)
    if (owner !== sessionId) {
      log.warn('answer_refused', { askingSessionId, questionId, ownerSessionId: owner ?? null, reason: owner ? 'other_session' : 'not_pending' })
      return null
    }
    const session = this.rt.activeSessions.get(sessionId)
    const event = session?.pendingInputEvents.find((pendingEvent) => eventHasQuestionId(pendingEvent, questionId))
    const backend = session ? this.rt.backends.get(session.backendId) : undefined
    if (!event || !backend) {
      log.warn('answer_refused', { askingSessionId, questionId, ownerSessionId: owner, reason: 'not_pending' })
      return null
    }
    return { sessionId, backend, event }
  }

  expirePendingInput(backend: AgentBackend, agentSessionId: string): void {
    backend.permissions.clearPendingForSession(agentSessionId)
    const sessionId = this.rt.agentSessionToSession.get(agentSessionId)
    const session = sessionId ? this.rt.activeSessions.get(sessionId) : undefined
    if (!sessionId || !session) return
    const expired = session.pendingInputEvents.filter((event) => event.type === 'permission_request' || event.type === 'question_request')
    if (!expired.length) return
    session.pendingInputEvents = session.pendingInputEvents.filter((event) => event.type !== 'permission_request' && event.type !== 'question_request')
    session.hasPendingInput = session.pendingInputEvents.length > 0
    for (const event of expired) {
      this.questionIdToSession.delete(event.questionId)
      this.rt.publish(sessionId, { type: 'permission_resolved', questionId: event.questionId, expired: 'run_ended' })
    }
    log.info('pending_input_expired', { sessionId, agentSessionId, count: expired.length })
  }

  private clearPendingInputEvent(questionId: string): void {
    const match = (event: NormalizedEvent) => eventHasQuestionId(event, questionId)

    for (const session of this.rt.activeSessions.values()) {
      if (!session.pendingInputEvents.length) continue
      const before = session.pendingInputEvents.length
      session.pendingInputEvents = session.pendingInputEvents.filter((e) => !match(e))
      session.hasPendingInput = session.pendingInputEvents.length > 0

      if (session.pendingInputEvents.length !== before) {
        this.rt.statuses.refresh(session.sessionId)
        this.rt.publish(session.sessionId, {
          type: 'pending_input_sync',
          pendingInputEvents: [...session.pendingInputEvents],
        })
      }
    }
  }
}
