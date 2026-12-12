import type { Permission } from '@solus/contracts/permissions'
import type { MergeMethod, PrMergeResult } from '@solus/contracts/types'
import { worktreeProjectRoot, type IpcContext } from '@solus/contracts/types'
import type { PrFilterChoice, PrFilterField, PrLabel, PrMergeMethod, PrRef, PrReviewerCandidate, PrReviewerKind, PrReviewVerdict, PrStackHead, PrStackMergeResult, PrStateAction, PullRequest, PullRequestUpdate } from '@solus/contracts/providers'
import { mergeFilterChoices } from '@solus/client-core/pr-filter-choices'
import { Listeners } from '../../lib/listeners'
import type { HostConnection } from '../hosts/host-connections'
import { conflictResolutionPrompt, pullRequestAgentPrompt, type PullRequestAgentTask } from './lib/pull-request-agent-tasks'
import { currentReviewComments, draftReview } from './lib/pull-request-review-draft'
import { connectedHost, detailKey, type PullRequestDirectory, type PullRequestRef } from './pull-request-directory'
import type { PullRequestReviewDrafts } from './pull-request-review-drafts'


export type PullRequestActionKind =
  | 'merge' | 'auto-merge' | 'update-branch' | 'lifecycle' | 'reviewers' | 'labels' | 'edit'
  | 'review' | 'thread' | 'comment' | 'agent' | 'revert' | 'workflows'

export const VIEWED_WRITE_DELAY_MS = 600

const NO_MARKS: ReadonlyMap<string, boolean> = new Map()

export interface PullRequestActionsDeps {
  connectionFor(hostId: string): HostConnection | null
  may(hostId: string, permission: Permission): boolean
  organizationId(): string | null
  directory: PullRequestDirectory
  drafts: PullRequestReviewDrafts
  startSession(hostId: string, workingDirectory: string, prompt: string): string
  setTimeoutFn?: typeof setTimeout
  clearTimeoutFn?: typeof clearTimeout
}

interface ViewedMarks {
  shown: Map<string, boolean>
  queued: Map<string, boolean>
  timer: ReturnType<typeof setTimeout> | null
  error: string | null
}

export class PullRequestActions {
  readonly changes = new Listeners()
  private readonly running = new Map<string, PullRequestActionKind>()
  private readonly viewedMarks = new Map<string, ViewedMarks>()

  constructor(private readonly deps: PullRequestActionsDeps) {}

  runningOf = (ref: PullRequestRef): PullRequestActionKind | null => this.running.get(detailKey(ref)) ?? null

  async merge(ref: PullRequestRef, method: MergeMethod, expectedHeadSha: string): Promise<PrMergeResult> {
    const result = await this.write(ref, 'merge', true, (api, { pr }) => api.prMerge(pr, method, expectedHeadSha))
    if (!result.merged) throw new Error(result.message ?? 'The host did not merge this pull request.')
    return result
  }

  setMergeQueue(ref: PullRequestRef, action: 'enqueue' | 'dequeue', headSha: string): Promise<PullRequest> {
    return this.write(ref, 'merge', true, (api, { pr }) => api.prSetMergeQueue(pr, action, headSha))
  }

  enableAutoMerge(ref: PullRequestRef, method: MergeMethod, expectedHeadSha: string): Promise<PullRequest> {
    return this.write(ref, 'auto-merge', false, (api, { pr }) => api.prEnableAutoMerge(pr, method, expectedHeadSha))
  }

  disableAutoMerge(ref: PullRequestRef): Promise<PullRequest> {
    return this.write(ref, 'auto-merge', false, (api, { pr }) => api.prDisableAutoMerge(pr))
  }

  updateBranch(ref: PullRequestRef, expectedHeadSha: string): Promise<PullRequest> {
    return this.write(ref, 'update-branch', false, (api, { pr }) => api.prUpdateBranch(pr, expectedHeadSha))
  }

  mergeStack(ref: PullRequestRef, input: { stackNumber: number; method: PrMergeMethod; expectedHeads: PrStackHead[] }): Promise<PrStackMergeResult> {
    return this.write(ref, 'merge', true, (api, { pr }) => api.prMergeStack({ ...pr, ...input }))
  }

  enableStackAutoMerge(ref: PullRequestRef, input: { stackNumber: number; method: PrMergeMethod; expectedHeads: PrStackHead[] }): Promise<PrStackMergeResult> {
    return this.write(ref, 'auto-merge', true, (api, { pr }) => api.prEnableStackAutoMerge({ ...pr, ...input }))
  }

  disableStackAutoMerge(ref: PullRequestRef, stackNumber: number): Promise<PullRequest> {
    return this.write(ref, 'auto-merge', true, (api, { pr }) => api.prDisableStackAutoMerge(pr, stackNumber))
  }

