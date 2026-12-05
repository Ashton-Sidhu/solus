import type { SessionLoadMessage } from '@solus/contracts/session-history'


export type TimelineView = 'messages' | 'activity'

export type TimelineItemType =
  | 'user_message'
  | 'assistant_message'
  | 'proposed_plan'
  | 'reasoning'
  | 'tool'
  | 'subagent'
  | 'notification'

interface TimelineEntry {
  position: number
  itemId: string
  type: TimelineItemType
  status: 'running' | 'completed' | 'error' | null
  title: string | null
  text: string | null
  timestamp: number
}

export interface TimelineItem {
  position: number
  itemId: string
  type: TimelineItemType
  status: 'running' | 'completed' | 'error' | null
  title: string | null
  text: string | null
  textTruncated: boolean
  nextTextOffset: number | null
  at: string | null
}

export interface TimelinePage {
  items: TimelineItem[]
  itemCount: number
  nextPosition: number | null
  hasMore: boolean
}

export interface TimelineRequest {
  view: TimelineView
  afterPosition: number
  limit: number
  maxCharsPerItem: number
  itemId?: string
  textOffset?: number
}

const MESSAGE_TYPES: ReadonlySet<TimelineItemType> = new Set(['user_message', 'assistant_message', 'proposed_plan'])

export function messageItemId(role: string, messageId: string | null | undefined, timestamp: number): string {
  return messageId || `${role}@${timestamp}`
}

function buildTimeline(messages: readonly SessionLoadMessage[]): TimelineEntry[] {
  const entries: TimelineEntry[] = []
  const toolsById = new Map<string, TimelineEntry>()
  for (const message of messages) {
    if (message.parentToolUseId) continue
    const tool = message.toolResultForId ? toolsById.get(message.toolResultForId) : undefined
    if (message.role === 'tool_result' && tool) {
      attachResult(tool, message)
      continue
    }
    const entry = entryOf(message)
    if (!entry) continue
    const placed = { ...entry, position: entries.length }
    entries.push(placed)
    if (message.role === 'tool' && message.toolId) toolsById.set(message.toolId, placed)
  }
  return entries
}

function textType(role: string): TimelineItemType | null {
  if (role === 'user') return 'user_message'
  if (role === 'assistant') return 'assistant_message'
  return role === 'reasoning' ? 'reasoning' : null
}

function entryOf(message: SessionLoadMessage): Omit<TimelineEntry, 'position'> | null {
  const base = { itemId: messageItemId(message.role, message.messageId, message.timestamp), status: null, title: null, timestamp: message.timestamp }
  const type = textType(message.role)
  if (type) return message.content.trim() ? { ...base, type, text: message.content } : null
  switch (message.role) {
    case 'plan':
      return { ...base, type: 'proposed_plan', title: message.planFilePath || null, text: message.planContent ?? message.content }
    case 'tool':
      return {
        ...base,
        itemId: message.toolId || base.itemId,
        type: message.isSubagent ? 'subagent' : 'tool',
        status: message.toolStatus ?? null,
        title: message.toolName ?? null,
        text: [message.toolInput, message.content].filter(Boolean).join('\n') || null,
      }
    case 'tool_result':
      return { ...base, type: 'tool', status: resultStatus(message), text: message.content || null }
    default:
      return {
        ...base,
        type: 'notification',
        title: message.compaction ? 'context_compaction' : message.activity?.kind ?? null,
        text: message.content || null,
      }
  }
}

function attachResult(tool: TimelineEntry, result: SessionLoadMessage): void {
  if (result.content) tool.text = tool.text ? `${tool.text}\n${result.content}` : result.content
  tool.status = resultStatus(result)
}

function resultStatus(result: SessionLoadMessage): 'completed' | 'error' {
  return result.toolResultIsError ? 'error' : 'completed'
}

export function readTimeline(messages: readonly SessionLoadMessage[], request: TimelineRequest): TimelinePage {
  const timeline = buildTimeline(messages)
  const matching = request.itemId !== undefined
    ? timeline.filter((entry) => entry.itemId === request.itemId)
    : timeline.filter((entry) => entry.position > request.afterPosition && (request.view === 'activity' || MESSAGE_TYPES.has(entry.type)))
  const page = matching.slice(0, request.limit)
  const offset = request.itemId !== undefined ? request.textOffset ?? 0 : 0
  return {
    items: page.map((entry) => clip(entry, offset, request.maxCharsPerItem)),
    itemCount: timeline.length,
    nextPosition: page.at(-1)?.position ?? null,
    hasMore: matching.length > page.length,
  }
}

function clip(entry: TimelineEntry, offset: number, maxChars: number): TimelineItem {
  const end = offset + maxChars
  const textTruncated = entry.text !== null && entry.text.length > end
  return {
    position: entry.position,
    itemId: entry.itemId,
    type: entry.type,
    status: entry.status,
    title: entry.title,
    text: entry.text === null ? null : entry.text.slice(offset, end),
    textTruncated,
    nextTextOffset: textTruncated ? end : null,
    at: Number.isFinite(entry.timestamp) ? new Date(entry.timestamp).toISOString() : null,
  }
}
