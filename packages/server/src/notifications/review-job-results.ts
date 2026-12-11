import type { ReviewGuideStatus, ReviewTarget } from '@solus/contracts/review'
import { ulid } from '@solus/contracts/ulid'
import type { Attribution } from '@solus/contracts/user'
import { getDatabase } from '../db/database'
import { notify } from '../data/notifications/store'
import { prIndex, repoKeyOf } from '../prs/pr-index'
import { createLogger } from '../logger'

const log = createLogger('notifications', 'review-job-results.ts')

export interface ReviewJobRequester {
  recipientKey: string
  organizationId: string
  by: Attribution
}

export interface ReviewJobRun {
  job: 'guide' | 'lens'
  target: Extract<ReviewTarget, { kind: 'pr' }>
  lens?: { id?: string; name: string }
}

export function notifyOnReviewJobResult<T extends { status: ReviewGuideStatus; error?: string }>(
  requester: ReviewJobRequester | null,
  run: ReviewJobRun,
  forward: (event: T) => void,
): (event: T) => Promise<void> | void {
  if (!requester) return forward
  const runId = ulid()
  let isRecorded = false
  return (event) => {
    forward(event)
    if (isRecorded || (event.status !== 'ready' && event.status !== 'failed')) return
    isRecorded = true
    const { host, owner, repo, number, url } = run.target
    const pr = url ? { host, owner, repo, number, url } : { host, owner, repo, number }
    const { status } = event
    const recorded = getDatabase().transaction(async (tx) => {
      await notify(tx, {
        organizationId: requester.organizationId,
        eventId: `pr.${run.job}_ready:${runId}`,
        recipients: [requester.recipientKey],
        facts: run.job === 'guide' ? { kind: 'pr.guide_ready', status } : { kind: 'pr.lens_ready', status, lens: run.lens?.name.slice(0, 300) },
        subject: { kind: 'pull-request', pr, tab: run.job, lensId: run.lens?.id },
        by: requester.by,
        title: prIndex.lastRead(repoKeyOf(run.target), number)?.title ?? `${owner}/${repo}#${number}`,
        text: event.error,
      })
    })
    return recorded.catch((error) => log.warn('review_job_notification_failed', { job: run.job, error: error instanceof Error ? error.message : String(error) }))
  }
}
