import { untrack } from 'svelte'
import type { PrCommit, PrDiffSlice, PrReviewTarget, ReviewComment, ReviewThread } from '@solus/contracts/providers'
import type { DiffScope, IpcContext, PrCheckoutContext, PrInterdiffResult, PrReviewContext } from '@solus/contracts/types'
import { worktreeProjectRoot } from '@solus/contracts/types'
import { ReviewDrafts } from '../../review/lib/review-drafts.svelte'
import { interdiffReviewThreads } from '../../diff/lib/interdiff-annotations'
import { matchedReviewComments } from './since-review'
import type { HostApi } from '@solus/client-core/host-api'
import { hostKey } from '@solus/client-core/host-key'
import type { FileDiffLoadedFiles, FileDiffMetadata } from '@pierre/diffs'

export class PrReviewState {
  readonly number: number

  pr = $state<PrReviewTarget | null>(null)
  checkout = $state<PrCheckoutContext | null>(null)
  checkoutStatus = $state<'idle' | 'preparing' | 'ready' | 'failed'>('idle')
  checkoutError = $state<string | null>(null)

  diffPatch = $state<string | null>(null)
  diffLoading = $state(false)
  diffError = $state<string | null>(null)
  diffTruncated = $state(false)

  commitScope = $state<PrCommit | null>(null)
  commitDiffPatch = $state<string | null>(null)
  commitDiffLoading = $state(false)
  commitDiffError = $state<string | null>(null)
  commitDiffTruncated = $state(false)

  #threadSource = $state<ReviewThreadSource | null>(null)
  threadsLoadFailed = $state(false)

  interdiff = $state<PrInterdiffResult | null>(null)
  showingSinceReview = $state(false)


  pendingJump = $state<{ path: string; line?: number; side: 'old' | 'new'; epoch: number } | null>(null)

  #drafts = new Map<string, ReviewDrafts>()
  #unavailableDrafts: ReviewDrafts

  #deps: PrReviewDeps
  #interdiffKey = ''
  #diffKey = ''
  #commitDiffKey = ''
  #checkoutPromise: Promise<PrReviewContext> | null = null

