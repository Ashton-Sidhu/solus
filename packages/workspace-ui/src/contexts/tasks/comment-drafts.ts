import type { IssueCommentAudience, IssueCommentInput } from '@solus/contracts/task-types'
import { SvelteMap } from 'svelte/reactivity'

type Draft = {
  readonly body: string
  readonly audience: IssueCommentAudience | ''
  readonly post?: symbol
}

const emptyDraft: Draft = { body: '', audience: '' }

export function commentDraftKey(
  hostId: string, issueId: string, organizationId: string | null, account: readonly string[],
): string {
  return `${JSON.stringify(hostId)}:${JSON.stringify([issueId, organizationId, account])}`
}

export class TaskCommentDrafts {
  readonly #drafts = new SvelteMap<string, Draft>()

  get(key: string): Draft {
    return this.#drafts.get(key) ?? emptyDraft
  }

  edit(key: string, changes: Partial<Pick<Draft, 'body' | 'audience'>>): void {
    const current = this.get(key)
    const next = { ...current, ...changes }
    if (next.body !== current.body || next.audience !== current.audience) this.#save(key, next)
  }

  forgetHost(hostId: string): void {
    const prefix = `${JSON.stringify(hostId)}:`
    for (const key of this.#drafts.keys()) {
      if (key.startsWith(prefix)) this.#drafts.delete(key)
    }
  }

  async post(
    key: string,
    body: string,
    commentAudiences: boolean,
    submit: (input: IssueCommentInput) => Promise<void>,
  ): Promise<boolean> {
    const draft = this.get(key)
    if (draft.post || !body || (commentAudiences && !draft.audience)) return false
    const pending = { ...draft, post: Symbol() }
    this.#drafts.set(key, pending)
    let sent = false
    try {
      const audience = commentAudiences && draft.audience ? draft.audience : undefined
      await submit({ draft: { body, audience } })
      sent = true
    } catch {
      // The submit command reports the error. Keep the draft ready for retry.
    }
    const current = this.get(key)
    if (current.post !== pending.post) return false
    if (sent && current === pending) {
      this.#drafts.delete(key)
      return true
    }
    this.#save(key, { body: current.body, audience: current.audience })
    return false
  }

  #save(key: string, draft: Draft): void {
    if (draft.body || draft.audience || draft.post) this.#drafts.set(key, draft)
    else this.#drafts.delete(key)
  }
}

export const taskCommentDrafts = new TaskCommentDrafts()
