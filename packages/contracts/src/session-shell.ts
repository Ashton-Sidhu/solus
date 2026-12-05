import type { AgentActivity } from './agent-activity'
import type { AttentionEntry } from './attention-types'
import type { Codebase } from './codebases'
import type { ProjectEntry, SessionRecord } from './types'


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
  projects: ProjectEntry[]
  codebases: Codebase[] | null
  indexing: boolean
}

export type SessionShellChange =
  | { kind: 'row.updated'; row: SessionShellRow }
  | { kind: 'row.removed'; sessionId: string }
  | { kind: 'row.activity'; sessionId: string; agentActivity: AgentActivity | null }
  | { kind: 'project.updated'; project: ProjectEntry }
  | { kind: 'project.removed'; path: string }
  | { kind: 'codebases.updated'; codebases: Codebase[] }
  | { kind: 'indexing.changed'; indexing: boolean }

export interface SessionShellChanges {
  fromSequence: number
  cursor: SessionShellCursor
  changes: SessionShellChange[]
}

export interface SessionShellOpenRequest {
  after?: SessionShellCursor
}

export type SessionShellOpenResult =
  | { kind: 'snapshot'; snapshot: SessionShellSnapshot }
  | ({ kind: 'changes' } & SessionShellChanges)
