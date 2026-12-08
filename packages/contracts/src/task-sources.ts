

import { z } from 'zod'

const nameSchema = z.string().trim().min(1).max(256)

export const issueSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('github-repo'), owner: nameSchema, repo: nameSchema }),
  z.object({ kind: z.literal('github-project'), owner: nameSchema, number: z.number().int().positive() }),
  z.object({ kind: z.literal('linear-team'), workspaceId: nameSchema, teamId: nameSchema, teamKey: nameSchema }),
  z.object({ kind: z.literal('jira-project'), cloudId: nameSchema, projectKey: nameSchema }),
  z.object({ kind: z.literal('jira-board'), cloudId: nameSchema, boardId: z.number().int().positive() }),
])
export type IssueSource = z.infer<typeof issueSourceSchema>

export const MAX_ASSIGNEE_QUERY_LENGTH = 320

export function supportsAssigneeSearch(source: IssueSource): source is Extract<IssueSource, { cloudId: string }> {
  return source.kind === 'jira-project' || source.kind === 'jira-board'
}

export const MAX_ISSUE_SOURCES = 32

export type IssueStatusCategory = 'open' | 'active' | 'done'

export function issueSourceKey(source: IssueSource): string {
  switch (source.kind) {
    case 'github-repo':
      return `github-repo:${source.owner.toLowerCase()}/${source.repo.toLowerCase()}`
    case 'github-project':
      return `github-project:${source.owner.toLowerCase()}/${source.number}`
    case 'linear-team':
      return `linear-team:${source.workspaceId}/${source.teamId}`
    case 'jira-project':
      return `jira-project:${source.cloudId}/${source.projectKey.toUpperCase()}`
    case 'jira-board':
      return `jira-board:${source.cloudId}/${source.boardId}`
  }
}

export function issueSourceProvider(source: IssueSource): IssueRef['provider'] {
  if (source.kind === 'linear-team') return 'linear'
  return source.kind === 'github-repo' || source.kind === 'github-project' ? 'github' : 'jira'
}

export interface IssueSourceHints {
  taskSourceKeys?: readonly string[]
  repository?: { owner: string; repo: string } | null
  lastSourceKey?: string | null
}

export function inferIssueSourceKey(sourceKeys: readonly string[], hints: IssueSourceHints = {}): string | null {
  const ofTask = sourceKeys.find((sourceKey) => hints.taskSourceKeys?.includes(sourceKey))
  if (ofTask) return ofTask
  if (hints.repository) {
    const ofRepository = issueSourceKey({ kind: 'github-repo', ...hints.repository })
    if (sourceKeys.includes(ofRepository)) return ofRepository
  }
  if (hints.lastSourceKey && sourceKeys.includes(hints.lastSourceKey)) return hints.lastSourceKey
  return sourceKeys.length === 1 ? sourceKeys[0] : null
}

export type IssueRef =
  | { provider: 'github'; id: string }
  | { provider: 'jira'; cloudId: string; id: string }
  | { provider: 'linear'; workspaceId: string; id: string }

export function issueKey(ref: IssueRef): string {
  if (ref.provider === 'linear') return `linear:${ref.workspaceId}:${ref.id}`
  return ref.provider === 'github' ? `github:${ref.id}` : `jira:${ref.cloudId}:${ref.id}`
}

export function parseIssueKey(key: string): IssueRef | null {
  const [provider, ...rest] = key.split(':')
  if (provider === 'github' && rest.length === 1 && rest[0]) return { provider, id: rest[0] }
  if (provider === 'linear' && rest.length === 2 && rest[0] && rest[1]) return { provider, workspaceId: rest[0], id: rest[1] }
  if (provider === 'jira' && rest.length === 2 && rest[0] && rest[1]) {
    return { provider, cloudId: rest[0], id: rest[1] }
  }
  return null
}
