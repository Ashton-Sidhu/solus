import type { PullRequest } from '@solus/contracts/providers'
import { reviewGuideKeyForTarget, reviewGuideTargetId, type ReviewGuide, type ReviewGuideStatusEvent, type ReviewTarget } from '@solus/contracts/review'


export type PrGuideTarget = Extract<ReviewTarget, { kind: 'pr' }>

export interface PullRequestGuide {
  status: ReviewGuideStatusEvent | null
  guide: ReviewGuide | null
}

export function prGuideTarget(pr: Pick<PullRequest, 'baseRepo' | 'number' | 'url' | 'baseSha' | 'headSha'>): PrGuideTarget {
  const { host, owner, repo } = pr.baseRepo
  return { kind: 'pr', host, owner, repo, number: pr.number, url: pr.url, baseSha: pr.baseSha, headSha: pr.headSha }
}

export function prGuideKey(target: PrGuideTarget): string {
  return reviewGuideKeyForTarget(target, '')
}

export function isGuideEventFor(event: ReviewGuideStatusEvent, target: PrGuideTarget): boolean {
  return event.target ? reviewGuideTargetId(event.target) === reviewGuideTargetId(target) : event.key === prGuideKey(target)
}

export function hasSavedGuide(event: ReviewGuideStatusEvent | null): boolean {
  return !!event && (event.status === 'ready' || event.status === 'outdated' || !!event.generatedAt)
}

export function reviewGuideState(value: PullRequestGuide | null, pr: Pick<PullRequest, 'headSha' | 'baseSha'>) {
  const guide = value?.guide ?? null
  const status = value?.status ?? null
  return {
    guide,
    running: status?.status === 'queued' || status?.status === 'generating',
    stale: guide !== null && (
      status?.status === 'outdated' || guide.headSha !== pr.headSha ||
      !!(guide.baseSha && pr.baseSha && guide.baseSha !== pr.baseSha)
    ),
    failure: status?.status === 'failed' && status.headSha === pr.headSha ? status.error ?? 'The guide could not be written.' : null,
  }
}
