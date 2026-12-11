import type { IssueCommentAudience } from '@solus/contracts/task-types'

export interface IssueCommentDraft {
  readonly body: string
  readonly audience: IssueCommentAudience | undefined
  readonly isPosting: boolean
}

const EMPTY_DRAFT: IssueCommentDraft = { body: '', audience: undefined, isPosting: false }

function hostPrefix(hostId: string): string {
  return `${JSON.stringify(hostId)}:`
}

export class IssueCommentDrafts {
  private readonly drafts = new Map<string, IssueCommentDraft>()
  private readonly listeners = new Map<string, Set<() => void>>()

  key(hostId: string, taskId: string, scope: string): string {
    return hostPrefix(hostId) + JSON.stringify([scope, taskId])
  }

  read = (key: string): IssueCommentDraft => this.drafts.get(key) ?? EMPTY_DRAFT

  subscribe(key: string, listener: () => void): () => void {
    const listeners = this.listeners.get(key) ?? new Set<() => void>()
    this.listeners.set(key, listeners)
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
      if (listeners.size === 0 && this.listeners.get(key) === listeners) this.listeners.delete(key)
    }
  }

  edit(key: string, changes: Partial<Pick<IssueCommentDraft, 'body' | 'audience'>>): void {
    const draft = this.read(key)
    if (!draft.isPosting) this.save(key, { ...draft, ...changes })
  }

  beginPost(key: string, defaultAudience: IssueCommentAudience | undefined): IssueCommentDraft | null {
    const draft = this.read(key)
    if (draft.isPosting || draft.body.trim().length === 0) return null
    const pending = { ...draft, audience: draft.audience ?? defaultAudience, isPosting: true }
    this.save(key, pending)
    return pending
  }

  finishPost(key: string, pending: IssueCommentDraft, isSent: boolean): void {
    if (this.read(key) === pending) this.save(key, isSent ? EMPTY_DRAFT : { ...pending, isPosting: false })
  }

  forgetHost(hostId: string): void {
    const prefix = hostPrefix(hostId)
    for (const key of Array.from(this.drafts.keys())) {
      if (key.startsWith(prefix)) this.save(key, EMPTY_DRAFT)
    }
  }

  private save(key: string, draft: IssueCommentDraft): void {
    if (draft.body === '' && draft.audience === undefined && !draft.isPosting) this.drafts.delete(key)
    else this.drafts.set(key, draft)
    for (const listener of Array.from(this.listeners.get(key) ?? [])) listener()
  }
}
