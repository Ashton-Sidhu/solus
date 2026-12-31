import type { SessionLoadMessage } from '@solus/contracts/session-history'
import type { NormalizedEvent } from '@solus/contracts/types'
import type { TurnHistory } from '../kept-history'
import type { AcpAgent } from './acp-agent'
import { AcpConnectionClosedError, type AcpConnection } from './acp-connection'
import type { AcpStopReason, AcpToolCall } from './acp-protocol'
import type { ActiveTurn } from './acp-session-state'
import type { AcpTurnNormalizer } from './acp-turn-normalizer'

const COMMAND_WAIT_MS = 30 * 60_000

type CommandTurn = Pick<ActiveTurn, 'normalizer' | 'releasedCommands' | 'rewaitedCommands'>

interface DetachedCommand {
  normalizer: AcpTurnNormalizer
  row: SessionLoadMessage
}

export interface DetachedCommandUpdate {
  events: NormalizedEvent[]
  finished?: SessionLoadMessage
}

export class AcpBackgroundCommands {
  private readonly detached = new Map<string, DetachedCommand>()
  private checkWait: (() => void) | undefined

  constructor(
    private readonly isCommand: AcpAgent['isBackgroundCommand'],
    private readonly outlivesPrompt?: (toolCall: AcpToolCall) => boolean,
  ) {}

  get hasDetached(): boolean {
    return this.detached.size > 0
  }

  private running(normalizer: AcpTurnNormalizer) {
    return this.isCommand ? Array.from(normalizer.runningCommands(this.isCommand)) : []
  }

  waitable(turn: CommandTurn) {
    return [...this.running(turn.normalizer), ...this.detached.values().flatMap(({ normalizer }) => this.running(normalizer))]
  }

  setWaiting(turn: CommandTurn, id: string, waiting: boolean): void {
    if (this.detached.has(id)) {
      if (waiting) turn.rewaitedCommands.add(id)
      else turn.rewaitedCommands.delete(id)
    } else if (waiting) turn.releasedCommands.delete(id)
    else turn.releasedCommands.add(id)
    this.changed()
  }

  private outliving(normalizer: AcpTurnNormalizer) {
    const { isCommand, outlivesPrompt } = this
    if (!outlivesPrompt) return this.running(normalizer)
    return Array.from(normalizer.runningCommands((toolCall) => outlivesPrompt(toolCall) || !!isCommand?.(toolCall)))
  }

  holdsDetached({ rewaitedCommands }: CommandTurn): boolean {
    return rewaitedCommands.values().some((id) => this.detached.has(id))
  }

  holds(turn: CommandTurn): boolean {
    return this.holdsDetached(turn) || this.outliving(turn.normalizer).some(({ id }) => !turn.releasedCommands.has(id))
  }

  changed(): void {
    this.checkWait?.()
  }

  async waitAfterPrompt(
    turn: CommandTurn,
    signal: AbortSignal,
    connection: AcpConnection,
    agentSessionId: string,
  ): Promise<AcpStopReason> {
    const onAbort = () => this.changed()
    let timedOut = false
    const timeout = setTimeout(() => {
      timedOut = true
      this.changed()
    }, COMMAND_WAIT_MS)
    timeout.unref()
    signal.addEventListener('abort', onAbort, { once: true })
    try {
      while (!signal.aborted && !connection.isClosed && !timedOut && this.holds(turn)) {
        await new Promise<void>((resolve) => { this.checkWait = resolve })
      }
    } finally {
      clearTimeout(timeout)
      this.checkWait = undefined
      signal.removeEventListener('abort', onAbort)
    }
    if (signal.aborted) {
      connection.notify('session/cancel', { sessionId: agentSessionId })
      return 'cancelled'
    }
    if (connection.isClosed) throw new AcpConnectionClosedError('ACP connection closed while a command was running.')
    if (timedOut) {
      for (const { id } of this.outliving(turn.normalizer)) turn.releasedCommands.add(id)
      turn.rewaitedCommands.clear()
    }
    return 'end_turn'
  }

  detach(normalizer: AcpTurnNormalizer, history: TurnHistory, released: ReadonlySet<string>): SessionLoadMessage[] {
    if (!released.size) return history.rows()
    const running = new Set(this.outliving(normalizer).filter(({ id }) => released.has(id)).map(({ id }) => id))
    const rows = history.rows(running)
    for (const row of rows) {
      if (!row.toolId || !running.has(row.toolId)) continue
      this.detached.set(row.toolId, { normalizer: normalizer.detachCommand(row.toolId), row })
    }
    return rows
  }

  update(call: AcpToolCall): DetachedCommandUpdate | undefined {
    const command = this.detached.get(call.toolCallId)
    if (!command) return undefined
    const events = command.normalizer.projectToolCall(call, 'acp')
    const result = events.find((event) => event.type === 'tool_result')
    if (!result) return { events }
    this.detached.delete(call.toolCallId)
    this.changed()
    return {
      events,
      finished: { ...command.row, content: result.content, toolStatus: result.isError ? 'error' : 'completed' },
    }
  }

  *failDetached() {
    for (const toolCallId of this.detached.keys()) {
      yield this.update({
        toolCallId,
        status: 'failed',
        content: [{ type: 'content', content: { type: 'text', text: 'The agent connection closed while the command was running.' } }],
      })!
    }
  }
}
