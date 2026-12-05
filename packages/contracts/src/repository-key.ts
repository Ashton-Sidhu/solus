
export const USERLESS_SCP_REMOTE = /^(\[[^\]\s]+\]|[^@:/\\\s]{2,}):(?!:)\/?([^/\s]+(?:\/[^/\s]+)+)\/?$/

export function repositoryKeyFromRemoteUrl(remoteUrl: string): string | null {
  const normalized = remoteUrl.trim().replace(/\/+$/g, '').replace(/\.git$/i, '').toLowerCase()
  if (!normalized) return null

  if (/^(?:ssh|https?|git):\/\//.test(normalized)) {
    try {
      const url = new URL(normalized)
      const path = url.pathname.split('/').filter((segment) => segment.length > 0).join('/')
      return url.hostname && path.includes('/') ? `${url.hostname}/${path}` : null
    } catch {
      return null
    }
  }

  const scp = /^[a-z0-9._-]+@(\[[^\]\s]+\]|[^:/\s]+):\/?([^/\s]+(?:\/[^/\s]+)+)$/.exec(normalized) ?? USERLESS_SCP_REMOTE.exec(normalized)
  return scp ? `${scp[1]}/${scp[2]}` : null
}

export function repositoryKeyOf(repository: { host: string; owner: string; repo: string }): string {
  return `${repository.host}/${repository.owner}/${repository.repo}`.toLowerCase()
}

interface HostedRepository {
  host: string
  owner: string
  repo: string
}

interface PullRequestHeadFields {
  baseRepo: { host: string }
  headRepo: { owner: string; repo: string }
  headRef: string
}

export class PullRequestHead {
  constructor(readonly repository: HostedRepository, readonly branch: string) {}

  static of(pullRequest: PullRequestHeadFields): PullRequestHead {
    return new PullRequestHead({ host: pullRequest.baseRepo.host, ...pullRequest.headRepo }, pullRequest.headRef)
  }

  get key(): string {
    return `${repositoryKeyOf(this.repository)}:${this.branch}`
  }

  isHeadOf(pullRequest: PullRequestHeadFields): boolean {
    return PullRequestHead.of(pullRequest).key === this.key
  }
}

export function primaryRemoteUrl(remotes: ReadonlyMap<string, string>): string | null {
  for (const name of ['upstream', 'origin']) {
    const url = remotes.get(name)
    if (url) return url
  }
  const [first] = [...remotes.keys()].sort((a, b) => a.localeCompare(b))
  return first ? remotes.get(first) ?? null : null
}

export function isForkCheckoutRemotes(remotes: ReadonlyMap<string, string>): boolean {
  const upstream = remotes.get('upstream')
  const origin = remotes.get('origin')
  if (!upstream || !origin) return false
  const upstreamKey = repositoryKeyFromRemoteUrl(upstream)
  const originKey = repositoryKeyFromRemoteUrl(origin)
  return upstreamKey !== null && originKey !== null && upstreamKey !== originKey
}

export function parseRemoteUrls(gitConfigOutput: string): Map<string, string> {
  const remotes = new Map<string, string>()
  for (const line of gitConfigOutput.split('\n')) {
    const match = /^remote\.(.+)\.url\s+(\S+)$/.exec(line.trim())
    if (match) remotes.set(match[1], match[2])
  }
  return remotes
}

export function localProjectKey(serverId: string, path: string): string {
  return `${serverId}:${path}`
}

export function isRepositoryKey(projectKey: string): boolean {
  return !projectKey.startsWith('/') && !projectKey.startsWith('~') && !projectKey.includes(':')
}
