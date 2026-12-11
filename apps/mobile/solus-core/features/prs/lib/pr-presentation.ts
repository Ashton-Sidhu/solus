import type { PrReviewVerdict, PullRequest } from '@solus/contracts/providers'





const GITHUB_AUTH_MESSAGES = [
  'GitHub is not connected',
  'Your GitHub authorization is no longer valid. Reconnect GitHub to continue.',
]

export function isGithubAuthError(message: string): boolean {
  return GITHUB_AUTH_MESSAGES.some((candidate) => message.includes(candidate))
}





export function canGiveVerdict(pr: PullRequest, verdict: PrReviewVerdict, viewerLogin: string | null): boolean {
  if (!pr.capabilities.reviewVerdicts.includes(verdict) || !pr.viewerPermissions.reviewVerdicts.includes(verdict)) return false
  if (verdict === 'comment') return true
  return !viewerLogin || pr.author.toLowerCase() !== viewerLogin.toLowerCase()
}





