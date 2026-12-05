import type { PullRequest } from '@solus/contracts/providers'
import { reviewGuideKeyForTarget, reviewGuideTargetId, type ReviewGuide, type ReviewGuideStatus, type ReviewGuideStatusEvent, type ReviewTarget } from '@solus/contracts/review'
import { describeGuideFailure } from '@solus/client-core/review-guide-failure'
import { shownValue, type LoadState } from '../pull-request-reads'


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

export function prGuideStatus(event: ReviewGuideStatusEvent | null, pr: Pick<PullRequest, 'headSha'>): ReviewGuideStatus | null {
  if (!event) return null
  return event.status === 'ready' && event.headSha !== pr.headSha ? 'outdated' : event.status
}

export function hasSavedGuide(event: ReviewGuideStatusEvent | null): boolean {
  return !!event && (event.status === 'ready' || event.status === 'outdated' || !!event.generatedAt)
}

export function reviewGuideState(value: PullRequestGuide | null, pr: Pick<PullRequest, 'headSha'>) {
  const guide = value?.guide ?? null
  const status = value?.status ?? null
  return {
    guide,
    running: status?.status === 'queued' || status?.status === 'generating',
    stale: guide !== null && guide.headSha !== pr.headSha,
    failure: status?.status === 'failed' && status.headSha === pr.headSha ? status.error ?? 'The guide could not be written.' : null,
  }
}

export type GuideNoticeKind = 'writing' | 'failed' | 'unavailable' | 'loading' | 'stale' | 'ready' | 'empty'

export interface GuideNotice {
  kind: GuideNoticeKind
  title: string
  description: string
  details?: string | null
  action: string
}

export function guideNotice(input: {
  state: LoadState<PullRequestGuide>
  pr: Pick<PullRequest, 'headSha'>
  starting: boolean
  startError: string | null
}): GuideNotice {
  const value = shownValue(input.state)
  const { guide, running, stale, failure } = reviewGuideState(value, input.pr)
  if (input.starting || running) {
    return {
      kind: 'writing',
      title: guide ? 'Writing the guide again' : 'Writing guide',
      description: guide
        ? 'You can read this guide while the agent writes the new one.'
        : 'An agent reads the change and writes the tour. You can leave and come back when it is ready.',
      action: guide ? 'Writing again…' : 'Writing guide…',
    }
  }
  const error = input.startError ?? failure
  if (error) {
    const { summary, details } = describeGuideFailure(error)
    return { kind: 'failed', title: 'Could not write the guide', description: summary, details, action: 'Try again' }
  }
  if (input.state.kind === 'error') {
    return { kind: 'unavailable', title: 'Could not refresh the guide', description: input.state.message, action: 'Try again' }
  }
  if (!value) return { kind: 'loading', title: 'Review guide', description: 'Looking for a saved guide…', action: 'Loading guide…' }
  if (stale) {
    return {
      kind: 'stale',
      title: 'New changes since this guide',
      description: 'You can read the earlier guide, or write it again for the latest changes.',
      action: 'Write again',
    }
  }
  return {
    kind: guide ? 'ready' : 'empty',
    title: 'Review guide',
    description: 'Get a tour of the change, with code excerpts and notes on what needs a closer look.',
    action: 'Write guide',
  }
}
