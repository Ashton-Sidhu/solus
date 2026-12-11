import { workReviewDecideSchema, workReviewRequestSchema } from '@solus/contracts/work-review'
import { userKey } from '@solus/contracts/user'
import { recordScopeOf } from '../../admission/principal'
import { getDatabase } from '../../db/database'
import { readableWork } from './folio-handlers'
import { decideWorkReview, removeWorkReviewer, requestWorkReview, reviewOfWork, shareWithReviewers, workReviewInbox, workReviewStates } from '../../data/works/work-reviews'
import type { ShareManager } from '../../sharing/share-manager'
import type { SolusServer } from '../server'

export function registerWorkReviewHandlers(server: SolusServer, deps: { shares?: ShareManager } = {}): void {
  server.register('workReviewGet', async ([workId], ctx) => reviewOfWork(await readableWork('workReviewGet', ctx, workId)))

  server.register('workReviewRequest', async ([workId, rawRequest], ctx) => {
    const request = workReviewRequestSchema.parse(rawRequest)
    return getDatabase().transaction(async () => {
      const review = await requestWorkReview(recordScopeOf(ctx.principal), workId, request, ctx.actor.user)
      await shareWithReviewers(deps.shares, ctx.principal, workId, request.reviewers.map((reviewer) => reviewer.userId))
      return review
    })
  })

  server.register('workReviewRemove', ([workId, reviewerId], ctx) => removeWorkReviewer(recordScopeOf(ctx.principal), workId, reviewerId, ctx.actor.user))

  server.register('workReviewDecide', async ([workId, rawDecide], ctx) => {
    const reviewer = ctx.actor.user
    if (!reviewer) throw new Error('Only a person can give a review decision.')
    return decideWorkReview(recordScopeOf(ctx.principal), workId, workReviewDecideSchema.parse(rawDecide), reviewer)
  })

  server.register('workReviewInbox', async (_args, ctx) => {
    const reviewer = ctx.actor.user
    if (!reviewer) return []
    return workReviewInbox(ctx.actor, userKey(reviewer.id))
  })

  server.register('workReviewStates', (_args, ctx) => workReviewStates(ctx.actor))
}
