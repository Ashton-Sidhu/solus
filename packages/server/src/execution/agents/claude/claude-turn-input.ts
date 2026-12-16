import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'

export class TurnInputChannel {
  private buffered: SDKUserMessage[] = []
  private waiting: ((result: IteratorResult<SDKUserMessage>) => void) | null = null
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
      waiting({ value: message, done: false })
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
      waiting({ value: undefined, done: true })
    }
  }

  get stream(): AsyncIterable<SDKUserMessage> {
    return {
      [Symbol.asyncIterator]: () => ({
        next: async (): Promise<IteratorResult<SDKUserMessage>> => {
          if (this.readyGate) {
            const gate = this.readyGate
            this.readyGate = null
            await gate
          }
          const buffered = this.buffered.shift()
          if (buffered) return { value: buffered, done: false }
          if (this.isClosed) return { value: undefined, done: true }
          return new Promise((resolve) => { this.waiting = resolve })
        },
      }),
    }
  }
}
