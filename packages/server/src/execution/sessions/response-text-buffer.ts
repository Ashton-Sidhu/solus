import type { ResponseStreamingMode } from '@solus/contracts/settings'
import type { NormalizedEvent } from '@solus/contracts/types'


const DELIVERY_INTERVAL_MS = 100
const MAX_BUFFERED_CHARS = 24_000
const SECTION_TITLE = /^ {0,3}(?:#{1,6}(?:[ \t]|$)|\*\*(?:[^*]|\*(?!\*))+\*\*:?$)/

const TOP_LEVEL_HEADING = /^#{1,6}(?:[ \t]|$)/

interface SplitState {
  fence: { marker: string; indent: number } | undefined
  boundary: number
  start: number
  titleAwaitingContent: boolean
}

function advanceSplitState(text: string, state: SplitState): void {
  for (;;) {
    const end = text.indexOf('\n', state.start)
    if (end < 0) break
    const line = text.slice(state.start, end).replace(/[ \t\r]+$/, '')
    const match = /^( *)(`{3,}|~{3,})/.exec(line)
    if (match) {
      const indent = match[1].length
      const marker = match[2]
      if (!state.fence) {
        state.fence = { marker, indent }
        state.titleAwaitingContent = false
      } else if (marker[0] === state.fence.marker[0] && marker.length >= state.fence.marker.length &&
        indent <= state.fence.indent + 3 && line.length === indent + marker.length) {
        state.fence = undefined
        state.boundary = end + 1
      }
    } else if (!state.fence && /^[ \t]*$/.test(line) && state.start > 0) {
      if (!state.titleAwaitingContent) state.boundary = end + 1
    } else if (!state.fence) {
      if (state.start > 0 && !state.titleAwaitingContent && TOP_LEVEL_HEADING.test(line)) state.boundary = state.start
      state.titleAwaitingContent = SECTION_TITLE.test(line)
    }
    state.start = end + 1
  }
}

function createSplitState(): SplitState {
  return { fence: undefined, boundary: 0, start: 0, titleAwaitingContent: false }
}

export function splitResponseText(text: string) {
  const state = createSplitState()
  advanceSplitState(text, state)
  return { ready: text.slice(0, state.boundary), rest: text.slice(state.boundary) }
}

type TextChunk = Extract<NormalizedEvent, { type: 'text_chunk' }>
interface BufferedResponse {
  text: string
  messageId?: string
  mode: ResponseStreamingMode
  lastDeliveredAt?: number
  parentToolUseId?: string
  split: SplitState
}

export class ResponseTextBuffer {
  private sessions = new Map<string, Map<string, BufferedResponse>>()

  append(sessionId: string, event: TextChunk, mode: ResponseStreamingMode, now: number): NormalizedEvent[] {
    if (mode === 'buffered' && event.parentToolUseId && !this.sessions.get(sessionId)?.has(event.parentToolUseId)) return [event]
    let entries = this.sessions.get(sessionId)
    if (!entries) this.sessions.set(sessionId, entries = new Map())
    const key = event.parentToolUseId ?? ''
    let entry = entries.get(key)
    const output: NormalizedEvent[] = []
    if (!entry || entry.messageId !== event.messageId) {
      if (entry) output.push(this.chunk(entry, entry.text, false))
      entry = { text: '', messageId: event.messageId, mode, split: createSplitState() }
      if (event.parentToolUseId) entry.parentToolUseId = event.parentToolUseId
      entries.set(key, entry)
      if (!event.parentToolUseId) output.push({ type: 'text_pending' })
    }
    entry.text += event.text
    if (entry.mode === 'buffered') return output
    advanceSplitState(entry.text, entry.split)
    const boundary = entry.split.boundary
    const ready = boundary > 0 ? entry.text.slice(0, boundary) : ''
    const restLength = entry.text.length - boundary
    if (ready.trim() && (entry.lastDeliveredAt === undefined || now - entry.lastDeliveredAt >= DELIVERY_INTERVAL_MS) && restLength <= MAX_BUFFERED_CHARS) {
      entry.text = entry.text.slice(boundary)
      entry.split = createSplitState()
      advanceSplitState(entry.text, entry.split)
      entry.lastDeliveredAt = now
      output.push(this.chunk(entry, ready, true))
    } else if (entry.text.length > MAX_BUFFERED_CHARS) {
      output.push(this.chunk(entry, entry.text, true))
      entry.text = ''
      entry.split = createSplitState()
    }
    return output
  }

  beforeEvent(sessionId: string, event: NormalizedEvent): NormalizedEvent[] {
    if (event.type === 'text_chunk' || event.type === 'text_pending') return []
    const entries = this.sessions.get(sessionId)
    if (!entries) return []
    const terminal = (event.type === 'status_change' && event.status !== 'running' && event.status !== 'connecting') || ['task_complete', 'turn_started', 'turn_settled', 'error', 'session_dead', 'permission_request', 'question_request', 'plan'].includes(event.type)
    const boundary = terminal || ['assistant_message', 'tool_call', 'tool_result', 'user_message', 'context_compaction'].includes(event.type)
    const parent = 'parentToolUseId' in event ? event.parentToolUseId : undefined
    const output: NormalizedEvent[] = []
    for (const [key, entry] of entries) {
      if (terminal || entry.mode === 'buffered' || (boundary && key === (parent ?? ''))) {
        output.push(this.chunk(entry, entry.text, false))
        entries.delete(key)
      }
    }
    if (!entries.size) this.sessions.delete(sessionId)
    return output
  }

  flush(sessionId: string, bufferedOnly = false): NormalizedEvent[] {
    const entries = this.sessions.get(sessionId)
    if (!entries) return []
    const output: NormalizedEvent[] = []
    for (const [key, entry] of entries) {
      if (bufferedOnly && entry.mode !== 'buffered') continue
      output.push(this.chunk(entry, entry.text, false))
      entries.delete(key)
    }
    if (!entries.size) this.sessions.delete(sessionId)
    return output
  }

  private chunk(entry: BufferedResponse, text: string, streaming: boolean): TextChunk {
    const event: TextChunk = { type: 'text_chunk', text }
    if (entry.messageId) event.messageId = entry.messageId
    if (entry.mode === 'paragraph') event.streaming = streaming
    if (entry.parentToolUseId) event.parentToolUseId = entry.parentToolUseId
    return event
  }
}
