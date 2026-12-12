export const LIVE_ACTIVITY_ROW_KEY = 'live-activity-row'

export type ToolCallVisibility = 'showAll' | 'hideSuccessful' | 'hideAll'

export interface UserRow {
  readonly kind: 'user'
  readonly key: string
  readonly itemId: string
  readonly isCompactCommand: boolean
  readonly isGroupedWithPrevious: boolean
  readonly isGroupedWithNext: boolean
}

export interface AssistantRow {
  readonly kind: 'assistant'
  readonly key: string
  readonly itemId: string
  readonly turnKey: string | null
  readonly isTerminal: boolean
}

export interface ItemRow {
  readonly kind: 'notice' | 'compaction' | 'artifact' | 'card' | 'live-app' | 'failed-send'
  readonly key: string
  readonly itemId: string
}

export interface NotificationRow {
  readonly kind: 'notification'
  readonly key: string
  readonly itemId: string
  readonly source: 'browser' | 'monitor'
}

export interface ToolRow {
  readonly kind: 'tool'
  readonly key: string
  readonly groupId: string
  readonly itemId: string
  readonly isLive: boolean
  readonly continuesWorkLog: boolean
}

export interface ToolGroupRow {
  readonly kind: 'tool-group'
  readonly key: string
  readonly groupId: string
  readonly itemIds: readonly string[]
  readonly isExpanded: boolean
  readonly liveItemId: string | null
  readonly hasFailure: boolean
  readonly isShimmering: boolean
  readonly continuesWorkLog: boolean
}

export interface ToolGroupDetailsRow {
  readonly kind: 'tool-group-details'
  readonly key: string
  readonly groupId: string
  readonly itemIds: readonly string[]
  readonly liveItemId: string | null
  readonly continuesWorkLog: boolean
}

export interface ViewedImagesRow {
  readonly kind: 'viewed-images'
  readonly key: string
  readonly itemIds: readonly string[]
}

export interface AgentGroupRow {
  readonly kind: 'agent-group'
  readonly key: string
  readonly itemIds: readonly string[]
}

export interface TurnFoldRow {
  readonly kind: 'turn-fold'
  readonly key: string
  readonly turnKey: string
  readonly isLive: boolean
  readonly isExpanded: boolean
  readonly hasRunningWork: boolean
  readonly startItemId: string
  readonly terminalItemId: string | null
  readonly lastItemId: string
}

export interface ThinkingRow {
  readonly kind: 'thinking'
  readonly key: string
  readonly promptId: string | null
  readonly isSending: boolean
  readonly continuesWorkLog: boolean
}

export interface QueuedPromptRow {
  readonly kind: 'queued-prompt'
  readonly key: string
  readonly source: 'queue' | 'optimistic' | 'sending'
  readonly isGroupedWithPrevious: boolean
  readonly isGroupedWithNext: boolean
}

export interface SendingFoldRow {
  readonly kind: 'sending-fold'
  readonly key: string
  readonly promptId: string
}

export type FeedRow =
  | UserRow
  | AssistantRow
  | ItemRow
  | NotificationRow
  | ToolRow
  | ToolGroupRow
  | ToolGroupDetailsRow
  | ViewedImagesRow
  | AgentGroupRow
  | TurnFoldRow
  | ThinkingRow
  | QueuedPromptRow
  | SendingFoldRow

export function isWorkLogRow(row: FeedRow | undefined): row is ToolRow | ToolGroupRow | ToolGroupDetailsRow | ThinkingRow {
  return row?.kind === 'tool' || row?.kind === 'tool-group' || row?.kind === 'tool-group-details' || row?.kind === 'thinking'
}

export function rowItemIds(row: FeedRow): readonly string[] {
  switch (row.kind) {
    case 'tool-group':
    case 'tool-group-details':
    case 'viewed-images':
    case 'agent-group':
      return row.itemIds
    case 'turn-fold':
    case 'thinking':
    case 'queued-prompt':
    case 'sending-fold':
      return NO_IDS
    default:
      return [row.itemId]
  }
}

const NO_IDS: readonly string[] = []

type RowField = string | boolean | null | readonly string[]

function fieldsOf(row: FeedRow): readonly RowField[] {
  switch (row.kind) {
    case 'user': return [row.itemId, row.isCompactCommand, row.isGroupedWithPrevious, row.isGroupedWithNext]
    case 'assistant': return [row.itemId, row.turnKey, row.isTerminal]
    case 'notification': return [row.itemId, row.source]
    case 'tool': return [row.groupId, row.itemId, row.isLive, row.continuesWorkLog]
    case 'tool-group': return [row.groupId, row.itemIds, row.isExpanded, row.liveItemId, row.hasFailure, row.isShimmering, row.continuesWorkLog]
    case 'tool-group-details': return [row.groupId, row.itemIds, row.liveItemId, row.continuesWorkLog]
    case 'viewed-images':
    case 'agent-group': return [row.itemIds]
    case 'turn-fold': return [row.turnKey, row.isLive, row.isExpanded, row.hasRunningWork, row.startItemId, row.terminalItemId, row.lastItemId]
    case 'thinking': return [row.promptId, row.isSending, row.continuesWorkLog]
    case 'queued-prompt': return [row.source, row.isGroupedWithPrevious, row.isGroupedWithNext]
    case 'sending-fold': return [row.promptId]
    default: return [row.itemId]
  }
}

export function sameRow(a: FeedRow, b: FeedRow): boolean {
  if (a === b) return true
  if (a.kind !== b.kind || a.key !== b.key) return false
  const left = fieldsOf(a)
  const right = fieldsOf(b)
  for (let index = 0; index < left.length; index += 1) {
    const x = left[index]
    const y = right[index]
    if (x === y) continue
    if (typeof x !== 'object' || typeof y !== 'object' || x === null || y === null || x.length !== y.length) return false
    for (let at = 0; at < x.length; at += 1) if (x[at] !== y[at]) return false
  }
  return true
}
