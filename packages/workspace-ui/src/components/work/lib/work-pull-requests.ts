import type { PrRef } from '@solus/contracts/providers'
import type { SessionPullRequestLink } from '@solus/contracts/session-pull-requests'
import { repositoryOfScope } from '../../../contexts/prs/linked-pr'

export interface WorkPullRequestTarget {
  key: string
  number: number
  title: string
  repository: string
  pr: PrRef
}

export function workPullRequestTargets(links: readonly SessionPullRequestLink[]): WorkPullRequestTarget[] {
  const targets = new Map<string, WorkPullRequestTarget>()
  for (const link of links) {
    const repo = link.missing ? null : repositoryOfScope(link.repository)
    const key = `${link.repository}#${link.number}`
    if (!repo || targets.has(key)) continue
    targets.set(key, { key, number: link.number, title: link.title, repository: `${repo.owner}/${repo.repo}`, pr: { repo, number: link.number } })
  }
  return [...targets.values()]
}
