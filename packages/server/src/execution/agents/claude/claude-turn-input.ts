import type { SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'

export class TurnInputChannel {
  private buffered: SDKUserMessage[] = []
  private waiting: ((message: SDKUserMessage | undefined) => void) | null = null
  private readonly foregroundAgents = new Map<string, string>()
  private pendingSteer?: (toolUseId: string) => void
  private isClosed = false
  private isSealed = false
  private readyGate: Promise<void> | null = null

  /** @param previewText the opening message's text, for the git turn snapshot. */
  constructor(opening: SDKUserMessage, readonly previewText: string) {
    this.buffered.push(opening)
  }

  waitBeforeFirst(gate: Promise<void>): void {
    this.readyGate = gate.catch(() => {})
  }

  get waitingForInput(): boolean {
    return !this.isClosed && !this.isSealed && this.waiting !== null
  }

  get closed(): boolean {
    return this.isClosed
  }

  seal(): void {
    this.isSealed = true
  }

  /** @returns false when the message was refused because the turn is already
   *  settling or over, so the caller can queue it for the next run instead. */
  push(message: SDKUserMessage): boolean {
    if (this.isSealed || this.isClosed) return false
    const waiting = this.waiting
    if (waiting) {
      this.waiting = null
      waiting(message)
    } else {
      this.buffered.push(message)
    }
    return true
  }

  close(): void {
    if (this.isClosed) return
    this.isClosed = true
    const waiting = this.waiting
    if (waiting) {
      this.waiting = null
      waiting(undefined)
    }
  }

  observe(msg: SDKMessage): void {
    // More agents can start in the same response after the user steers.
    if (msg.type === 'result' || (msg.type === 'stream_event' && !msg.parent_tool_use_id && msg.event.type === 'message_start')) {
      this.pendingSteer = undefined
      this.foregroundAgents.clear()
    }
    if (msg.type !== 'system') return
    if (msg.subtype === 'task_started' && msg.task_type === 'local_agent' && msg.tool_use_id
      && !msg.is_backgrounded && !msg.parent_task_id && (msg.spawn_depth ?? 1) === 1) {
      this.foregroundAgents.set(msg.task_id, msg.tool_use_id)
      this.pendingSteer?.(msg.tool_use_id)
    } else if (msg.subtype === 'task_notification' || (msg.subtype === 'task_updated' && msg.patch.is_backgrounded)) {
      this.foregroundAgents.delete(msg.task_id)
    }
  }

  async *stream(backgroundAgent: (toolUseId: string) => void): AsyncIterable<SDKUserMessage> {
    if (this.readyGate) await this.readyGate
    while (true) {
      let message = this.buffered.shift()
      if (!message) {
        if (this.isClosed) return
        message = await new Promise<SDKUserMessage | undefined>((resolve) => { this.waiting = resolve })
        if (!message) return
      }
      yield message
      // Write the steer first. Priority 'now' would cancel the agents instead.
      if (message.priority === 'next') {
        this.pendingSteer = backgroundAgent
        for (const toolUseId of this.foregroundAgents.values()) backgroundAgent(toolUseId)
      }
    }
  }
}
