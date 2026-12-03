import { questionReply } from '@solus/contracts/question-history'
import { addMachineOutcomeAnswers, hostProvidersSkipAnswers } from '@solus/contracts/add-machine'
import { cloudMachineAnswers } from '@solus/contracts/cloud-machine-card'
import { CONTINUE_HOST_LABEL_KEY, parseContinueHostAnswers } from '@solus/contracts/session-continuation'
import { createLogger } from '../../logger'
import { captureServerEvent } from '../../analytics'
import { asyncQuestionStore } from '../../data/sessions/async-questions'
import type { ResolvedInput } from '../orchestration/session-outputs'
import type { AgentBackend } from '../agents/agent-backend'
import type { NormalizedEvent, PermissionDecision, QuestionAnswer } from '@solus/contracts/types'
import { attributionOf, type Actor, type AgentVia } from '../../admission/actor'
import { mayAnswerFor } from './turn-organization'
import type { SessionRuntime } from '../session-runtime'
import { declineSecretRequests } from './secret-requests'
import { sameUser, userKey } from '@solus/contracts/user'
import { recordNotification } from '../../data/notifications/store'
import { getDatabase } from '../../db/database'
import { LOCAL_ORGANIZATION_ID } from '../../host/machine-kind'

const log = createLogger('SessionRuntime', 'input-requests.ts')

/** What a person's answer to a permission or a plan was, for the senders waiting on it. */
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

/**
 * What a person chose on a permission or a plan, as every client reads it on the
 * resolution (plan 004 F4). Read from the option's kind, never its label alone;
 * an option the request did not offer names no decision.
 */
export function permissionDecisionFor(pendingEvent: NormalizedEvent | undefined, optionId: string): PermissionDecision | undefined {
  const options = pendingEvent?.type === 'permission_request' || pendingEvent?.type === 'plan' ? pendingEvent.options : []
  const option = options.find((candidate) => candidate.id === optionId)
  if (option?.kind === 'deny') return 'denied'
  if (option?.kind !== 'allow') return undefined
  return /session|always/i.test(`${option.id} ${option.label}`) ? 'approved_for_session' : 'approved'
}

/** Feedback goes only with a denial, of a request whose provider can carry it to the agent. */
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

/**
 * Questions a Solus agent tool raised itself, such as an integration's MCP
 * elicitation (integrations/gateway.ts). The tool emits the `question_request`
 * through its context like a provider does; the answer comes back here, not to
 * the provider's permission responder, which never saw the question.
 */
const toolQuestionAnswerers = new Map<string, (answers: Record<string, string>) => void>()

/** Sends the answer to `questionId` to `answer`. Call the returned function when the tool stops waiting. */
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

/**
 * Permissions, questions, and plans a run waits on: who holds each request,
 * the answers to them, and the cards that close when a run ends.
 */
export class InputRequests {
  /** What was chosen for a permission whose resolution the provider has yet to report, by question id. */
  private permissionAnswers = new Map<string, PermissionDecision>()
  /** questionId → sessionId index so we can resolve which backend owns a question without iterating all backends. */
  questionIdToSession = new Map<string, string>()

  constructor(private readonly rt: SessionRuntime) {}

  pendingInputEventsForSession(sessionId: string): NormalizedEvent[] {
    return [...(this.rt.activeSessions.get(sessionId)?.pendingInputEvents ?? []), ...asyncQuestionStore.pendingQuestions(sessionId)]
  }

  /** Attention entries are keyed by the provider's thread id (seam (b)). */
  isPendingAttentionLive(agentSessionId: string): boolean {
    const sessionId = this.rt.agentSessionToSession.get(agentSessionId)
    if (!sessionId) return false
    const session = this.rt.activeSessions.get(sessionId)
    if (!session?.pendingInputEvents.some(
      (event) => event.type === 'permission_request' || event.type === 'question_request',
    )) return false
    return !!this.rt.watchers.watches.get(sessionId)?.size
  }

  /**
   * Names whose turn raised a request or reached a limit (plan 004 F2): the
   * person whose login the turn runs on, also while background work holds it
   * after the turn (`actorOfSession`). Only that person answers the card
   * (docs/plans/provider-terms-compliance.md decision 4). The pending copy is the
   * same object, so a client that joins later reads the name on the replay too.
   * Live only; the host's own work names no one.
   */
  stampTurnAuthor(sessionId: string, event: NormalizedEvent): void {
    if (event.type !== 'permission_request' && event.type !== 'question_request' && event.type !== 'rate_limit') return
    const actor = this.rt.actorOfSession(sessionId)
    if (actor?.user) event.turnAuthor = actor.user
  }

