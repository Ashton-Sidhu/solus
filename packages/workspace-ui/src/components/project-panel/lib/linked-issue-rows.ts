import type { Issue } from '@solus/contracts/task-types'

export interface LinkedIssueFold<T> {
  shown: T[]
  hiddenCount: number
}

export function foldLinkedIssues<T>(tasks: readonly T[], expanded: boolean): LinkedIssueFold<T> {
  if (expanded || tasks.length <= 1) return { shown: [...tasks], hiddenCount: 0 }
  return { shown: tasks.slice(0, 1), hiddenCount: tasks.length - 1 }
}

export interface IssueRowFacts {
  key: string
  scope: string
  assignees: { login: string; avatarUrl?: string }[]
  moreAssignees: number
  comments: string
}

const SHOWN_ASSIGNEES = 3

export function issueRowFacts(task: Pick<Issue, 'reference' | 'assignees' | 'commentCount'>): IssueRowFacts {
  const reference = task.reference ?? ''
  const hash = reference.lastIndexOf('#')
  const dash = reference.lastIndexOf('-')
  const key = hash > 0 ? reference.slice(hash) : reference
  const scope = hash > 0 ? reference.slice(0, hash) : dash > 0 ? reference.slice(0, dash) : ''
  const people = task.assignees ?? []
  const count = task.commentCount ?? 0
  return {
    key,
    scope,
    assignees: people.slice(0, SHOWN_ASSIGNEES),
    moreAssignees: Math.max(0, people.length - SHOWN_ASSIGNEES),
    comments: count > 0 ? `${count} ${count === 1 ? 'comment' : 'comments'}` : '',
  }
}