  async revert(ref: PullRequestRef): Promise<PullRequestRef> {
    const opened = await this.write(ref, 'revert', true, (api, { pr }) => api.prRevert(pr))
    return { hostId: ref.hostId, projectPath: ref.projectPath, number: opened.number }
  }

  async approveWorkflowRuns(ref: PullRequestRef, expectedHeadSha: string): Promise<number> {
    const result = await this.write(ref, 'workflows', false, (api, { pr }) => api.prApproveWorkflowRuns(pr, expectedHeadSha))
    return result.approved
  }

  viewedMarksOf = (ref: PullRequestRef): ReadonlyMap<string, boolean> => this.viewedMarks.get(detailKey(ref))?.shown ?? NO_MARKS

  viewedErrorOf = (ref: PullRequestRef): string | null => this.viewedMarks.get(detailKey(ref))?.error ?? null

  markFileViewed(ref: PullRequestRef, path: string, viewed: boolean): void {
    this.host(ref)
    const key = detailKey(ref)
    const marks = this.viewedMarks.get(key) ?? { shown: new Map(), queued: new Map(), timer: null, error: null }
    this.viewedMarks.set(key, marks)
    marks.shown = new Map(marks.shown).set(path, viewed)
    marks.queued.set(path, viewed)
    marks.error = null
    const clear = this.deps.clearTimeoutFn ?? clearTimeout
    if (marks.timer !== null) clear(marks.timer)
    marks.timer = (this.deps.setTimeoutFn ?? setTimeout)(() => void this.sendViewed(ref), VIEWED_WRITE_DELAY_MS)
    this.changes.notify()
  }

  async sendViewed(ref: PullRequestRef): Promise<void> {
    const marks = this.viewedMarks.get(detailKey(ref))
    if (!marks || marks.queued.size === 0) return
    if (marks.timer !== null) (this.deps.clearTimeoutFn ?? clearTimeout)(marks.timer)
    marks.timer = null
    const sent = new Map(marks.queued)
    marks.queued.clear()
    const settle = () => {
      const shown = new Map(marks.shown)
      for (const [path, viewed] of sent) if (shown.get(path) === viewed && !marks.queued.has(path)) shown.delete(path)
      if (shown.size !== marks.shown.size) marks.shown = shown
    }
    try {
      const connection = this.host(ref)
      await connection.api.prSetFilesViewed(await this.deps.directory.prRef(ref, connection), Array.from(sent, ([path, viewed]) => ({ path, viewed })))
    } catch (error) {
      settle()
      marks.error = error instanceof Error ? error.message : 'Could not update the viewed files.'
      this.changes.notify()
      return
    }
    const viewedKey = this.deps.directory.viewedKey(ref)
    await this.deps.directory.viewed.refresh(viewedKey)
    if (this.deps.directory.viewed.stateOf(viewedKey).kind === 'ready') settle()
    this.changes.notify()
  }

  setLifecycle(ref: PullRequestRef, action: PrStateAction, expectedHeadSha: string): Promise<PullRequest> {
    return this.write(ref, 'lifecycle', true, (api, { pr }) => api.prUpdateLifecycle(pr, action, expectedHeadSha))
  }

  async reviewerCandidates(ref: PullRequestRef): Promise<PrReviewerCandidate[]> {
    const connection = this.host(ref)
    return connection.api.prListReviewerCandidates(await this.deps.directory.prRef(ref, connection))
  }

  async requestReviewers(ref: PullRequestRef, logins: string[]): Promise<void> {
    await this.write(ref, 'reviewers', false, (api, { pr }) => api.prRequestReviewers(pr, logins))
  }

  async removeReviewer(ref: PullRequestRef, reviewerId: string, kind?: PrReviewerKind): Promise<void> {
    await this.write(ref, 'reviewers', false, (api, { pr }) => api.prRemoveRequestedReviewer(pr, reviewerId, kind))
  }

  async labelCandidates(ref: PullRequestRef): Promise<PrLabel[]> {
    const connection = this.host(ref)
    return connection.api.prListLabelCandidates(await this.deps.directory.prRef(ref, connection))
  }

  async filterOptions(projects: readonly { hostId: string; projectPath: string }[], field: PrFilterField, query: string): Promise<PrFilterChoice[]> {
    const lists = await Promise.all(projects.map(async (project) => {
      const connection = this.deps.connectionFor(project.hostId)
      if (connection?.state.readiness !== 'ready') return []
      return connection.api.prFilterOptions(this.deps.directory.context(project.projectPath), field, query).catch((): PrFilterChoice[] => [])
    }))
    return mergeFilterChoices(lists)
  }

