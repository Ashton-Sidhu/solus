import { pullRequestChains } from '@solus/contracts/pull-request-chains'
import { parseGitHubPullRequestUrl, type PullRequest } from '@solus/contracts/providers'
import type { SessionPullRequestLink } from '@solus/contracts/session-pull-requests'
import { repositoryKeyOf } from '@solus/contracts/repository-key'
import type { AgentLinkedPullRequest } from '../../../providers/types'
import { providerForRepo } from '../../../providers/registry'
import type { CodeHost } from '../../../prs/code-host'
import type { RepoRef } from '@solus/contracts/providers'

type State = PullRequest['state']

function keyOf(link: SessionPullRequestLink) {
  return `${link.repository}#${link.number}`
}

export function linkedPullRequestRepository(links: SessionPullRequestLink[], current: RepoRef, selector: string, number: number): RepoRef | undefined {
  const name = selector.toLowerCase()
  const linked = links.find(link => link.number === number &&
    (link.repository === name || link.repository === `${current.host.toLowerCase()}/${name}`))
  if (!linked) return
  const parsed = parseGitHubPullRequestUrl(linked.url)
  if (parsed?.number === number && repositoryKeyOf(parsed.baseRepo) === linked.repository) return parsed.baseRepo
}

export async function readLinkedMetadata(links: SessionPullRequestLink[], checkout?: CodeHost) {
  const repositories = new Map<string, { target: CodeHost; numbers: number[] }>()
  for (const link of links) {
    const existing = repositories.get(link.repository)
    if (existing) {
      existing.numbers.push(link.number)
      continue
    }
    const parsed = parseGitHubPullRequestUrl(link.url)
    if (!parsed || repositoryKeyOf(parsed.baseRepo) !== link.repository) continue
    const provider = providerForRepo(parsed.baseRepo)
    const target = checkout && repositoryKeyOf(checkout.repo) === link.repository ? checkout
      : provider ? { repo: parsed.baseRepo, provider } : null
    if (target) repositories.set(link.repository, { target, numbers: [link.number] })
  }
  const metadata = new Map<string, AgentLinkedPullRequest>()
  const groups = [...repositories]
  for (let offset = 0; offset < groups.length; offset += 4) {
    await Promise.all(groups.slice(offset, offset + 4).map(async ([repository, { target, numbers }]) => {
      const rows = await target.provider.review.agentLinkedPullRequests?.(target.repo, numbers).catch(() => undefined)
      for (const [number, pr] of rows ?? []) if (pr) metadata.set(`${repository}#${number}`, pr)
    }))
  }
  return metadata
}

function listPosition(link: SessionPullRequestLink) {
  return `${String(link.linkedAt).padStart(16, '0')} ${link.repository} ${String(link.number).padStart(10, '0')}`
}

export function threadPullRequestPage(
  links: SessionPullRequestLink[], metadata: ReadonlyMap<string, AgentLinkedPullRequest>,
  input: { cursor?: string; states?: State[] },
) {
  const entries = links.map(link => ({ link, known: metadata.get(keyOf(link)), key: keyOf(link) }))
  const chains = pullRequestChains(entries)
  const membership = new Map<string, { kind: 'native' | 'derived'; position: number; size: number }>()
  for (const chain of chains) {
    for (const { entry, depth } of chain.layers) {
      const size = chain.layers.length
      if (size > 1) membership.set(entry.key, { kind: chain.kind, position: depth, size })
    }
  }
  const after = entries.filter(({ link }) => !input.states || input.states.includes(link.snapshot?.state ?? 'open'))
    .map(entry => ({ ...entry, position: listPosition(entry.link) }))
    .filter(entry => !input.cursor || entry.position > input.cursor)
    .sort((a, b) => a.position.localeCompare(b.position))
  const page = after.slice(0, 50)
  const visible = new Set(page.map(entry => entry.key))
  return {
    pullRequests: page.map(({ link, known, key }) => {
      const [host, ...path] = link.repository.split('/')
      return {
        host, repository: path.join('/'), number: link.number, url: link.url,
        source: link.source, watching: !!link.watch, state: link.snapshot?.state ?? null, title: link.snapshot?.title ?? null,
        headBranch: known?.headRef ?? null, baseBranch: known?.baseRef ?? null, isDraft: link.snapshot?.draft ?? null,
        stack: membership.get(key) ?? null,
      }
    }),
    chains: chains.filter(chain => chain.layers.some(layer => visible.has(layer.entry.key)))
      .map(chain => ({ kind: chain.kind, numbers: chain.layers.map(layer => layer.entry.link.number) })),
    nextCursor: after.length > page.length ? page.at(-1)!.position : null,
  }
}
