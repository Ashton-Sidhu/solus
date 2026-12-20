import type { z } from 'zod'
import type { NormalizedEvent } from '@solus/contracts/types'
import { CANCELLED_PERMISSION, type AcpAgentRequests } from './acp-agent-requests'
import { AGENT_WORK_QUIET_MS } from './acp-agent-work'
import type { AcpChildStep } from './acp-child-sessions'
import type { AcpForegroundEnd } from './acp-foreground-work'
import type { AcpSessionUpdate } from './acp-protocol'
import type { ActiveTurn, LiveSession } from './acp-session-state'
import { AcpV2Session } from './acp-v2-session'

type JsonValue = z.core.util.JSONType

export interface AcpChildWorkHost {
  onRootUpdate(live: LiveSession, update: AcpSessionUpdate): void
  record(turn: ActiveTurn, threadId: string, event: NormalizedEvent): void
  wake(live: LiveSession): void
  turnForRequest(live: LiveSession, agentSessionId: string): Promise<ActiveTurn | null>
}

const MAX_HELD_STEPS = 2_000

export class AcpChildWork {
  constructor(private readonly requests: AcpAgentRequests, private readonly host: AcpChildWorkHost) {}

  sessionFor(live: LiveSession): AcpV2Session {
    return new AcpV2Session({
      onRootUpdate: (update) => this.host.onRootUpdate(live, update),
      onRootEnd: (end) => this.onRootEnd(live, end),
      onChildStep: (step) => this.onStep(live, step),
    })
  }

  isBusy(live: LiveSession, v2: AcpV2Session, turn: ActiveTurn): boolean {
    return v2.foreground.isActive || turn.childCards?.isWorking === true || this.requests.hasPending(live.threadId)
      || Date.now() - live.agentWork.lastUpdateAt < AGENT_WORK_QUIET_MS
  }

  takeHeld(live: LiveSession): void {
    for (const step of live.heldSteps.splice(0)) this.push(live, step)
  }

  endTurn(live: LiveSession, v2: AcpV2Session, turn: ActiveTurn, threadId: string, cancelled: boolean): void {
    this.requests.responder.clearPendingForSession(threadId)
    if (cancelled) {
      for (const child of v2.children.working()) if (child.canCancel) live.connection.notify('session/cancel', { sessionId: child.id })
    }
    const interruption = live.connection.isClosed ? 'The agent connection closed before the subagent finished.' : cancelled ? 'The subagent was stopped.' : null
    for (const event of turn.childCards?.finish(interruption) ?? []) this.host.record(turn, threadId, event)
  }

  async permission(live: LiveSession, v2: AcpV2Session, params: JsonValue | undefined, withdrawn: AbortSignal): Promise<JsonValue> {
    const call = v2.permission(params)
    const turn = call && await this.host.turnForRequest(live, call.request.sessionId)
    if (!turn || !live.threadId) return CANCELLED_PERMISSION
    const { request, child, toolCall } = call
    if (!child || !turn.childCards) return this.requests.permission(turn, live.threadId, request, { withdrawn, projectTool: toolCall ? undefined : () => [] })
    const events = toolCall ? turn.childCards.pushTool(child, toolCall) : []
    const scoped = { ...request, toolCall: { ...request.toolCall, toolCallId: turn.childCards.toolId(child, request.toolCall.toolCallId) } }
    return this.requests.permission(turn, live.threadId, scoped, { withdrawn, childDirectory: v2.children.cwdOf(child), projectTool: () => events })
  }

  private onRootEnd(live: LiveSession, end: AcpForegroundEnd): void {
    const { turn, threadId } = live
    if (!turn || !threadId) return
    live.agentWork.lastUpdateAt = Date.now()
    if (end.usage) turn.prompt.addUsage(end.usage)
    if (end.error && !turn.prompt.isWaiting) this.host.record(turn, threadId, { type: 'error', message: end.error.message, isError: true })
  }

  private onStep(live: LiveSession, step: AcpChildStep): void {
    if (live.turn) return this.push(live, step)
    if (!live.isOpen || !live.v2?.foreground.isActive || live.heldSteps.length >= MAX_HELD_STEPS) return
    live.heldSteps.push(step)
    this.host.wake(live)
  }

  private push(live: LiveSession, step: AcpChildStep): void {
    const { turn, threadId } = live
    if (!turn?.childCards || !threadId) return
    live.agentWork.lastUpdateAt = Date.now()
    turn.prompt.progress()
    for (const event of turn.childCards.push(step)) this.host.record(turn, threadId, event)
  }
}
