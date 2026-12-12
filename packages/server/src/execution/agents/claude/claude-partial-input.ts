import type { StreamEvent } from '@solus/contracts/claude-types'
import type { NormalizedEvent } from '@solus/contracts/types'

export interface PendingToolInput {
  toolId: string
  input: string
}

export const PARTIAL_INPUT_INTERVAL_MS = 100
export const MAX_PARTIAL_INPUT_CHARS = 64 * 1024

export class ClaudePartialToolInputs {
  private readonly calls = new Map<number, { toolId: string; sentAt: number }>()

  constructor(private readonly mcpAppTools: ReadonlySet<string> = new Set(), private readonly now: () => number = Date.now) {}

  follow(sub: NonNullable<StreamEvent['event']>, inputs: ReadonlyMap<number, PendingToolInput>): Extract<NormalizedEvent, { type: 'tool_call_update' }> | null {
    if (sub.type === 'message_start') this.calls.clear()
    else if (sub.type === 'content_block_stop') this.calls.delete(sub.index)
    else if (sub.type === 'content_block_start' && sub.content_block.type === 'tool_use') {
      const { id, name } = sub.content_block
      if (id && name && this.mcpAppTools.has(name)) this.calls.set(sub.index, { toolId: id, sentAt: Number.NEGATIVE_INFINITY })
    } else if (sub.type === 'content_block_delta' && sub.delta.type === 'input_json_delta') {
      return this.update(sub.index, inputs.get(sub.index)?.input ?? '')
    }
    return null
  }

  private update(index: number, input: string): Extract<NormalizedEvent, { type: 'tool_call_update' }> | null {
    const call = this.calls.get(index)
    if (!call || input.length > MAX_PARTIAL_INPUT_CHARS) return null
    const now = this.now()
    if (now - call.sentAt < PARTIAL_INPUT_INTERVAL_MS) return null
    call.sentAt = now
    return { type: 'tool_call_update', toolId: call.toolId, index, toolInput: input, inputPartial: true }
  }
}