  /**
   * A teammate waits on a card that only its turn's author can answer: tell the
   * author in their notifications. One notice for each card and teammate, so a
   * second press changes nothing. False when the card is gone, names no author,
   * is the caller's own, or the session has no organization to have teammates in.
   */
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
    const created = await recordNotification(getDatabase(), {
      organizationId,
      eventId: `session.answer_requested:${questionId}:${userKey(actor.user.id)}`,
      recipients: [userKey(author.id)],
      facts: { kind: 'session.answer_requested', request: event.type === 'permission_request' ? 'permission' : 'question' },
      resource: { kind: 'session', sessionId },
      by: { kind: 'user', user: actor.user },
      summary: { title: (meta?.customTitle ?? meta?.firstMessage ?? 'A session').slice(0, 300) },
    })
    log.info('turn_author_reminded', { sessionId, questionId, created: created.length })
    return true
  }

  /** Says what was chosen on the provider's report of the answer. Who chose it is an activity of its own. */
  nameDecision(event: Extract<NormalizedEvent, { type: 'permission_resolved' }>): void {
    const decision = this.permissionAnswers.get(event.questionId)
    this.permissionAnswers.delete(event.questionId)
    event.decision ??= decision
  }

  /** Answers a permission `askingSessionId` is waiting on. The answer goes to
   *  that session only: a question id that session is not waiting on — another
   *  session's, one already answered, or one from a turn that ended — is refused.
   *  `feedback` goes with a denial to the agent that asked; a request that does
   *  not take it, or an option that is not a denial, throws and stays pending. */
  respondToPermission(askingSessionId: string, questionId: string, optionId: string, updatedPlan: string | undefined, actor: Actor, feedback?: string): boolean {
    const pending = this.pendingQuestion(askingSessionId, questionId)
    if (!pending) return false
    const { sessionId, backend: b, event: pendingEvent } = pending
    if (feedback !== undefined && !takesFeedback(pendingEvent, optionId)) throw new Error('This request does not take feedback')
    const pendingInfo = b.permissions.getPendingInfo(questionId)
    if (!b.permissions.respondToPermission(questionId, optionId, updatedPlan, feedback)) return false
    // Codex reports the resolution later (`serverRequest/resolved`); it carries
    // what was chosen. Claude reports none, so the host says it now. Who decided
    // is recorded once, as activity every client reads (plan 004 F4, plans/012 §5).
    const decision = permissionDecisionFor(pendingEvent, optionId)
    if (b.id === 'codex') { if (decision) this.permissionAnswers.set(questionId, decision) }
    else this.rt.publish(sessionId, { type: 'permission_resolved', questionId, decision })
    if (decision && actor.user) {
      const tool = pendingInfo?.toolName ?? (pendingEvent.type === 'permission_request' ? pendingEvent.toolName : 'a permission request')
      void this.rt.recordActivity({ kind: 'session', id: sessionId }, actor, { kind: 'permission_decided', questionId, tool, decision })
    }
    this.rt.sessionEmitter.resolvePermission(sessionId, questionId, optionId)
    // Before a rejection cancels the run and its exchanges settle.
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
      // The permission responder only knows the provider's thread id.
      const agentSessionId = pendingInfo.sessionId
      if (agentSessionId) b.cancelSession(agentSessionId)
      // A rejected plan is not a stop, so the status names no stopper.
      this.rt.statuses.endTurn(sessionId, 'interrupted')
    }
    return true
  }

  /** Answers a question `askingSessionId` is waiting on; refused like a permission. */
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
      // The answered card stays in the conversation as one line, with the chosen host's label (docs/plans/continue-on-another-host.md decision 3).
      const chosen = parseContinueHostAnswers(answers)
      const label = chosen?.status === 'chosen' ? question.continueHost?.targets.find((target) => target.hostId === chosen.hostId)?.label : undefined
      // Only the answer: the card's line says what happened, with no activity row beside it.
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
      asyncQuestionStore.settle(questionId, 'dismissed')
      this.rt.publish(sessionId, { type: 'permission_resolved', questionId })
      this.rt.statuses.questionsChanged(agentSessionId, sessionId)
      return
    }
    try {
      asyncQuestionStore.saveAnswer(questionId, answers)
      const sender = agent && attributionOf(actor, agent)
      // Steering can interrupt a provider callback. Let any other open blocking card settle first.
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

  /**
   * A person sent a message instead of an answer: decline each open card that
   * the composer does not take as the answer, so the turn goes on and the
   * message steers it. These are a secret card, an Add machine card, a Sign in card, a machine card, an MCP
   * elicitation, and a permission (as mobile does before it sends). A plan and
   * a question stay open: the composer sends the text as their answer.
   */
  async declineForMessage(sessionId: string, actor: Actor): Promise<void> {
    declineSecretRequests(sessionId)
    for (const event of [...(this.rt.activeSessions.get(sessionId)?.pendingInputEvents ?? [])]) {
      if (event.type === 'permission_request' && event.toolName !== 'ExitPlanMode') {
        const deny = event.options.find((option) => option.kind === 'deny')
        if (deny) this.respondToPermission(sessionId, event.questionId, deny.id, undefined, actor)
      } else if (event.type === 'question_request' && event.kind === 'host-link') {
        await this.respondToQuestion(sessionId, event.questionId, addMachineOutcomeAnswers({ status: 'declined' }), actor)
      } else if (event.type === 'question_request' && event.kind === 'host-providers') {
        await this.respondToQuestion(sessionId, event.questionId, hostProvidersSkipAnswers(), actor)
      } else if (event.type === 'question_request' && event.kind === 'cloud-machine') {
        await this.respondToQuestion(sessionId, event.questionId, cloudMachineAnswers({ status: 'declined' }), actor)
      } else if (event.type === 'question_request' && (event.kind === 'mcp_form' || event.kind === 'mcp_url')) {
        await this.respondToQuestion(sessionId, event.questionId, { __action: 'decline' }, actor)
      } else continue
      log.info('pending_input_declined_by_message', { sessionId, questionId: event.questionId, type: event.type })
    }
  }

  /** The request `askingSessionId` is waiting on under `questionId`, with the
   *  backend that answers it. Null unless that live session holds it now. */
  private pendingQuestion(
    askingSessionId: string,
    questionId: string,
  ): { sessionId: string; backend: AgentBackend; event: NormalizedEvent } | null {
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

  /**
   * Closes every blocking request a run holds without an answer, when the run
   * exits, stops, or dies. The provider is told no, and every client learns
   * that the card can no longer be answered. Async questions are kept in SQLite,
   * not here, so they stay open after the provider exits.
   */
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
