import { parseGitHubPullRequestUrl } from '@solus/contracts/providers'

export type PullRequestUrlCheck =
  | { kind: 'empty' }
  | { kind: 'invalid' }
  | { kind: 'valid'; url: string; label: string }

export function checkPullRequestUrl(text: string): PullRequestUrlCheck {
  const value = text.trim()
  if (!value) return { kind: 'empty' }
  const parsed = parseGitHubPullRequestUrl(value)
  if (!parsed) return { kind: 'invalid' }
  return {
    kind: 'valid',
    url: parsed.url,
    label: `${parsed.baseRepo.owner}/${parsed.baseRepo.repo} #${parsed.number}`,
  }
}
