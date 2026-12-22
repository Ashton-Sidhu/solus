import type { StreamEvent } from '@solus/contracts/claude-types'
import type { NormalizedEvent } from '@solus/contracts/types'
import { z } from 'zod'

export interface PendingToolInput {
  toolId: string
  input: string
}

export const PARTIAL_INPUT_INTERVAL_MS = 100
export const MAX_PARTIAL_INPUT_CHARS = 64 * 1024
// The display field leads the input; past this, wait for the complete input.
export const DISPLAY_FIELD_SCAN_CHARS = 2048

const DISPLAY_FIELD_BY_TOOL = new Map([
  ['Bash', 'command'],
  ['Read', 'file_path'],
  ['Edit', 'file_path'],
  ['Write', 'file_path'],
  ['NotebookEdit', 'notebook_path'],
  ['Grep', 'pattern'],
  ['Glob', 'pattern'],
  ['WebFetch', 'url'],
  ['WebSearch', 'query'],
])

type ToolInputUpdate = Extract<NormalizedEvent, { type: 'tool_call_update' }>

export class ClaudePartialToolInputs {
  private readonly calls = new Map<number, { toolId: string; sentAt: number }>()
  private readonly displayFields = new Map<number, { toolId: string; key: string }>()

  constructor(private readonly mcpAppTools: ReadonlySet<string> = new Set(), private readonly now: () => number = Date.now) {}

  follow(sub: NonNullable<StreamEvent['event']>, inputs: ReadonlyMap<number, PendingToolInput>): ToolInputUpdate | null {
    if (sub.type === 'message_start') {
      this.calls.clear()
      this.displayFields.clear()
    } else if (sub.type === 'content_block_stop') {
      this.calls.delete(sub.index)
      this.displayFields.delete(sub.index)
    } else if (sub.type === 'content_block_start' && sub.content_block.type === 'tool_use') {
      const { id, name } = sub.content_block
      if (!id || !name) return null
      const key = DISPLAY_FIELD_BY_TOOL.get(name)
      if (this.mcpAppTools.has(name)) this.calls.set(sub.index, { toolId: id, sentAt: Number.NEGATIVE_INFINITY })
      else if (key) this.displayFields.set(sub.index, { toolId: id, key })
    } else if (sub.type === 'content_block_delta' && sub.delta.type === 'input_json_delta') {
      const input = inputs.get(sub.index)?.input ?? ''
      if (!this.displayFields.has(sub.index)) return this.update(sub.index, input)
      // Only a chunk with a quote can close the value.
      return sub.delta.partial_json.includes('"') ? this.displayField(sub.index, input) : this.dropLongScan(sub.index, input)
    }
    return null
  }

  private update(index: number, input: string): ToolInputUpdate | null {
    const call = this.calls.get(index)
    if (!call || input.length > MAX_PARTIAL_INPUT_CHARS) return null
    const now = this.now()
    if (now - call.sentAt < PARTIAL_INPUT_INTERVAL_MS) return null
    call.sentAt = now
    return { type: 'tool_call_update', toolId: call.toolId, index, toolInput: input, inputPartial: true }
  }

  private displayField(index: number, input: string): ToolInputUpdate | null {
    const field = this.displayFields.get(index)!
    const value = topLevelString(input.slice(0, DISPLAY_FIELD_SCAN_CHARS), field.key)
    if (value === null) return this.dropLongScan(index, input)
    this.displayFields.delete(index)
    return { type: 'tool_call_update', toolId: field.toolId, index, toolInput: JSON.stringify({ [field.key]: value }), inputPartial: true }
  }

  private dropLongScan(index: number, input: string): null {
    if (input.length >= DISPLAY_FIELD_SCAN_CHARS) this.displayFields.delete(index)
    return null
  }
}

// The closed, non-blank string value of a top-level key in a JSON object still being written.
export function topLevelString(json: string, key: string): string | null {
  let depth = 0
  let expectsKey = false
  let pendingKey: string | null = null
  for (let i = 0; i < json.length; i++) {
    const char = json[i]
    if (char === '"') {
      const end = closingQuote(json, i)
      if (end < 0) return null
      if (depth === 1 && expectsKey) {
        pendingKey = json.slice(i + 1, end)
        expectsKey = false
      } else if (depth === 1 && pendingKey === key) {
        const value = decodeString(json.slice(i, end + 1))
        if (value?.trim()) return value
        pendingKey = null
      }
      i = end
    } else if (char === '{' || char === '[') {
      depth++
      if (depth === 1) expectsKey = true
    } else if (char === '}' || char === ']') {
      depth--
    } else if (char === ',' && depth === 1) {
      expectsKey = true
      pendingKey = null
    }
  }
  return null
}

function closingQuote(json: string, open: number): number {
  for (let i = open + 1; i < json.length; i++) {
    if (json[i] === '\\') i++
    else if (json[i] === '"') return i
  }
  return -1
}

function decodeString(literal: string): string | null {
  try {
    return z.string().safeParse(JSON.parse(literal)).data ?? null
  } catch {
    return null
  }
}
