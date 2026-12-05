import { parseGitHubPullRequestUrl, type PullRequest, type RepoRef } from '@solus/contracts/providers'
import { repositoryKeyOf } from '@solus/contracts/repository-key'
import type { IssueLink, IssuePrSnapshot, IssueSidebarPrLink } from '@solus/contracts/task-types'
import type { IpcContext } from '@solus/contracts/types'

export type PrLink = IssueLink | IssueSidebarPrLink

export interface LinkedPr {
  key: string
  number: number
  targetScope: string
  title: string
  url: string | null
  pullRequest: PullRequest | IssuePrSnapshot | null
  missing: boolean
}

export function linkedPrIdentity(link: PrLink, fallbackScope: string | null): Omit<LinkedPr, 'pullRequest' | 'missing'> | null {
  if ('kind' in link && link.kind !== 'pr') return null
  const parsed = link.url ? parseGitHubPullRequestUrl(link.url) : null
  const number = parsed?.number ?? ('number' in link ? link.number : Number(link.targetKey))
  const targetScope = parsed
    ? repositoryKeyOf(parsed.baseRepo)
    : link.targetScope || fallbackScope
  if (!targetScope || !Number.isSafeInteger(number) || number <= 0) return null
  return {
    key: `pr:${targetScope}:${number}`,
    number,
    targetScope,
    title: link.title || `#${number}`,
    url: parsed?.url ?? link.url ?? null,
  }
}

export function repositoryOfScope(scope: string): RepoRef | null {
  const match = /^([^/.~][^/]*)\/([^/.][^/]*)\/([^/.][^/]*)$/.exec(scope)
  return match ? { host: match[1], owner: match[2], repo: match[3] } : null
}

export function repositoryContext(ctx: IpcContext, repository: string): IpcContext {
  return { ...ctx, session: { ...ctx.session, projectPath: repository, workingDirectory: repository, gitContext: null } }
}

export function latestPrObservation(live: PullRequest | IssuePrSnapshot | null | undefined, saved?: PullRequest | IssuePrSnapshot | null): PullRequest | IssuePrSnapshot | null {
  if (!saved) return live ?? null
  if (!live || Date.parse(saved.updatedAt) > Date.parse(live.updatedAt)) return saved
  return live
}
