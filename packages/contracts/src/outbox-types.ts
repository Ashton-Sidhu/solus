
import type { IssueCommentAudience } from './task-types'
import type { WorkType } from './types'
import type { Attribution } from './user'

export type OutboxDomain = 'tasks' | 'works' | 'sessions'

export interface OutboxOp {
  id: string
  domain: OutboxDomain
  resourceId: string
  name: string
  payload: unknown
  sessionId?: string
  recordedAt: number
  state: 'pending' | 'failed'
  error?: string
}

export interface OutboxApplyResult {
  applied: string[]
  failed: Array<{
    id: string
    error: string
    permanent: boolean
  }>
}


export interface TaskCommentOpPayload {
  body: string
  audience?: IssueCommentAudience
  author: Attribution
  originSessionId?: string
}

export interface TaskSetStatusOpPayload {
  status: string
  actor?: Attribution
}

export interface TaskLinkOpPayload {
  kind: 'work' | 'plan' | 'pr' | 'automation'
  targetScope: string
  targetKey: string
  title?: string
  url?: string
  originSessionId: string | null
  actor?: Attribution
}








export interface WorkCreateOpPayload {
  issueId?: string
  title: string
  docType: WorkType
  content: string
  agentProvider?: string
  originSessionId?: string
  cwd?: string
  linkToSessionTask?: boolean
}

export interface WorkUpdateOpPayload {
  issueId?: string
  content: string
  title?: string
  expectedContentVersion: number
}
