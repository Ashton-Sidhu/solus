import type { PrReviewContext, Prompt, RunConfig, RunLocation, Session, SessionSpec, TaskTarget } from '@solus/contracts/types'
import type { ModelOptionsByProvider } from '@solus/contracts/settings'
import { inheritRunConfig } from './run-config'
import { uuid } from '@solus/contracts/uuid'
import { makePrompt } from './session.factories'

export type DraftRun = Omit<RunConfig, 'location'> & { readonly location: RunLocation }

export interface SessionDraftOptions {
  id?: string
  onMove?: (draft: SessionDraft) => void
}

export class SessionDraft {
  readonly id: string
  prompt = $state<Prompt>(makePrompt())
  #run: RunConfig
  task = $state<TaskTarget>({ kind: 'none' })
  boundWorkId = $state<string | null>(null)
  prReview = $state<PrReviewContext | null>(null)
  balance = $state<'checking' | 'chosen' | 'unavailable' | null>(null)
  readonly #onMove: (draft: SessionDraft) => void

  /**
   * @param defaults where a session starts when there is nothing to carry over.
   * @param inherit  the run config of the session this draft was opened from.
   *   `null` is the whole meaning of "start fresh" — there is no separate flag,
   *   because starting fresh *is* having nothing to inherit.
   */
  constructor(
    defaults: RunConfig,
    inherit?: RunConfig | null,
    remembered: ModelOptionsByProvider = {},
    options: SessionDraftOptions = {},
  ) {
    this.id = options.id ?? uuid()
    this.#run = $state(inheritRunConfig(defaults, inherit, remembered))
    this.#onMove = options.onMove ?? (() => {})
  }

  get run(): DraftRun {
    return this.#run
  }

  moveTo(next: RunLocation): void {
    if (next === this.#run.location) return
    this.#run.location = next
    this.#onMove(this)
  }

  applyRun(next: RunConfig): void {
    const { location, ...fields } = next
    Object.assign(this.#run, fields)
    this.moveTo(location)
  }

  get spec(): SessionSpec {
    return {
      prompt: this.prompt,
      run: this.#run,
      task: this.task,
      boundWorkId: this.boundWorkId,
      prReview: this.prReview,
    }
  }

  get isEmpty(): boolean {
    return !this.prompt.text.trim() && this.prompt.attachments.length === 0
  }
}

export function requestedTaskTarget(
  options: { freshTask?: boolean; withoutTask?: boolean; taskId?: string },
  rootTaskId: string | null,
): TaskTarget {
  if (options.withoutTask) return { kind: 'none' }
  if (options.taskId) return { kind: 'existing', issueId: options.taskId }
  if (!options.freshTask && rootTaskId) return { kind: 'existing', issueId: rootTaskId }
  return { kind: 'none' }
}

export function existingTaskId(task: TaskTarget): string | null {
  return task.kind === 'existing' ? task.issueId : null
}

export function taskTargetFrom(fields: { pendingTaskId?: string | null }): TaskTarget {
  return fields.pendingTaskId ? { kind: 'existing', issueId: fields.pendingTaskId } : { kind: 'none' }
}

export function ownedTaskId(issuesStore: { taskForSession(sessionId: string | null | undefined): { id: string } | null }, session: Session): string | undefined {
  return issuesStore.taskForSession(session.id)?.id
    ?? existingTaskId(session.task)
    ?? undefined
}