  constructor(number: number, deps: PrReviewDeps) {
    this.number = number
    this.#deps = deps
    this.#unavailableDrafts = new ReviewDrafts({
      getApi: deps.getApi,
      getCtx: deps.fallbackCtx,
      key: '',
    })
  }

  get drafts(): ReviewDrafts {
    if (!this.pr) return this.#unavailableDrafts
    const { host, owner, repo, number, headSha, baseSha } = this.pr
    const viewer = this.#deps.draftViewerKey?.()
    const key = JSON.stringify([host, owner, repo, number, headSha, baseSha])
    const lookup = JSON.stringify([viewer, key])
    const cached = this.#drafts.get(lookup)
    if (cached) return cached
    const api = untrack(this.#deps.getApi)
    const context = untrack(this.#deps.fallbackCtx)
    const drafts = new ReviewDrafts({
      getApi: () => api,
      getCtx: () => context,
      key: `pr-${number}`,
      pullRequest: { host, owner, repo, number, headSha, baseSha },
      canWrite: () => this.#deps.draftViewerKey?.() === viewer,
    })
    this.#drafts.set(lookup, drafts)
    return drafts
  }

  get api(): HostApi {
    return this.#deps.getApi()
  }

  get ctx(): IpcContext {
    const checkout = this.checkout
    return checkout
      ? this.#deps.ctxForDirectory(worktreeProjectRoot(checkout.worktreePath))
      : this.#deps.fallbackCtx()
  }

  get sourceContext(): PrReviewContext | null {
    const target = this.pr
    const checkout = this.checkout
    return target && checkout && target.headSha === checkout.headSha && target.baseSha === checkout.baseSha
      ? { ...target, ...checkout }
      : null
  }

  setTarget(target: PrReviewTarget | null): void {
    const changedRevision = untrack(() => {
      const previous = this.pr
      return previous?.host !== target?.host
        || previous?.owner !== target?.owner
        || previous?.repo !== target?.repo
        || previous?.number !== target?.number
        || previous?.baseSha !== target?.baseSha
        || previous?.headSha !== target?.headSha
    })
    this.pr = target
    if (!changedRevision) return
    this.checkout = null
    this.checkoutStatus = 'idle'
    this.checkoutError = null
    this.interdiff = null
    this.showingSinceReview = false
    this.commitScope = null
    this.commitDiffPatch = null
    this.commitDiffError = null
    this.commitDiffTruncated = false
    this.commitDiffLoading = false
    this.#commitDiffKey = ''
  }

  get diffScope(): DiffScope {
    return { kind: 'pr', baseSha: this.pr?.baseSha ?? '' }
  }

  get hasReviewCheckpointNotice(): boolean {
    return this.interdiff?.state === 'changed' || this.interdiff?.state === 'invalid'
  }

  get isSinceReviewMode(): boolean {
    return this.interdiff?.state === 'changed' && this.showingSinceReview
  }

  get sinceReviewThreads(): ReviewThread[] {
    return this.isSinceReviewMode && this.interdiff
      ? interdiffReviewThreads(matchedReviewComments(this.interdiff))
      : []
  }

  get threads(): ReviewThread[] {
    return this.#threadSource?.threads ?? []
  }

  get unresolvedCount(): number {
    return this.threads.filter((thread) => !thread.isResolved).length
  }


  loadThreads(force = false): void {
    this.threadsLoadFailed = false
    const source = this.#deps.threadSource(this.ctx, this.number)
    this.#threadSource = source
    void source
      .loadThreads({ force })
      .catch(() => {
        this.threadsLoadFailed = true
      })
  }

  loadInterdiff(force = false): void {
    const review = this.sourceContext
    if (!review) return
    const key = `${review.number}:${review.baseSha}:${review.headSha}`
    const shouldDefaultMode = key !== this.#interdiffKey || force
    this.#interdiffKey = key
    void this.#deps
      .loadInterdiff(this.ctx, review, force)
      .then((result) => {
        if (`${this.pr?.number}:${this.pr?.baseSha}:${this.pr?.headSha}` !== key) return
        this.interdiff = result
        if (shouldDefaultMode) this.showingSinceReview = result.state === 'changed'
      })
      .catch(() => {
        if (`${this.pr?.number}:${this.pr?.baseSha}:${this.pr?.headSha}` === key) this.interdiff = null
      })
  }

  requestJump(path: string, line?: number | null, side: 'old' | 'new' = 'new'): void {
    this.pendingJump = {
      path,
      line: line ?? undefined,
      side,
      epoch: (this.pendingJump?.epoch ?? 0) + 1,
    }
  }

  loadDiff(force = false): void {
    const target = this.pr
    if (!target) return
    const key = `${target.host}/${target.owner}/${target.repo}:${target.number}:${target.baseSha}:${target.headSha}`
    if (!force && (this.#diffKey === key && (this.diffPatch !== null || this.diffLoading))) return
    this.#diffKey = key
    this.diffPatch = null
    this.diffError = null
    this.diffTruncated = false
    this.diffLoading = true
    void (async () => {
      const patches: string[] = []
      let cursor: string | undefined
      do {
        const request: import('@solus/contracts/providers').PrDiffRequest = {
          repo: { host: target.host, owner: target.owner, repo: target.repo },
          number: target.number,
          baseSha: target.baseSha,
          headSha: target.headSha,
        }
        if (cursor) request.cursor = cursor
        const slice: PrDiffSlice = await this.#deps.loadDiff(request)
        if (`${this.pr?.host}/${this.pr?.owner}/${this.pr?.repo}:${this.pr?.number}:${this.pr?.baseSha}:${this.pr?.headSha}` !== key) return
        if (slice.patch) patches.push(slice.patch)
        this.diffTruncated ||= slice.truncated
        cursor = slice.nextCursor ?? undefined
      } while (cursor)
      if (`${this.pr?.host}/${this.pr?.owner}/${this.pr?.repo}:${this.pr?.number}:${this.pr?.baseSha}:${this.pr?.headSha}` === key) {
        this.diffPatch = patches.join('\n')
      }
    })().catch((error) => {
      if (`${this.pr?.host}/${this.pr?.owner}/${this.pr?.repo}:${this.pr?.number}:${this.pr?.baseSha}:${this.pr?.headSha}` === key) {
        this.diffError = error instanceof Error ? error.message : String(error)
      }
    }).finally(() => {
      if (`${this.pr?.host}/${this.pr?.owner}/${this.pr?.repo}:${this.pr?.number}:${this.pr?.baseSha}:${this.pr?.headSha}` === key) this.diffLoading = false
    })
  }

  viewCommit(commit: PrCommit): void {
    this.commitScope = commit
    this.loadCommitDiff()
  }

  clearCommitScope(): void {
    this.commitScope = null
  }

  loadCommitDiff(force = false): void {
    const target = this.pr
    const commit = this.commitScope
    if (!target || !commit) return
    const key = `${target.host}/${target.owner}/${target.repo}:${target.number}:${commit.sha}`
    if (!force && this.#commitDiffKey === key && (this.commitDiffPatch !== null || this.commitDiffLoading)) return
    this.#commitDiffKey = key
    this.commitDiffPatch = null
    this.commitDiffError = null
    this.commitDiffTruncated = false
    this.commitDiffLoading = true
    const current = () => this.#commitDiffKey === key
    void (async () => {
      const patches: string[] = []
      let cursor: string | undefined
      do {
        const request: import('@solus/contracts/providers').PrDiffRequest = {
          repo: { host: target.host, owner: target.owner, repo: target.repo },
          number: target.number,
          baseSha: target.baseSha,
          headSha: target.headSha,
          commitSha: commit.sha,
        }
        if (cursor) request.cursor = cursor
        const slice: PrDiffSlice = await this.#deps.loadDiff(request)
        if (!current()) return
        if (slice.patch) patches.push(slice.patch)
        this.commitDiffTruncated ||= slice.truncated
        cursor = slice.nextCursor ?? undefined
      } while (cursor)
      if (current()) this.commitDiffPatch = patches.join('\n')
    })().catch((error) => {
      if (current()) this.commitDiffError = error instanceof Error ? error.message : String(error)
    }).finally(() => {
      if (current()) this.commitDiffLoading = false
    })
  }

  ensureCheckout(): Promise<PrReviewContext> {
    const target = this.pr
    if (!target) return Promise.reject(new Error('The pull request is not ready.'))
    const ready = this.sourceContext
    if (ready) return Promise.resolve(ready)
    if (this.#checkoutPromise) return this.#checkoutPromise
    this.checkoutStatus = 'preparing'
    this.checkoutError = null
    const headSha = target.headSha
    const baseSha = target.baseSha
    const promise = this.#deps.prepareCheckout(this.#deps.fallbackCtx(), target)
      .then((checkout) => {
        if (this.pr?.headSha !== headSha || this.pr?.baseSha !== baseSha || checkout.headSha !== headSha || checkout.baseSha !== baseSha) {
          throw new Error('The pull request changed while its checkout was being prepared.')
        }
        this.checkout = checkout
        this.checkoutStatus = 'ready'
        return { ...target, ...checkout }
      })
      .catch((error) => {
        this.checkoutStatus = 'failed'
        this.checkoutError = error instanceof Error ? error.message : String(error)
        throw error
      })
      .finally(() => {
        if (this.#checkoutPromise === promise) this.#checkoutPromise = null
      })
    this.#checkoutPromise = promise
    return promise
  }

  loadDiffFiles = async (fileDiff: FileDiffMetadata): Promise<FileDiffLoadedFiles> => {
    const target = this.pr
    if (!target) throw new Error('The pull request is not ready.')
    const result = await this.api.prGetDiffFileContents({
      repo: { host: target.host, owner: target.owner, repo: target.repo },
      number: target.number,
      baseSha: target.baseSha,
      headSha: target.headSha,
      oldPath: fileDiff.prevName ?? fileDiff.name,
      newPath: fileDiff.name,
      changeType: fileDiff.type,
    })
    if (this.pr?.headSha !== target.headSha) {
      throw new Error('The pull request changed while file contents were loading.')
    }
    const oldFile = {
      name: fileDiff.prevName ?? fileDiff.name,
      contents: result.oldContents,
      cacheKey: `${target.baseSha}:${fileDiff.prevName ?? fileDiff.name}`,
    }
    const newFile = {
      name: fileDiff.name,
      contents: result.newContents,
      cacheKey: `${target.headSha}:${fileDiff.name}`,
    }
    return { oldFile: fileDiff.type === 'rename-pure' ? null : oldFile, newFile }
  }

  loadCommitDiffFiles = async (fileDiff: FileDiffMetadata): Promise<FileDiffLoadedFiles> => {
    const target = this.pr
    const commit = this.commitScope
    if (!target || !commit) throw new Error('The pull request is not ready.')
    const result = await this.api.prGetDiffFileContents({
      repo: { host: target.host, owner: target.owner, repo: target.repo },
      number: target.number,
      baseSha: target.baseSha,
      headSha: target.headSha,
      commitSha: commit.sha,
      oldPath: fileDiff.prevName ?? fileDiff.name,
      newPath: fileDiff.name,
      changeType: fileDiff.type,
    })
    const oldFile = {
      name: fileDiff.prevName ?? fileDiff.name,
      contents: result.oldContents,
      cacheKey: `${commit.sha}^:${fileDiff.prevName ?? fileDiff.name}`,
    }
    const newFile = {
      name: fileDiff.name,
      contents: result.newContents,
      cacheKey: `${commit.sha}:${fileDiff.name}`,
    }
    return { oldFile: fileDiff.type === 'rename-pure' ? null : oldFile, newFile }
  }


  replyToThread(threadId: string, body: string): Promise<ReviewComment> {
    return this.#deps.replyThread(this.ctx, this.number, threadId, body)
  }

  resolveThread(threadId: string, resolved: boolean): Promise<void> {
    return this.#deps.resolveThread(this.ctx, this.number, threadId, resolved)
  }
}

export interface ReviewThreadSource {
  readonly threads?: ReviewThread[]
  loadThreads(opts: { force?: boolean }): Promise<ReviewThread[]>
}

export interface PrReviewDeps {
  getApi: () => HostApi
  fallbackCtx: () => IpcContext
  draftViewerKey?: () => string
  ctxForDirectory: (path: string) => IpcContext
  threadSource: (ctx: IpcContext, number: number) => ReviewThreadSource
  loadDiff: (request: import('@solus/contracts/providers').PrDiffRequest) => Promise<PrDiffSlice>
  prepareCheckout: (ctx: IpcContext, target: PrReviewTarget) => Promise<PrCheckoutContext>
  loadInterdiff: (ctx: IpcContext, pr: PrReviewContext, force: boolean) => Promise<PrInterdiffResult>
  diffStats: (ctx: IpcContext, scope: DiffScope) => Promise<number>
  replyThread: (ctx: IpcContext, number: number, threadId: string, body: string) => Promise<ReviewComment>
  resolveThread: (ctx: IpcContext, number: number, threadId: string, resolved: boolean) => Promise<void>
}



const states = new Map<string, PrReviewState>()

export function prReviewState(serverId: string, projectScope: string, number: number, deps: PrReviewDeps): PrReviewState {
  const key = hostKey(serverId, `${projectScope}::${number}`)
  const existing = states.get(key)
  if (existing) return existing
  const created = new PrReviewState(number, deps)
  states.set(key, created)
  return created
}

export function existingPrReviewState(serverId: string, projectScope: string, number: number): PrReviewState | undefined {
  return states.get(hostKey(serverId, `${projectScope}::${number}`))
}
