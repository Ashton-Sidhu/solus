import { HostBatches, pullRequestByNumber } from './host-batches'
import { NEEDS_REVIEW_FIELDS, type GqlNeedsReviewPullRequest } from './pull-request-rows'

export const pullRequestsByNumber = new HostBatches<GqlNeedsReviewPullRequest>({
  operation: 'PrSyncByNumber',
  perDocument: 25,
  field: pullRequestByNumber(() => '...NeedsReviewFields'),
  fragments: NEEDS_REVIEW_FIELDS,
})
