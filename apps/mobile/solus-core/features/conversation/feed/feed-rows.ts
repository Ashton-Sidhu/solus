import type { SessionArtifact, WorkArtifact } from '@solus/contracts/session-artifacts'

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
  readonly start?: number
  readonly end?: number
  readonly key: string
  readonly itemId: string
  readonly turnKey: string | null
  readonly isTerminal: boolean
}

export interface ItemRow {
  readonly kind: 'notice' | 'compaction' | 'artifact' | 'card' | 'live-app' | 'failed-send' | 'thought'
  readonly key: string
  readonly itemId: string
}

export type NotificationRow = {
  readonly kind: 'notification'
  readonly key: string
  readonly itemId: string
} & ({ readonly source: 'browser'; readonly title: string; readonly timestamp: number } | { readonly source: 'monitor' })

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
  readonly deferredIds: readonly string[]
  readonly isLive: boolean
  readonly isExpanded: boolean
  readonly hasRunningWork: boolean
  readonly startedAt: number
  readonly durationMs: number | null
  readonly isStopped: boolean
  readonly isStoppedByYou: boolean
  readonly stopperName: string | null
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

export interface TurnEndRow {
  readonly kind: 'end'
  readonly key: string
  readonly label: string
  readonly detail: string
  readonly failed: boolean
  readonly retryPromptId: string | null
}

export interface ChangesRow {
  readonly kind: 'changes'
  readonly key: string
  readonly index: number
  readonly cloud: boolean
  readonly files: number
  readonly additions: number
  readonly deletions: number
}

export type TurnLink = Exclude<SessionArtifact, { kind: 'pull-request' }>

export type FeedRow =
  | ChangesRow
  | { readonly kind: 'links'; readonly key: string; readonly artifacts: readonly TurnLink[] }
  | TurnEndRow
  | { readonly kind: 'works'; readonly key: string; readonly itemIds: readonly string[]; readonly linkedWorks: readonly (WorkArtifact | undefined)[] }
  | { readonly kind: 'gallery' | 'outputs'; readonly key: string; readonly itemIds: readonly string[] }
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
    case 'works':
    case 'outputs':
    case 'gallery':
    case 'agent-group':
      return row.itemIds
    case 'links':
    case 'changes':
    case 'end':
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

type RowField = string | number | boolean | null | undefined | readonly string[] | readonly (TurnLink | undefined)[]

function fieldsOf(row: FeedRow): readonly RowField[] {
  switch (row.kind) {
    case 'user': return [row.itemId, row.isCompactCommand, row.isGroupedWithPrevious, row.isGroupedWithNext]
    case 'assistant': return [row.itemId, row.turnKey, row.isTerminal, row.start, row.end]
    case 'links': return [row.artifacts]
    case 'changes': return [row.index, row.cloud, row.files, row.additions, row.deletions]
    case 'notification': return row.source === 'browser' ? [row.itemId, row.source, row.title, row.timestamp] : [row.itemId, row.source]
    case 'tool': return [row.groupId, row.itemId, row.isLive, row.continuesWorkLog]
    case 'tool-group': return [row.groupId, row.itemIds, row.isExpanded, row.liveItemId, row.hasFailure, row.isShimmering, row.continuesWorkLog]
    case 'tool-group-details': return [row.groupId, row.itemIds, row.liveItemId, row.continuesWorkLog]
    case 'works': return [row.itemIds, row.linkedWorks]
    case 'viewed-images':
    case 'outputs':
    case 'gallery':
    case 'agent-group': return [row.itemIds]
    case 'end': return [row.label, row.detail, row.failed, row.retryPromptId]
    case 'turn-fold': return [row.turnKey, row.deferredIds, row.isLive, row.isExpanded, row.hasRunningWork, row.startedAt, row.durationMs, row.isStopped, row.isStoppedByYou, row.stopperName]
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
    if (!Array.isArray(x) || !Array.isArray(y) || x.length !== y.length) return false
    for (let at = 0; at < x.length; at += 1) if (x[at] !== y[at]) return false
  }
  return true
}
