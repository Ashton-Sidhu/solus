import type { AcpSessionUpdate } from './acp-protocol'

export const AGENT_WORK_QUIET_MS = 3_000
export const OPEN_REPLY_QUIET_MS = 2 * 60_000
const MAX_HELD_UPDATES = 2_000

const WORK_UPDATES = new Set<AcpSessionUpdate['sessionUpdate']>(['agent_message_chunk', 'agent_thought_chunk', 'tool_call', 'tool_call_update', 'plan'])
const REPLY_UPDATES = new Set<AcpSessionUpdate['sessionUpdate']>(['agent_message_chunk', 'agent_thought_chunk'])

export class AcpAgentWork {
  private held: AcpSessionUpdate[] = []
  private woken = false
  private endsReplies = false
  private replyOpen = false
  private starters: Array<() => void> = []
  lastUpdateAt = 0

  note(update: AcpSessionUpdate): void {
    if (update.sessionUpdate === 'usage_update') {
      this.endsReplies = true
      this.replyOpen = false
    } else if (REPLY_UPDATES.has(update.sessionUpdate)) {
      this.replyOpen = true
    }
  }

  hold(update: AcpSessionUpdate, now = Date.now()): boolean {
    if (!WORK_UPDATES.has(update.sessionUpdate)) return false
    if (this.held.length < MAX_HELD_UPDATES) this.held.push(update)
    return this.wake(now)
  }

  wake(now = Date.now()): boolean {
    this.lastUpdateAt = now
    if (this.woken) return false
    this.woken = true
    return true
  }

  take(): AcpSessionUpdate[] {
    const held = this.held
    this.held = []
    this.woken = false
    return held
  }

  turnStarted(): void {
    const starters = this.starters
    this.starters = []
    for (const start of starters) start()
  }

  whenTurnStarts(timeoutMs: number): Promise<boolean> {
    return new Promise((resolve) => {
      const start = () => {
        clearTimeout(timer)
        resolve(true)
      }
      const timer = setTimeout(() => {
        this.starters = this.starters.filter((entry) => entry !== start)
        resolve(false)
      }, timeoutMs)
      this.starters.push(start)
    })
  }

  get isWaiting(): boolean {
    return this.woken
  }

  isQuiet(now = Date.now()): boolean {
    const quietFor = now - this.lastUpdateAt
    if (quietFor < AGENT_WORK_QUIET_MS) return false
    return !(this.endsReplies && this.replyOpen) || quietFor >= OPEN_REPLY_QUIET_MS
  }
}
