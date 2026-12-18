import type { SessionLoadMessage } from '@solus/contracts/session-history'

export const OPENING_TURN_LIMIT = 5
const OPENING_ROWS = 48
const OPENING_BYTES = 256 * 1024

export class OpeningHistory {
  private hasReply = false
  private readonly pendingTools = new Set<string>()

  add(message: SessionLoadMessage): void {
    if (message.role === 'assistant' && !message.parentToolUseId && message.content.trim()) this.hasReply = true
    if (message.toolResultForId) this.pendingTools.add(message.toolResultForId)
    if (message.parentToolUseId) this.pendingTools.add(message.parentToolUseId)
    if (message.toolId && message.role === 'tool') this.pendingTools.delete(message.toolId)
  }

  full(rows: number, bytes: number, startsTurn: boolean): boolean {
    if (!this.hasReply || this.pendingTools.size) return false
    if (startsTurn && (rows >= 12 || bytes >= 64 * 1024)) return true
    return rows >= OPENING_ROWS || bytes >= OPENING_BYTES
  }
}
