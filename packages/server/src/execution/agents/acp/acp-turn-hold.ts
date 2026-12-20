import { setTimeout as delay } from 'node:timers/promises'
import type { AgentRunRequest } from '../agent-runner'
import type { AcpAgent } from './acp-agent'
import type { AcpAgentRequests } from './acp-agent-requests'
import { OPEN_REPLY_QUIET_MS } from './acp-agent-work'
import type { AcpChildWork } from './acp-child-work'
import { AcpConnectionClosedError } from './acp-connection'
import type { AcpStopReason } from './acp-protocol'
import type { ActiveTurn, LiveSession, PromptRun } from './acp-session-state'

export class AcpTurnHold {
  constructor(private readonly agent: AcpAgent, private readonly requests: AcpAgentRequests, private readonly childWork: AcpChildWork) {}

  async afterPrompt(live: LiveSession, turn: ActiveTurn, request: AgentRunRequest, run: PromptRun): Promise<AcpStopReason> {
    const signal = turn.handle.abortController.signal
    const holdsCommands = live.commands.holds(turn.normalizer, turn.releasedCommands)
    const pendingReply = this.agent.hasPendingReply?.(request, live.agentSessionId!) === true
    if ((!holdsCommands && !pendingReply) || run.outcome?.('end_turn')) return 'end_turn'
    if (holdsCommands) {
      const afterCommands = await live.commands.waitAfterPrompt(turn.normalizer, turn.releasedCommands, signal, live.connection, live.agentSessionId!)
        .finally(() => this.requests.responder.clearPendingForSession(live.threadId!))
      run.capture = afterCommands !== 'cancelled'
      if (afterCommands !== 'end_turn' || this.agent.hasPendingReply?.(request, live.agentSessionId!) !== true) return afterCommands
    }
    turn.activityAt = Date.now()
    while (!signal.aborted && !live.connection.isClosed && this.holdsForReply(live, turn, request)) await delay(250, undefined, { signal }).catch(() => {})
    return signal.aborted ? 'cancelled' : 'end_turn'
  }

  async follow(live: LiveSession, turn: ActiveTurn, request: AgentRunRequest, isSteered = () => false): Promise<AcpStopReason> {
    const signal = turn.handle.abortController.signal
    while (!signal.aborted) {
      if (isSteered()) return 'end_turn'
      if (!this.holdsForReply(live, turn, request)) return 'end_turn'
      if (live.connection.isClosed) throw new AcpConnectionClosedError(`The ${this.agent.label} agent closed while it was working.`)
      await delay(250, undefined, { signal }).catch(() => {})
    }
    live.connection.notify('session/cancel', { sessionId: live.agentSessionId })
    return 'cancelled'
  }

  private holdsForReply(live: LiveSession, turn: ActiveTurn, request: AgentRunRequest): boolean {
    if (live.v2) return this.childWork.isBusy(live, live.v2, turn)
    const background = new Set([...turn.releasedCommands, ...live.daemons])
    if (!live.agentWork.isQuiet() || turn.normalizer.hasOpenTools(background) || this.requests.hasPending(live.threadId)) return true
    if (!this.agent.hasPendingReply || live.connection.isClosed) return false
    const quietFor = Date.now() - Math.max(live.agentWork.lastUpdateAt, turn.activityAt)
    return quietFor < (this.agent.promptInactivityMs ?? OPEN_REPLY_QUIET_MS) && this.agent.hasPendingReply(request, live.agentSessionId!)
  }
}
