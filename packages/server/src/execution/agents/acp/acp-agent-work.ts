import type { AcpSessionUpdate } from './acp-protocol'

export const AGENT_WORK_QUIET_MS = 3_000
const MAX_HELD_UPDATES = 2_000

const WORK_UPDATES = new Set<AcpSessionUpdate['sessionUpdate']>(['agent_message_chunk', 'agent_thought_chunk', 'tool_call', 'tool_call_update', 'plan'])

export class AcpAgentWork {
  private held: AcpSessionUpdate[] = []
  private woken = false
  lastUpdateAt = 0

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

  get isWaiting(): boolean {
    return this.woken
  }

  isQuiet(now = Date.now()): boolean {
    return now - this.lastUpdateAt >= AGENT_WORK_QUIET_MS
  }
}
