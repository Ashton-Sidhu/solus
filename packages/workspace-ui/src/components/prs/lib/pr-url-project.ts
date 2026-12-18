import { parseGitHubPullRequestUrl } from '@solus/contracts/providers'
import { repositoryKeyOf } from '@solus/contracts/repository-key'

interface UrlProjectOption {
  key: string
  serverId: string
  available: boolean
}

export interface PrUrlTarget<Option> {
  number: number
  url: string
  repository: string
  project: Option | null
}

export function prUrlTarget<Option extends UrlProjectOption>(
  address: string,
  options: readonly Option[],
  isReachable: (serverId: string) => boolean,
  selectedHost: string | null = null,
): PrUrlTarget<Option> {
  const parsed = parseGitHubPullRequestUrl(address)
  if (!parsed) throw new Error('Paste a GitHub pull request URL.')
  const repository = repositoryKeyOf(parsed.baseRepo)
  const project = options.find((option) =>
    option.key === repository && option.available &&
    (!selectedHost || option.serverId === selectedHost) && isReachable(option.serverId),
  ) ?? null
  return { number: parsed.number, url: parsed.url, repository, project }
}