  setLabels(ref: PullRequestRef, names: string[]): Promise<PullRequest> {
    return this.write(ref, 'labels', true, (api, { pr }) => api.prSetLabels(pr, names))
  }

  update(ref: PullRequestRef, patch: PullRequestUpdate): Promise<PullRequest> {
    return this.write(ref, 'edit', true, (api, { pr }) => api.prUpdate(pr, patch))
  }

  async submitReview(ref: PullRequestRef, input: { verdict: PrReviewVerdict; body: string; headSha: string; baseSha?: string }): Promise<void> {
    const draft = this.deps.drafts.draftOf(ref)
    const submitted = { summary: draft.summary, comments: currentReviewComments(draft, input.headSha) }
    await this.write(ref, 'review', false, async (api, { pr, ctx }) => {
      await api.prSubmitReview(pr, draftReview({ ...input, comments: submitted.comments }), ctx)
      this.deps.drafts.clearSubmitted(ref, submitted)
    })
  }

  async replyToThread(ref: PullRequestRef, threadId: string, body: string): Promise<void> {
    await this.write(ref, 'thread', false, (api, { pr }) => api.prReplyThread(pr, threadId, body.trim()))
  }

  async setThreadResolved(ref: PullRequestRef, threadId: string, resolved: boolean): Promise<void> {
    await this.write(ref, 'thread', false, (api, { pr }) => resolved
      ? api.prResolveThread(pr, threadId)
      : api.prUnresolveThread(pr, threadId))
  }

  async comment(ref: PullRequestRef, body: string): Promise<void> {
    await this.write(ref, 'comment', false, (api, { pr }) => api.prAddIssueComment(pr, body.trim()))
  }

  async deleteComment(ref: PullRequestRef, commentId: string): Promise<void> {
    await this.write(ref, 'comment', false, (api, { pr }) => api.prDeleteIssueComment(pr, commentId))
  }

  async startAgentWork(ref: PullRequestRef, task: PullRequestAgentTask, pr: PullRequest, question = ''): Promise<{ hostId: string; sessionId: string }> {
    if (task === 'ask' && !question.trim()) throw new Error('Write your question first.')
    const { workingDirectory, prompt } = await this.write(ref, 'agent', false, async (api, { pr: prRef, ctx }) => {
      if (task === 'conflicts') {
        const prepared = await api.prPrepareConflictResolution(ctx, ref.number)
        if (!prepared.success || !prepared.review) throw new Error(prepared.error ?? 'The host could not prepare the conflict worktree.')
        const { review } = prepared
        return {
          workingDirectory: worktreeProjectRoot(review.worktreePath),
          prompt: conflictResolutionPrompt({ number: review.number, title: review.title, baseRef: review.baseRef, headRef: prepared.headRef, conflictFiles: prepared.conflictFiles }),
        }
      }
      const target = await api.prOpenReview(prRef)
      const checkout = await api.prPrepareCheckout(ctx, target)
      if (checkout.headSha !== target.headSha) throw new Error('The pull request changed while its checkout was made. Try again.')
      return { workingDirectory: worktreeProjectRoot(checkout.worktreePath), prompt: pullRequestAgentPrompt(task, pr, question) }
    }, { refresh: false, permission: 'host.use' })
    return { hostId: ref.hostId, sessionId: this.deps.startSession(ref.hostId, workingDirectory, prompt) }
  }

  private host(ref: PullRequestRef, permission: Permission = 'host.use'): HostConnection {
    const connection = connectedHost(this.deps.connectionFor(ref.hostId))
    if (!this.deps.may(ref.hostId, permission)) throw new Error('This connection cannot change pull requests.')
    return connection
  }

  private context(ref: PullRequestRef): IpcContext {
    return this.deps.directory.context(ref.projectPath)
  }

  private async write<T>(
    ref: PullRequestRef,
    kind: PullRequestActionKind,
    listChanges: boolean,
    run: (api: HostConnection['api'], target: { pr: PrRef; ctx: IpcContext }) => Promise<T>,
    options: { refresh: boolean; permission?: Permission } = { refresh: true },
  ): Promise<T> {
    const connection = this.host(ref, options.permission ?? 'host.git.write')
    const key = detailKey(ref)
    this.running.set(key, kind)
    this.changes.notify()
    try {
      const pr = await this.deps.directory.prRef(ref, connection)
      if (this.deps.connectionFor(ref.hostId) !== connection) throw new Error('The connection to this host changed. Try again.')
      return await run(connection.api, { pr, ctx: this.context(ref) })
    } finally {
      if (this.running.get(key) === kind) this.running.delete(key)
      this.changes.notify()
      if (options.refresh) {
        if (listChanges) this.deps.directory.lists.invalidate(ref.hostId)
        await this.deps.directory.details.refresh(this.deps.directory.detailKey(ref))
      }
    }
  }
}
