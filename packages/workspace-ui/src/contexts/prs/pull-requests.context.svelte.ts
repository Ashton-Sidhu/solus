



import { createAppContext } from '../app/create-app-context'
import { PrGuidesStore } from './pr-guides.store.svelte'
import { PrNeedsReviewStore } from './pr-needs-review.store.svelte'
import { PrView } from './pr-view.svelte'
import { PrsStore } from './prs.store.svelte'

export class PullRequestsContext {
  readonly projects = new PrsStore()
  readonly view = new PrView()
  readonly guides = new PrGuidesStore(this.projects)
  readonly needsReview = new PrNeedsReviewStore(this.projects)
}

export const [getPullRequestsContext, setPullRequestsContext] =
  createAppContext<PullRequestsContext>('pull-requests')
