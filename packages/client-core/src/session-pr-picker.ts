import { pullRequestIdentityOf, type SessionPullRequestIdentity } from '@solus/contracts/session-pull-requests'

type PrLinkInput =
  | { kind: 'search'; query: string }
  | { kind: 'invalid' | 'linked' }
  | { kind: 'direct'; url: string; label: string }

function alreadyLinked(links: readonly SessionPullRequestIdentity[], target: SessionPullRequestIdentity): boolean {
  return links.some((link) => link.repository === target.repository && link.number === target.number)
}

export function prLinkInput(text: string, repository: string | null, links: readonly SessionPullRequestIdentity[]): PrLinkInput {
  const query = text.trim()
  const number = /^#?(\d+)$/.exec(query)?.[1]
  if (number && !repository) return { kind: 'search', query: number }
  if (!number && !/^\w+:\/\//i.test(query)) return { kind: 'search', query }
  const target = pullRequestIdentityOf(number ? `https://${repository}/pull/${Number(number)}` : query)
  if (!target) return { kind: 'invalid' }
  if (alreadyLinked(links, target)) return { kind: 'linked' }
  return { kind: 'direct', url: target.url, label: `${target.repository.slice('github.com/'.length)} #${target.number}` }
}

export function unlinkedPullRequests<T extends { url: string }>(
  items: readonly T[],
  links: readonly SessionPullRequestIdentity[],
): T[] {
  return items.filter((item) => {
    const target = pullRequestIdentityOf(item.url)
    return target && !alreadyLinked(links, target)
  })
}
