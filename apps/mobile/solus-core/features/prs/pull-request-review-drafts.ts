import { Listeners } from '../../lib/listeners'
import { clearSubmittedReview, EMPTY_REVIEW_DRAFT, isReviewDraftEmpty, type PendingReviewComment, type ReviewDraft } from './lib/pull-request-review-draft'
import type { OfflineCache } from '@solus/client-core/offline-cache'
import { detailKey, type PullRequestRef } from './pull-request-directory'


function draftCacheKey(ref: PullRequestRef): string {
  return `draft:${ref.projectPath}:${ref.number}`
}

export class PullRequestReviewDrafts {
  readonly changes = new Listeners()
  saveError: string | null = null
  private readonly drafts = new Map<string, ReviewDraft>()
  private readonly loads = new Map<string, Promise<void>>()
  private readonly loaded = new Set<string>()
  private readonly edited = new Set<string>()
  private writes: Promise<void> = Promise.resolve()

  constructor(
    private readonly cache: OfflineCache,
    private readonly uuid: () => string,
  ) {}

  draftOf = (ref: PullRequestRef): ReviewDraft => this.drafts.get(detailKey(ref)) ?? EMPTY_REVIEW_DRAFT

  isLoaded(ref: PullRequestRef): boolean {
    return this.loaded.has(detailKey(ref))
  }

  load(ref: PullRequestRef): Promise<void> {
    const key = detailKey(ref)
    let loading = this.loads.get(key)
    if (!loading) {
      loading = this.cache.readDraft<ReviewDraft>(ref.hostId, draftCacheKey(ref)).then((kept) => {
        if (this.loads.get(key) !== loading) return
        this.loaded.add(key)
        if (kept && !this.edited.has(key)) this.drafts.set(key, { ...EMPTY_REVIEW_DRAFT, ...kept })
        this.changes.notify()
      }, () => {
        if (this.loads.get(key) === loading) this.loads.delete(key)
      })
      this.loads.set(key, loading)
    }
    return loading
  }

  setSummary(ref: PullRequestRef, summary: string): void {
    this.update(ref, (draft) => ({ ...draft, summary }))
  }

  setComment(ref: PullRequestRef, comment: string): void {
    this.update(ref, (draft) => ({ ...draft, comment }))
  }

  clearComment(ref: PullRequestRef, sent: string): void {
    this.update(ref, (draft) => (draft.comment === sent ? { ...draft, comment: '' } : draft))
  }

  putComment(ref: PullRequestRef, comment: PendingReviewComment): void {
    this.update(ref, (draft) => ({ ...draft, comments: [...draft.comments.filter((kept) => kept.id !== comment.id), comment] }))
  }

  addComment(ref: PullRequestRef, comment: Omit<PendingReviewComment, 'id'>): string {
    const id = this.uuid()
    this.update(ref, (draft) => ({ ...draft, comments: [...draft.comments, { ...comment, id }] }))
    return id
  }

  editComment(ref: PullRequestRef, id: string, body: string): void {
    this.update(ref, (draft) => ({ ...draft, comments: draft.comments.map((comment) => comment.id === id ? { ...comment, body } : comment) }))
  }

  removeComment(ref: PullRequestRef, id: string): void {
    this.update(ref, (draft) => ({ ...draft, comments: draft.comments.filter((comment) => comment.id !== id) }))
  }

  discard(ref: PullRequestRef): void {
    this.update(ref, () => EMPTY_REVIEW_DRAFT)
  }

  clearSubmitted(ref: PullRequestRef, submitted: Pick<ReviewDraft, 'summary' | 'comments'>): void {
    this.update(ref, (draft) => clearSubmittedReview(draft, submitted))
  }

  flush(): Promise<void> {
    return this.writes
  }

  forgetHost(hostId: string): void {
    for (const key of Array.from(this.drafts.keys())) if (key.startsWith(`${hostId}\u0000`)) this.drafts.delete(key)
    for (const key of Array.from(this.loaded)) if (key.startsWith(`${hostId}\u0000`)) this.loaded.delete(key)
    for (const key of Array.from(this.loads.keys())) if (key.startsWith(`${hostId}\u0000`)) this.loads.delete(key)
    for (const key of Array.from(this.edited)) if (key.startsWith(`${hostId}\u0000`)) this.edited.delete(key)
    this.changes.notify()
  }

  private update(ref: PullRequestRef, change: (draft: ReviewDraft) => ReviewDraft): void {
    const key = detailKey(ref)
    const next = change(this.draftOf(ref))
    this.edited.add(key)
    if (isReviewDraftEmpty(next)) this.drafts.delete(key)
    else this.drafts.set(key, next)
    this.changes.notify()
    this.writes = this.writes.then(async () => {
      try {
        await this.cache.writeDraft(ref.hostId, draftCacheKey(ref), isReviewDraftEmpty(next) ? null : next)
        if (this.saveError === null) return
        this.saveError = null
      } catch {
        this.saveError = 'The draft is kept while the app is open, but this device could not save it.'
      }
      this.changes.notify()
    })
  }
}
