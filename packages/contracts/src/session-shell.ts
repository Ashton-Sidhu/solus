import type { AgentActivity } from './agent-activity'
import type { AttentionEntry } from './attention-types'
import type { Project } from './projects'
import type { FolderEntry, SessionRecord } from './types'


export interface SessionShellRow {
  record: SessionRecord
  pinnedAt: number | null
  attention: AttentionEntry | null
  automationName: string | null
  agentActivity: AgentActivity | null
}

export interface SessionShellCursor {
  epoch: string
  scopeKey: string
  sequence: number
}

export interface SessionShellSnapshot {
  cursor: SessionShellCursor
  rows: SessionShellRow[]
  folders: FolderEntry[]
  projects: Project[] | null
  indexing: boolean
}

export type SessionShellChange =
  | { kind: 'row.updated'; row: SessionShellRow }
  | { kind: 'row.removed'; sessionId: string }
  | { kind: 'row.activity'; sessionId: string; agentActivity: AgentActivity | null }
  | { kind: 'folder.updated'; folder: FolderEntry }
  | { kind: 'folder.removed'; path: string }
  | { kind: 'projects.updated'; projects: Project[] }
  | { kind: 'indexing.changed'; indexing: boolean }

export interface SessionShellChanges {
  fromSequence: number
  cursor: SessionShellCursor
  changes: SessionShellChange[]
}

export interface SessionShellOpenRequest {
  after?: SessionShellCursor
  settledAfter?: number
}

export type SessionShellOpenResult =
  | { kind: 'snapshot'; snapshot: SessionShellSnapshot }
  | ({ kind: 'changes' } & SessionShellChanges)
