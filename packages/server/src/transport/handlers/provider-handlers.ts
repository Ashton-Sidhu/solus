import { queueAction } from '@solus/contracts/pull-request-merge'
import { z } from 'zod'
import { changePrReaction } from '../../providers/github/pr-social'
import { createLogger } from '../../logger'
import type { SessionRuntime } from '../../execution/session-runtime'
import { getProvider, providerForRepo } from '../../providers/registry'
import { ConnectCancelledError } from '../../providers/github/auth'
import { GitHubRateLimitedError } from '../../providers/github/rate-limit'
import { githubCredentials } from '../../providers/github/credentials'
import { computeGitState, resolveRepoRoot } from '../../git/git-helpers'
import { repoRootOrScope } from '../../git/ctx-paths'
import type { CheckoutService } from '../../git/checkout-service'
import { computePrInterdiff } from '../../git/interdiff'
import { runAsync } from '../../git/exec'
import { writeReviewCheckpoint } from '../../review/checkpoints'
import { readPrGuidePatch, readPrGuideFileContents } from '../../review/pr-guide-diff'
import { PlaneDisabledError } from '../../host/roles'
import { readPrGuideMetadata, requestPrGuides, scheduleGuideWarming } from '../../review/guide-warmer'
import type { ReviewGuideJobs } from '../../review/guide-jobs'
import type { PrPageRequest, Provider } from '../../providers/types'
import type { PrFilter, PrListPage, PrProjectCursor, PrProjectListing, PrReviewTarget, PrStackMergeRequest, PrStackMergeResult, DraftReview, PullRequest as PullRequestDetail, PullRequestUpdate, PrRef, RepoRef } from '@solus/contracts/providers'
import { projectScopeOf, type GithubDelegatedCredential, type IpcContext, type PrCheckoutContext, type PrConflictResolutionResult, type PrMergeResult } from '@solus/contracts/types'
import { LOCAL_DEVICE_LABEL, type HandlerCtx, type SolusServer } from '../server'
import { recordScopeOf, type Principal } from '../../admission/principal'
import { attributionOf } from '../../admission/actor'
import { attachReviewAttention } from './review-attention'
import type { AgentDispatcher } from '../../execution/agents/agent-runner'
import type { HostEventPublisher } from '../events/host-event-publisher'
import { linkSessionPullRequest } from '../../data/sessions/session-pull-requests'
import { assertMayChangePullRequest } from '../../prs/pr-access'
import type { ResourceAccess } from '../../admission/access-policy'
import { completeTasksForMergedPullRequest } from '../../data/tasks/done-on-merge'
import { buildPrReviewTarget } from '../../providers/pr-review-target'
import { emitPullRequestTasksChanged } from '../../data/tasks/task-links'
import { prIndex, repoKeyOf, type PriorityReads } from '../../prs/pr-index'
import { duringOwnWrite } from '../../prs/pull-request-events'
import { noRemoteError, PrUnavailableError, pushHeadFor, repoForScope, type CodeHost } from '../../prs/code-host'
import { createGithubMediaUrl } from '../../providers/github/media'
import { invalidateAgentPullRequestReads } from '../../providers/github/agent-pull-requests'
import type { PullRequest } from '../../prs/pull-request'
import type { PrSync, SyncInterest } from '../../prs/pr-sync'

const log = createLogger('main', 'provider-handlers')
const checkoutRequests = new Map<string, Promise<PrCheckoutContext>>()
const PROJECT_LIST_CONCURRENCY = 6
const FILTER_CHOICE_LIMIT = 50
const MAX_VIEWED_FILE_CHANGES = 3000

async function providerForContext(ctx: IpcContext): Promise<Provider | null> {
  const cwd = projectScopeOf(ctx.session)
  if (cwd) {
    const repo = await repoForScope(cwd)
    if (repo) {
      const provider = providerForRepo(repo)
      if (provider) return provider
    }
  }
  return getProvider('github') ?? null
}

export function reviewTargetForRepo(repo: RepoRef): CodeHost {
  const provider = providerForRepo(repo)
  if (!provider) throw new PrUnavailableError('unsupported-host', `PR review isn't supported for ${repo.host} yet.`)
  return { repo, provider }
}

const repoRefSchema = z.object({
  host: z.string().min(1).max(253).regex(/^[^/\s]+$/),
  owner: z.string().min(1).max(100).regex(/^[^/\s]+$/),
  repo: z.string().min(1).max(100).regex(/^[^/\s]+$/),
})
const listRevisionsSchema = z.array(z.object({
  number: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  headSha: z.string().min(1).max(64),
  baseSha: z.string().min(1).max(64),
})).max(100)
const prRefSchema = z.object({
  repo: repoRefSchema,
  number: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
})

function repositoryTarget(repo: RepoRef): CodeHost {
  return reviewTargetForRepo(repoRefSchema.parse(repo))
}

interface PullRequestTarget extends CodeHost {
  number: number
}

export function reviewTargetForPr(ref: PrRef): PullRequestTarget {
  const { repo, number } = prRefSchema.parse(ref)
  return { ...reviewTargetForRepo(repo), number }
}

export async function reviewTargetFor(ctx: IpcContext): Promise<CodeHost> {
  const cwd = projectScopeOf(ctx.session)
  const repo = cwd ? await repoForScope(cwd) : null
  if (!repo) throw await noRemoteError(cwd)
  return reviewTargetForRepo(repo)
}


interface PullRequestCaller {
  principal: Principal
  resources: ResourceAccess
}

export async function writePullRequest<T>(
  caller: PullRequestCaller,
  ref: PrRef,
  write: (target: { repo: RepoRef; provider: Provider; pullRequest: PullRequest }) => Promise<T>,
): Promise<T> {
  const { repo, provider, number } = reviewTargetForPr(ref)
  await assertMayChangePullRequest(caller, repoKeyOf(repo), number)
  const pullRequest = prIndex.pullRequest(repo, provider, number)
  const result = await duringOwnWrite(repo, number, () => write({ repo, provider, pullRequest })).finally(() => invalidateAgentPullRequestReads(repo))
  prIndex.invalidate(repo)
  return result
}

export async function openPrReview(ref: PrRef): Promise<PrReviewTarget> {
  const { repo, provider, number } = reviewTargetForPr(ref)
  const pullRequest = prIndex.pullRequest(repo, provider, number)
  const known = pullRequest.lastRead()
  if (known) void provider.review.getPullRequestDiffBase(repo, known).catch(() => {})
  const detail = await pullRequest.read()
  const baseSha = await provider.review.getPullRequestDiffBase(repo, detail)
  const target = buildPrReviewTarget(repo, detail, baseSha)
  log.info('pr_review_opened_host_only', { host: repo.host, owner: repo.owner, repo: repo.repo, prNumber: number, headSha: detail.headSha })
  return target
}

export async function preparePrCheckout(ctx: IpcContext, target: PrReviewTarget, checkouts: CheckoutService): Promise<PrCheckoutContext> {
  const { repo, provider } = await reviewTargetFor(ctx)
  if (repo.host !== target.host || repo.owner !== target.owner || repo.repo !== target.repo) {
    throw new Error('The pull request does not belong to this project.')
  }
  const key = `${repo.host}/${repo.owner}/${repo.repo}:${target.number}:${target.baseSha}:${target.headSha}`
  const existing = checkoutRequests.get(key)
  if (existing) return existing
  log.info('pr_checkout_requested', { host: repo.host, owner: repo.owner, repo: repo.repo, prNumber: target.number, headSha: target.headSha })
  const operation = (async (): Promise<PrCheckoutContext> => {
    const detail = await prIndex.pullRequest(repo, provider, target.number).readFresh()
    if (detail.headSha !== target.headSha) {
      throw new Error('This pull request changed. Refresh it before preparing a checkout.')
    }
    const repoRoot = await repoRootOrScope(ctx)
    const checkout = await checkouts.preparePullRequest(repoRoot, target.number, detail.baseRef, {
      headRef: detail.headRef,
      isFork: detail.headRepo.isFork,
      diffBaseSha: target.baseSha,
    })
    if (checkout.headSha !== target.headSha || checkout.baseSha !== target.baseSha) {
      throw new Error('The prepared checkout does not match the pull request revision. Refresh it and try again.')
    }
    log.info(checkout.reused ? 'pr_checkout_reused' : 'pr_checkout_created', { host: repo.host, owner: repo.owner, repo: repo.repo, prNumber: target.number, headSha: checkout.headSha, worktreePath: checkout.worktreePath })
    return checkout
  })().catch((error) => {
    log.warn('pr_checkout_failed', { host: repo.host, owner: repo.owner, repo: repo.repo, prNumber: target.number, headSha: target.headSha, error: error instanceof Error ? error.message : String(error) })
    throw error
  }).finally(() => {
    if (checkoutRequests.get(key) === operation) checkoutRequests.delete(key)
  })
  checkoutRequests.set(key, operation)
  return operation
}

export { prepareReviewGuidePrContext } from '../../review/pr-guide-context'

async function priorityPullRequests(repo: RepoRef, reads: PriorityReads): Promise<PullRequestDetail[]> {
  const settled = await Promise.allSettled([
    reads.authored.then((page) => page.items),
    ...(reads.needsReview ? [reads.needsReview] : []),
  ])
  return settled.flatMap((read) => {
    if (read.status === 'fulfilled') return read.value
    log.warn('pr_priority_read_failed', {
      host: repo.host,
      owner: repo.owner,
      repo: repo.repo,
      error: read.reason instanceof Error ? read.reason.message : String(read.reason),
    })
    return []
  })
}

type BatchedPage = { page: Promise<PrListPage>; viewer: string } | GitHubRateLimitedError

async function batchedPages(
  targets: ReadonlyArray<CodeHost | undefined>,
  filter: PrFilter | undefined,
  cursorOf: (index: number) => PrProjectCursor | undefined,
): Promise<Map<string, BatchedPage>> {
  const found = new Map<string, BatchedPage>()
  if (filter?.head) return found
  const groups = new Map<string, { provider: Provider; requests: PrPageRequest[] }>()
  targets.forEach((target, index) => {
    if (!target) return
    const key = `${target.provider.id}:${target.repo.host}:${target.provider.review.accountKey(target.repo)}`
    const group = groups.get(key) ?? { provider: target.provider, requests: [] }
    const after = cursorOf(index)
    group.requests.push({ repo: target.repo, page: after?.page ?? 1, cursor: after?.cursor ?? null })
    groups.set(key, group)
  })
  await Promise.all([...groups.values()].map(async ({ provider, requests }) => {
    try {
      const { viewer, pages } = await provider.review.preparePullRequestList(requests, filter)
      for (const [key, page] of await prIndex.listPages(provider, requests, viewer, filter, pages)) {
        found.set(key, { page, viewer })
      }
    } catch (error) {
      // A missing batch normally falls back to individual reads. Never fan out after a rate limit.
      if (error instanceof GitHubRateLimitedError) {
        for (const { repo } of requests) found.set(repoKeyOf(repo), error)
      }
    }
  }))
  return found
}

function listProjectCtx(ctx: IpcContext, projectRoot: string): IpcContext {
  return { ...ctx, session: { ...ctx.session, projectPath: projectRoot, workingDirectory: projectRoot, gitContext: null } }
}

async function inPool(count: number, limit: number, run: (index: number) => Promise<void>): Promise<void> {
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < count) await run(next++)
  }
  await Promise.all(Array.from({ length: Math.min(limit, count) }, worker))
}

function rowsBeyondPage(items: PullRequestDetail[], priority: PullRequestDetail[]): PullRequestDetail[] {
  const held = new Set(items.map((item) => item.number))
  const rows: PullRequestDetail[] = []
  for (const pullRequest of priority) {
    if (held.has(pullRequest.number)) continue
    held.add(pullRequest.number)
    rows.push(pullRequest)
  }
  return rows
}


async function persistReviewCheckpoint(
  ctx: IpcContext,
  repo: RepoRef,
  provider: Provider,
  number: number,
  review: DraftReview,
): Promise<void> {
  const own = await reviewTargetFor(ctx).catch(() => null)
  if (!own || repoKeyOf(own.repo).toLowerCase() !== repoKeyOf(repo).toLowerCase()) return
  const repoRoot = await repoRootOrScope(ctx)
  let checkpointBase = review.baseSha ?? null
  if (!checkpointBase) {
    try {
      const detail = await prIndex.pullRequest(repo, provider, number).read()
      await runAsync('git', ['fetch', 'origin', detail.baseRef], repoRoot)
      await runAsync('git', ['fetch', 'origin', `pull/${number}/head`], repoRoot)
      checkpointBase = await runAsync('git', ['merge-base', review.commitId, detail.baseSha], repoRoot)
    } catch {
      log.warn('review_checkpoint_merge_base_unresolved', { prNumber: number })
      return
    }
  }
  const saved = await writeReviewCheckpoint(repoRoot, {
    prNumber: number,
    headSha: review.commitId,
    base: checkpointBase,
    reviewedAt: new Date().toISOString(),
  })
  if (!saved) log.warn('review_checkpoint_save_failed', { prNumber: number })
}

export interface ProviderHandlerDeps {
  checkouts: CheckoutService
  isWorktreeInUse: (path: string) => boolean
  isSessionBusy: (sessionId: string) => boolean
  dispatcher: AgentDispatcher & Pick<SessionRuntime, 'seatForTurn'>
  events: HostEventPublisher
  prSync: PrSync
  guides: ReviewGuideJobs
  resources: ResourceAccess
}

export function registerProviderHandlers(server: SolusServer, deps: ProviderHandlerDeps): void {
  const { checkouts } = deps
  server.register('providerStatus', async (args) => {
    const [ctx] = args
    const provider = await providerForContext(ctx)
    if (!provider) return { connected: false }
    return provider.auth.status()
  })

  server.register('providerConnect', async (args, handlerCtx) => {
    const [ctx] = args
    const provider = await providerForContext(ctx)
    if (!provider) throw new Error('No git provider is available for this repository.')
    try {
      return await provider.auth.connect((prompt) => {
        if (handlerCtx.clientId) deps.events.publish(handlerCtx.clientId, 'provider.deviceCodeReceived', prompt)
      })
    } catch (err) {
      if (err instanceof ConnectCancelledError) throw err
      const message = err instanceof Error ? err.message : String(err)
      log.error('provider_connect_failed', { error: message })
      throw err
    }
  })

  server.register('providerCancelConnect', async (args) => {
    const [ctx] = args
    const provider = await providerForContext(ctx)
    provider?.auth.cancelConnect()
  })

  server.register('providerDisconnect', async (args) => {
    const [ctx] = args
    const provider = await providerForContext(ctx)
    await provider?.auth.disconnect()
  })

  server.register('githubExportCredential', async (_args, ctx): Promise<GithubDelegatedCredential> => {
    if (ctx.deviceLabel !== LOCAL_DEVICE_LABEL) {
      throw new Error('Only this device can export its GitHub credential.')
    }

    const token = await githubCredentials().accountToken()
    if (!token) throw new Error('Connect GitHub on this device first.')

    const login = token.login ?? await getProvider('github')?.review.getViewer()
    if (!login) throw new Error('Connect GitHub on this device first.')

    log.info('github_credential_exported')
    return { accessToken: token.accessToken, login }
  })

  server.register('providerViewer', async (args) => {
    const [ctx] = args
    const provider = await providerForContext(ctx)
    if (!provider) throw new Error('No git provider is available for this repository.')
    return provider.review.getViewerProfile()
  })

  server.register('providerRepositories', async (args) => {
    const [providerId] = args
    const provider = getProvider(providerId)
    if (!provider) throw new Error(`No ${providerId} provider is available on this host.`)
    return provider.review.listRepositories()
  })


  async function listPullRequests(
    ctx: IpcContext,
    filter: PrFilter | undefined,
    page: number,
    cursor: string | null,
    handlerCtx: HandlerCtx,
    options: {
      target?: CodeHost
      batched?: BatchedPage
    } = {},
  ): Promise<PrListPage> {
    const { repo, provider } = options.target ?? await reviewTargetFor(ctx)
    if (options.batched instanceof GitHubRateLimitedError) throw options.batched
    const viewer = options.batched?.viewer ?? await provider.review.getViewer(repo)
    const page1 = await (options.batched?.page ?? prIndex.list(repo, provider, viewer, filter, page, cursor))
    const result: PrListPage = { ...page1, items: attachReviewAttention(page1.items, viewer) }
    const cwd = projectScopeOf(ctx.session)
    const sessionId = ctx.session.agentSessionId
    const branch = ctx.session.gitContext?.branch
    const sessionPullRequest = branch
      ? result.items.find((pullRequest) => pullRequest.headRef === branch)
      : undefined
    const isolatedCheckout = !!ctx.session.gitContext?.worktreePath
    if (sessionId && sessionPullRequest && isolatedCheckout) {
      await linkSessionPullRequest(sessionId, {
        url: sessionPullRequest.url,
        title: sessionPullRequest.title,
        source: 'branch',
        by: { kind: 'system' },
      }).catch((error) => {
        log.warn('session_pr_link_failed', {
          sessionId,
          error: error instanceof Error ? error.message : String(error),
        })
      })
    }
    if (cwd) void resolveRepoRoot(cwd).then((repoRoot) => {
      if (!repoRoot) return
      const isOpenPage = (!filter?.state || filter.state === 'open') && !filter?.author
      if (!isOpenPage || page !== 1 || result.hasMore) return
      scheduleGuideWarming({
        dispatcher: deps.dispatcher,
        seatFor: (agent) => deps.dispatcher.seatForTurn(handlerCtx.actor, agent),
        checkouts,
        ctx,
        repoRoot,
        repo,
        provider,
        openPullRequests: result.items,
        isWorktreeInUse: deps.isWorktreeInUse,
        guides: deps.guides,
      })
    }).catch((err) => log.warn('guide_warming_trigger_failed', { error: err instanceof Error ? err.message : String(err) }))
    return result
  }

  server.register('prList', async (args, handlerCtx) => {
    const [ctx, filter, page = 1, cursor] = args
    if (page !== 1 || cursor) return listPullRequests(ctx, filter, page, cursor ?? null, handlerCtx)
    const target = await reviewTargetFor(ctx)
    const pages = await batchedPages([target], filter, () => undefined)
    return listPullRequests(ctx, filter, page, null, handlerCtx, {
      target,
      batched: pages.get(repoKeyOf(target.repo)),
    })
  })

  async function publishPriorityRows(
    targets: ReadonlyArray<CodeHost | undefined>,
    batched: Map<string, BatchedPage>,
    filter: PrFilter | undefined,
  ): Promise<void> {
    const state = filter?.state ?? 'open'
    const groups = new Map<string, { provider: Provider; viewer: string; repos: Map<string, RepoRef> }>()
    for (const target of targets) {
      if (!target) continue
      const repoKey = repoKeyOf(target.repo)
      const listing = batched.get(repoKey)
      if (!listing || listing instanceof GitHubRateLimitedError) continue
      const { viewer } = listing
      const key = `${target.provider.id}:${target.repo.host}:${viewer}`
      const group = groups.get(key) ?? { provider: target.provider, viewer, repos: new Map<string, RepoRef>() }
      group.repos.set(repoKey, target.repo)
      groups.set(key, group)
    }
    await Promise.all([...groups.values()].map(async ({ provider, viewer, repos }) => {
      const reads = prIndex.listPriority(provider, [...repos.values()], viewer, state)
      await Promise.all([...repos].map(async ([repoKey, repo]) => {
        const rows = await priorityPullRequests(repo, reads.get(repoKey)!)
        const listing = batched.get(repoKey)
        if (!listing || listing instanceof GitHubRateLimitedError) return
        const page = await listing.page.catch(() => null)
        const pullRequests = attachReviewAttention(rowsBeyondPage(page?.items ?? [], rows), viewer)
        if (pullRequests.length === 0) return
        await deps.events.broadcast('pr.changed', { repo: repoKey.toLowerCase(), pullRequests, missing: [], checks: [] })
      }))
    }))
  }

  server.register('prListProjects', async (args, handlerCtx) => {
    const [ctx, projectRoots, filter, cursorList] = args
    const after = cursorList ?? []
    const cursors = new Map(after.map((entry) => [entry.projectRoot, entry]))
    const listings: PrProjectListing[] = []
    const targets: Array<CodeHost | undefined> = []
    const projectCtxOf = (projectRoot: string) => listProjectCtx(ctx, projectRoot)

    await inPool(projectRoots.length, PROJECT_LIST_CONCURRENCY, async (index) => {
      try {
        targets[index] = await reviewTargetFor(projectCtxOf(projectRoots[index]))
      } catch (error) {
        const projectRoot = projectRoots[index]
        listings[index] = error instanceof PrUnavailableError
          ? { projectRoot, unavailable: error.reason }
          : { projectRoot, error: error instanceof Error ? error.message : String(error) }
      }
    })
    const batched = await batchedPages(targets, filter, (index) => cursors.get(projectRoots[index]))
    await inPool(projectRoots.length, PROJECT_LIST_CONCURRENCY, async (index) => {
      const projectRoot = projectRoots[index]
      const target = targets[index]
      if (!target) return
      try {
        listings[index] = {
          projectRoot,
          page: await listPullRequests(projectCtxOf(projectRoot), filter, cursors.get(projectRoot)?.page ?? 1, cursors.get(projectRoot)?.cursor ?? null, handlerCtx, {
            target,
            batched: batched.get(repoKeyOf(target.repo)),
          }),
        }
      } catch (error) {
        listings[index] = error instanceof PrUnavailableError
          ? { projectRoot, unavailable: error.reason }
          : { projectRoot, error: error instanceof Error ? error.message : String(error) }
      }
    })
    if (after.length === 0 && !filter?.query?.trim() && !filter?.author && !filter?.head) {
      const incomplete = targets.filter((_, index) => {
        const listing = listings[index]
        return listing && 'page' in listing && listing.page.hasMore
      })
      if (incomplete.length === 0) return listings
      setTimeout(() => {
        publishPriorityRows(incomplete, batched, filter).catch((error) => {
          log.warn('pr_priority_publish_failed', { error: error instanceof Error ? error.message : String(error) })
        })
      }, 0)
    }
    return listings
  })

  server.register('prListStats', ([repo, revisions]) => {
    const target = repositoryTarget(repo)
    return target.provider.review.listPullRequestStats(target.repo, listRevisionsSchema.parse(revisions))
  })

  server.register('prSetInterest', async (args, handlerCtx) => {
    const [repo, interests, ctx] = args
    const host = repositoryTarget(repo)
    const ownerId = `${clientKey(handlerCtx)}#${ctx ? projectScopeOf(ctx.session) : repoKeyOf(host.repo).toLowerCase()}`
    const checkout = ctx ? ctx.session.gitContext?.worktreePath || ctx.session.workingDirectory : null
    const resolved = (await Promise.all(interests.map(async (interest): Promise<SyncInterest | null> => {
      if (interest.kind !== 'branch') return interest
      if (!checkout) return null
      const head = await pushHeadFor(host, checkout, interest.head)
      return head ? { kind: 'head', head } : null
    }))).filter((interest): interest is SyncInterest => interest !== null)
    return deps.prSync.setInterest(ownerId, host, resolved)
  })

  server.register('prGuideMetadata', async (args) => {
    const [ctx, request] = args
    const { repo } = await reviewTargetFor(ctx)
    return readPrGuideMetadata(repo, request)
  })

  server.register('prOpenReview', async ([ref]) => openPrReview(ref))

  server.register('prRepository', async ([ctx]) => (await reviewTargetFor(ctx)).repo)

  server.register('prGetDiff', async ([request]) => {
    const { repo, provider } = reviewTargetForPr(request)
    if (request.guide) {
      if (!server.servesExecution()) throw new PlaneDisabledError('prGetDiff', 'execution')
      return readPrGuidePatch(repo, request)
    }
    const detail = await prIndex.pullRequest(repo, provider, request.number).read()
    return provider.review.getPullRequestDiff(repo, detail, request)
  })

  server.register('prGetDiffFileContents', async ([request]) => {
    const { repo, provider } = reviewTargetForPr(request)
    if (request.guide) {
      if (!server.servesExecution()) throw new PlaneDisabledError('prGetDiffFileContents', 'execution')
      return readPrGuideFileContents(repo, request)
    }
    const detail = await prIndex.pullRequest(repo, provider, request.number).read()
    return provider.review.getPullRequestDiffFileContents(repo, detail, request)
  })

  server.register('prPrepareCheckout', async (args) => {
    const [ctx, target] = args
    return preparePrCheckout(ctx, target, checkouts)
  })

  server.register('prMerge', async (args, handlerCtx): Promise<PrMergeResult> => {
    const [ref, method, expectedHeadSha] = args
    const { number } = ref
    return writePullRequest({ principal: handlerCtx.principal, resources: deps.resources }, ref, async ({ repo, provider, pullRequest }) => {
      const detail = await pullRequest.readFresh()
      if (detail.headSha !== expectedHeadSha) {
        throw new Error('This pull request changed. Refresh it before merging.')
      }
      if (detail.mergeQueue?.required || detail.mergeQueue?.entry) throw new Error('Open this pull request to manage its merge queue.')
      if (!detail.viewerPermissions.actions.includes('merge')) throw new Error('You do not have permission to merge this pull request.')
      if (!detail.capabilities.mergeMethods.includes(method)) throw new Error(`The repository does not allow ${method} merges.`)
      const result = await provider.review.mergePullRequest(repo, number, method, expectedHeadSha)
      if (!result.merged) return result
      const detailAfterMerge = await pullRequest.readFresh()
      await completeTasksForMergedPullRequest(recordScopeOf(handlerCtx.principal), repoKeyOf(repo).toLowerCase(), number, {
        mergedAt: detailAfterMerge.updatedAt,
        isSessionBusy: deps.isSessionBusy,
      })
      await deps.prSync.apply({ repo, provider }, detailAfterMerge)
      return { ...result, detail: detailAfterMerge }
    })
  })

  server.register('prPrepareConflictResolution', async (args): Promise<PrConflictResolutionResult> => {
    const [ctx, number] = args
    try {
      const { repo, provider } = await reviewTargetFor(ctx)
      const detail = await prIndex.pullRequest(repo, provider, number).readFresh()
      if (detail.headRepo.isFork) {
        return { success: false, error: 'This pull request comes from a fork. Resolve conflicts on the contributor branch.' }
      }

      const repoRoot = await repoRootOrScope(ctx)
      const worktree = await checkouts.preparePullRequest(repoRoot, number, detail.baseRef, {
        headRef: detail.headRef,
        isFork: detail.headRepo.isFork,
      })
      let state = await computeGitState(worktree.worktreePath)
      const hasActiveMerge = state?.uncommittedChanges.mergeInProgress
        || state?.uncommittedChanges.files.some((file) => file.conflicted)

      if (!hasActiveMerge) {
        await runAsync('git', ['fetch', 'origin', detail.baseRef], worktree.worktreePath)
        let mergeError = ''
        await runAsync(
          'git',
          ['merge', '--no-commit', '--no-ff', `origin/${detail.baseRef}`],
          worktree.worktreePath,
        ).catch((err) => {
          mergeError = err?.message ?? String(err)
        })
        state = await computeGitState(worktree.worktreePath)
        const mergeStarted = state?.uncommittedChanges.mergeInProgress
          || state?.uncommittedChanges.files.some((file) => file.conflicted)
        if (!mergeStarted) {
          return {
            success: false,
            error: mergeError || 'The pull request no longer has conflicts with its base branch.',
          }
        }
      }

      return {
        success: true,
        review: {
          host: repo.host,
          owner: repo.owner,
          repo: repo.repo,
          number,
          title: detail.title,
          baseRef: detail.baseRef,
          headRef: detail.headRef,
          headSha: worktree.headSha,
          baseSha: worktree.baseSha,
          headRepo: detail.headRepo,
          worktreePath: worktree.worktreePath,
          branch: worktree.branch,
        },
        conflictFiles: state?.uncommittedChanges.files.filter((file) => file.conflicted).map((file) => file.path) ?? [],
        headRef: detail.headRef,
      }
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  server.register('prRefresh', async ([repo]) => {
    deps.prSync.refresh(repositoryTarget(repo))
  })

  server.register('prGetDetail', async (args, handlerCtx) => {
    const [ref] = args
    const { repo, provider, number } = reviewTargetForPr(ref)
    const pullRequest = prIndex.pullRequest(repo, provider, number)
    const remembered = pullRequest.lastRead()
    const detail = await pullRequest.read()
    if (detail !== remembered) await emitPullRequestTasksChanged(recordScopeOf(handlerCtx.principal), repoKeyOf(repo), number)
    return detail
  })

  server.register('prUpdate', async (args, handlerCtx) => {
    const [ref, patch, sessionId] = args
    const { number } = ref
    const title = patch.title?.trim()
    if (patch.title !== undefined && !title) throw new Error('A pull request title cannot be empty.')
    const updates: PullRequestUpdate = {}
    if (title !== undefined) updates.title = title
    if (patch.body !== undefined) updates.body = patch.body
    const updated = await writePullRequest({ principal: handlerCtx.principal, resources: deps.resources }, ref, async ({ repo, provider }) => {
      const detail = await provider.review.updatePullRequest(repo, number, updates)
      await deps.prSync.apply({ repo, provider }, detail)
      return detail
    })
    if (sessionId) {
      await linkSessionPullRequest(sessionId, {
        url: updated.url,
        title: updated.title,
        source: 'manual',
        preserveDismissal: true,
        by: attributionOf(handlerCtx.actor),
      }).catch((error) => {
        log.warn('session_pr_link_failed', {
          sessionId,
          number,
          error: error instanceof Error ? error.message : String(error),
        })
      })
    }
    return updated
  })

  server.register('prReact', async ([ref, targetId, content, add], handlerCtx) => {
    const { repo, number } = reviewTargetForPr(ref)
    await assertMayChangePullRequest({ principal: handlerCtx.principal, resources: deps.resources }, repoKeyOf(repo), number)
    const reactions = await changePrReaction(repo, number, targetId, content, add)
    prIndex.invalidate(repo)
    return reactions
  })
  server.register('prGetOverview', async (args) => {
    const [ref, options] = args
    const { repo, provider, number } = reviewTargetForPr(ref)
    return prIndex.pullRequest(repo, provider, number).overview(options)
  })

  server.register('prListThreads', async (args) => {
    const [ref] = args
    const { repo, provider, number } = reviewTargetForPr(ref)
    return prIndex.pullRequest(repo, provider, number).threads()
  })

  server.register('prListComments', async (args) => {
    const [ref] = args
    const { repo, provider, number } = reviewTargetForPr(ref)
    return prIndex.pullRequest(repo, provider, number).comments()
  })

  server.register('prListCommits', async (args) => {
    const [ref] = args
    const { repo, provider, number } = reviewTargetForPr(ref)
    return prIndex.pullRequest(repo, provider, number).commits()
  })

  server.register('prGetStack', async (args) => {
    const [ref] = args
    const { repo, provider, number } = reviewTargetForPr(ref)
    return prIndex.pullRequest(repo, provider, number).stack()
  })

  server.register('prListReviewers', async (args) => {
    const [ref] = args
    const { repo, provider, number } = reviewTargetForPr(ref)
    return prIndex.pullRequest(repo, provider, number).reviewers()
  })

  server.register('prListReviewerCandidates', async (args) => {
    const [ref] = args
    const { repo, provider, number } = reviewTargetForPr(ref)
    const detail = await prIndex.pullRequest(repo, provider, number).readFresh()
    if (!detail.viewerPermissions.requestReviewers) throw new Error('You do not have permission to request reviewers.')
    return provider.review.listReviewerCandidates(repo, detail)
  })

  server.register('prRequestReviewers', async (args, handlerCtx) => {
    const [ref, requestedLogins] = args
    const { number } = ref
    const logins = [...new Set(requestedLogins.map((login) => login.trim()).filter(Boolean))]
    if (logins.length === 0) throw new Error('Select at least one reviewer.')
    return writePullRequest({ principal: handlerCtx.principal, resources: deps.resources }, ref, async ({ repo, provider, pullRequest }) => {
      const detail = await pullRequest.readFresh()
      if (!detail.viewerPermissions.requestReviewers) throw new Error('You do not have permission to request reviewers.')
      return provider.review.requestReviewers(repo, number, logins)
    })
  })

  server.register('prRemoveRequestedReviewer', async (args, handlerCtx) => {
    const [ref, requestedReviewerId, kind = 'user'] = args
    const { number } = ref
    const reviewerId = requestedReviewerId.trim()
    if (!reviewerId) throw new Error('A reviewer is required.')
    if (kind !== 'user' && kind !== 'team') throw new Error('Invalid reviewer kind.')
    return writePullRequest({ principal: handlerCtx.principal, resources: deps.resources }, ref, async ({ repo, provider, pullRequest }) => {
      const detail = await pullRequest.readFresh()
      if (!detail.viewerPermissions.requestReviewers) throw new Error('You do not have permission to remove requested reviewers.')
      return provider.review.removeRequestedReviewer(repo, number, reviewerId, kind)
    })
  })

  server.register('prFilterOptions', async (args) => {
    const [ctx, field, query] = args
    const { repo, provider } = await reviewTargetFor(ctx)
    const needle = query.trim()
    if (field === 'author') return provider.review.listMentionableUsers(repo, needle, FILTER_CHOICE_LIMIT)
    const labels = await provider.review.listLabelCandidates(repo)
    return labels
      .filter((label) => label.name.toLowerCase().includes(needle.toLowerCase()))
      .slice(0, FILTER_CHOICE_LIMIT)
      .map((label) => ({ value: label.name, color: label.color }))
  })

  server.register('prListLabelCandidates', async (args) => {
    const [ref] = args
    const { repo, provider, number } = reviewTargetForPr(ref)
    const detail = await prIndex.pullRequest(repo, provider, number).readFresh()
    if (!detail.viewerPermissions.manageLabels) throw new Error('You do not have permission to manage labels.')
    return provider.review.listLabelCandidates(repo)
  })

  server.register('prSetLabels', async (args, handlerCtx) => {
    const [ref, requestedNames] = args
    const { number } = ref
    const names = [...new Set(requestedNames.map((name) => name.trim()).filter(Boolean))]
    return writePullRequest({ principal: handlerCtx.principal, resources: deps.resources }, ref, async ({ repo, provider, pullRequest }) => {
      const detail = await pullRequest.readFresh()
      if (!detail.viewerPermissions.manageLabels) throw new Error('You do not have permission to manage labels.')
      await provider.review.setLabels(repo, number, names)
      const detailAfterWrite = await pullRequest.readFresh()
      await deps.prSync.apply({ repo, provider }, detailAfterWrite)
      return detailAfterWrite
    })
  })

  server.register('prUpdateLifecycle', async (args, handlerCtx) => {
    const [ref, action, expectedHeadSha] = args
    const { number } = ref
    if (!['close', 'reopen', 'ready', 'draft'].includes(action)) throw new Error('Unsupported pull request action.')
    return writePullRequest({ principal: handlerCtx.principal, resources: deps.resources }, ref, async ({ repo, provider }) => {
      const detail = await provider.review.updatePullRequestLifecycle(repo, number, action, expectedHeadSha)
      await deps.prSync.apply({ repo, provider }, detail)
      return detail
    })
  })

  server.register('prSetMergeQueue', async ([ref, action, expectedHeadSha], { principal }) => {
    return writePullRequest({ principal, resources: deps.resources }, ref, async ({ repo, provider, pullRequest }) => {
      const current = await pullRequest.readFresh()
      if (!provider.review.setMergeQueue || !action || current.headSha !== expectedHeadSha || queueAction(current) !== action) {
        throw new Error('The merge queue action is unavailable. Refresh the pull request and check your permissions.')
      }
      const updated = await provider.review.setMergeQueue(repo, ref.number, action, expectedHeadSha)
      await deps.prSync.apply({ repo, provider }, updated)
      return updated
    })
  })

  server.register('prEnableAutoMerge', async (args, handlerCtx) => {
    const [ref, method, expectedHeadSha] = args
    const { number } = ref
    return writePullRequest({ principal: handlerCtx.principal, resources: deps.resources }, ref, async ({ repo, provider, pullRequest }) => {
      const current = await pullRequest.readFresh()
      if (current.headSha !== expectedHeadSha) {
        throw new Error('This pull request changed. Refresh it before turning on auto-merge.')
      }
      if (current.state !== 'open' || current.draft) throw new Error('Only an open pull request that is ready for review can merge on its own.')
      if (current.mergeQueue?.entry) throw new Error('This pull request is already in the merge queue.')
      if (current.mergeStateStatus && ['clean', 'unstable', 'has_hooks'].includes(current.mergeStateStatus)) {
        throw new Error('This pull request can merge now, so auto-merge has nothing to wait for. Merge it instead.')
      }
      if (!current.viewerPermissions.actions.includes('enable-auto-merge')) {
        throw new Error('You do not have permission to turn on auto-merge for this pull request.')
      }
      if (!current.capabilities.mergeMethods.includes(method)) throw new Error(`The repository does not allow ${method} merges.`)
      const armed = await provider.review.enablePullRequestAutoMerge(repo, number, method, expectedHeadSha)
      await deps.prSync.apply({ repo, provider }, armed)
      return armed
    })
  })

  const disableAutoMerge = (ref: PrRef, principal: Principal, stackNumber?: number) => {
    const { number } = ref
    return writePullRequest({ principal, resources: deps.resources }, ref, async ({ repo, provider, pullRequest }) => {
      const current = await pullRequest.readFresh()
      if (stackNumber === undefined && current.mergeQueue?.entry) {
        if (queueAction(current) !== 'dequeue' || !provider.review.setMergeQueue) throw new Error('You cannot remove this pull request from the merge queue.')
        const removed = await provider.review.setMergeQueue(repo, number, 'dequeue', current.headSha)
        await deps.prSync.apply({ repo, provider }, removed)
        return removed
      }
      const action = stackNumber === undefined ? 'disable-auto-merge' : 'disable-stack-auto-merge'
      if (stackNumber !== undefined && (current.state !== 'open' || !current.autoMergeEnabled || !current.capabilities.actions.includes(action))) {
        throw new Error('Stack auto-merge is not active on this pull request.')
      }
      if (!current.viewerPermissions.actions.includes(action)) {
        throw new Error('You do not have permission to turn off auto-merge for this pull request.')
      }
      const disarmed = stackNumber === undefined
        ? await provider.review.disablePullRequestAutoMerge(repo, number)
        : await provider.review.disablePullRequestAutoMerge(repo, number, stackNumber)
      await deps.prSync.apply({ repo, provider }, disarmed)
      return disarmed
    })
  }

  server.register('prDisableAutoMerge', ([ref], { principal }) => disableAutoMerge(ref, principal))
  server.register('prDisableStackAutoMerge', ([ref, stackNumber], { principal }) => {
    if (!Number.isSafeInteger(stackNumber) || stackNumber <= 0) throw new Error('A stack number is required.')
    return disableAutoMerge(ref, principal, stackNumber)
  })

  server.register('prUpdateBranch', async (args, handlerCtx) => {
    const [ref, expectedHeadSha] = args
    const { number } = ref
    return writePullRequest({ principal: handlerCtx.principal, resources: deps.resources }, ref, async ({ repo, provider, pullRequest }) => {
      const current = await pullRequest.readFresh()
      if (current.headSha !== expectedHeadSha) {
        throw new Error('This pull request changed. Refresh it before updating its branch.')
      }
      if (current.state !== 'open') throw new Error('Only an open pull request has a branch to update.')
      const methods = current.capabilities.mergeMethods
      const method = methods.length > 0 && methods.every((allowed) => allowed === 'rebase') ? 'rebase' : 'merge'
      await provider.review.updatePullRequestBranch(repo, number, method, expectedHeadSha)
      const updated = await pullRequest.readFresh()
      await deps.prSync.apply({ repo, provider }, updated)
      return updated
    })
  })

  server.register('prMediaUrl', async (args) => {
    const [ctx, githubMediaUrl, repository] = args
    return createGithubMediaUrl(ctx, githubMediaUrl, { repository })
  })

  server.register('prRevert', async (args, handlerCtx) => {
    const [ref] = args
    const { number } = ref
    const { repo, opened } = await writePullRequest({ principal: handlerCtx.principal, resources: deps.resources }, ref, async ({ repo, provider, pullRequest }) => {
      const current = await pullRequest.readFresh()
      if (current.state !== 'merged') throw new Error('Only a merged pull request can be reverted.')
      if (!current.viewerPermissions.actions.includes('revert')) {
        throw new Error('You do not have permission to revert this pull request.')
      }
      return { repo, opened: await provider.review.revertPullRequest(repo, number) }
    })
    await emitPullRequestTasksChanged(recordScopeOf(handlerCtx.principal), repoKeyOf(repo), number)
    return opened
  })

  const mergeStack = (request: PrStackMergeRequest, principal: Principal, auto = false): Promise<PrStackMergeResult> => {
    return writePullRequest({ principal, resources: deps.resources }, request, async ({ repo, provider, pullRequest }) => {
      const current = await pullRequest.readFresh()
      const action = auto ? 'enable-stack-auto-merge' : 'merge-stack'
      if (!current.capabilities.actions.includes(action)) throw new Error(auto ? 'This code host cannot auto-merge a stack.' : 'This code host cannot merge a stack.')
      if (!current.viewerPermissions.actions.includes(action)) {
        throw new Error('You do not have permission to merge this stack.')
      }
      if (!current.capabilities.mergeMethods.includes(request.method)) throw new Error(`The repository does not allow ${request.method} merges.`)
      if (auto) {
        if (current.autoMergeEnabled) throw new Error('Auto-merge is already active on this pull request.')
        for (const layer of request.expectedHeads) {
          if (layer.number !== request.number) {
            await assertMayChangePullRequest({ principal, resources: deps.resources }, repoKeyOf(repo), layer.number)
          }
        }
      }
      const merged = await provider.review.mergePullRequestStack(repo, {
        repo, number: request.number, stackNumber: request.stackNumber, method: request.method,
        expectedHeads: request.expectedHeads, ...(auto && { auto }),
      })
      if (merged.armed) {
        const armed = { ...current, ...merged.armed }
        await deps.prSync.apply({ repo, provider }, armed)
        return { status: merged.status, pullRequests: [armed] }
      }
      log.info('pr_stack_merged', { host: repo.host, owner: repo.owner, repo: repo.repo, prNumber: request.number, stackNumber: request.stackNumber, status: merged.status, layers: merged.layers.length })
      const pullRequests = await Promise.all(merged.layers.map((number) => prIndex.pullRequest(repo, provider, number).readFresh()))
      for (const layer of pullRequests) {
        if (layer.state === 'merged') {
          await completeTasksForMergedPullRequest(recordScopeOf(principal), repoKeyOf(repo).toLowerCase(), layer.number, {
            mergedAt: layer.updatedAt,
            isSessionBusy: deps.isSessionBusy,
          })
        }
        await deps.prSync.apply({ repo, provider }, layer)
      }
      return { status: merged.status, pullRequests }
    })
  }

  server.register('prMergeStack', ([request], { principal }) => mergeStack(request, principal))
  server.register('prEnableStackAutoMerge', ([request], { principal }) => mergeStack(request, principal, true))

  server.register('prPendingWorkflowRuns', async (args) => {
    const [ref] = args
    const { repo, provider, number } = reviewTargetForPr(ref)
    const detail = await prIndex.pullRequest(repo, provider, number).read()
    if (!detail.capabilities.actions.includes('approve-workflows') || detail.state !== 'open') {
      return { headSha: detail.headSha, runs: [] }
    }
    return { headSha: detail.headSha, runs: await provider.review.listPendingWorkflowRuns(repo, detail) }
  })

  server.register('prApproveWorkflowRuns', async (args, handlerCtx) => {
    const [ref, expectedHeadSha] = args
    const { number } = ref
    return writePullRequest({ principal: handlerCtx.principal, resources: deps.resources }, ref, async ({ repo, provider, pullRequest }) => {
      const current = await pullRequest.readFresh()
      if (current.headSha !== expectedHeadSha) {
        throw new Error('This pull request changed. Refresh it before you approve its workflow runs.')
      }
      if (!current.capabilities.actions.includes('approve-workflows')) throw new Error('This code host cannot approve workflow runs.')
      if (!current.viewerPermissions.actions.includes('approve-workflows')) {
        throw new Error('You do not have permission to approve workflow runs in this repository.')
      }
      if (current.state !== 'open') throw new Error('Only an open pull request has workflow runs to approve.')
      const approved = await provider.review.approvePendingWorkflowRuns(repo, current)
      log.info('pr_workflow_runs_approved', { host: repo.host, owner: repo.owner, repo: repo.repo, prNumber: number, approved })
      return { approved }
    })
  })

  server.register('prViewedFiles', async (args) => {
    const [ref] = args
    const { repo, provider, number } = reviewTargetForPr(ref)
    return provider.review.listViewedFiles(repo, number)
  })

  server.register('prSetFilesViewed', async (args) => {
    const [ref, changes] = args
    if (changes.length > MAX_VIEWED_FILE_CHANGES) throw new Error(`Mark at most ${MAX_VIEWED_FILE_CHANGES} files at a time.`)
    if (changes.some((change) => !change.path)) throw new Error('A file path is required.')
    if (changes.length === 0) return
    const { repo, provider, number } = reviewTargetForPr(ref)
    await provider.review.setFilesViewed(repo, number, changes)
  })

  server.register('prChangedFiles', async (args) => {
    const [ref] = args
    const { repo, provider, number } = reviewTargetForPr(ref)
    return prIndex.pullRequest(repo, provider, number).changedFiles()
  })

  server.register('prSubmitReview', async (args, handlerCtx) => {
    const [ref, review, checkout] = args
    const { number } = ref
    await writePullRequest({ principal: handlerCtx.principal, resources: deps.resources }, ref, async ({ repo, provider, pullRequest }) => {
      const detail = await pullRequest.readFresh()
      if (detail.headSha !== review.commitId) {
        throw new Error('This pull request changed. Refresh the diff before submitting your review.')
      }
      const verdict = review.event === 'APPROVE'
        ? 'approve'
        : review.event === 'REQUEST_CHANGES'
          ? 'request-changes'
          : 'comment'
      if (!detail.capabilities.reviewVerdicts.includes(verdict) || !detail.viewerPermissions.reviewVerdicts.includes(verdict)) {
        throw new Error('You do not have permission to submit this review verdict.')
      }
      if (review.event === 'APPROVE') {
        if (detail.state !== 'open' || detail.draft) throw new Error('Only an open pull request that is ready for review can be approved.')
        const viewer = await provider.review.getViewer(repo)
        if (detail.author.toLowerCase() === viewer.toLowerCase()) {
          throw new Error("GitHub doesn't allow you to approve your own pull request")
        }
      }
      await provider.review.createReview(repo, number, review)
      if (checkout) void persistReviewCheckpoint(checkout, repo, provider, number, review).catch((err) => {
        log.warn('review_checkpoint_failed', { prNumber: number, error: err instanceof Error ? err.message : String(err) })
      })
    })
  })

  server.register('prAddIssueComment', async (args, handlerCtx) => {
    const [ref, body] = args
    const { number } = ref
    await writePullRequest({ principal: handlerCtx.principal, resources: deps.resources }, ref, async ({ repo, provider, pullRequest }) => {
      const detail = await pullRequest.readFresh()
      if (!detail.viewerPermissions.comment) throw new Error('You do not have permission to comment on this pull request.')
      await provider.review.addIssueComment(repo, number, body)
    })
  })

  server.register('prDeleteIssueComment', async (args, handlerCtx) => {
    const [ref, commentId] = args
    const { repo, provider, number } = reviewTargetForPr(ref)
    const [comments, viewer] = await Promise.all([
      prIndex.pullRequest(repo, provider, number).comments(),
      provider.auth.status(),
    ])
    const comment = comments.find((item) => item.id === commentId)
    if (!comment || comment.kind !== 'comment') throw new Error('This pull request comment no longer exists.')
    if (!viewer.login || comment.author.toLowerCase() !== viewer.login.toLowerCase()) {
      throw new Error('You can only delete your own pull request comments.')
    }
    await writePullRequest({ principal: handlerCtx.principal, resources: deps.resources }, ref, ({ repo: writeRepo, provider: writeProvider }) =>
      writeProvider.review.deleteIssueComment(writeRepo, commentId))
  })

  server.register('prInterdiff', async (args) => {
    const [ctx, pr] = args
    const { repo, provider } = await reviewTargetFor(ctx)
    const [threads, auth] = await Promise.all([
      prIndex.pullRequest(repo, provider, pr.number).threads(),
      provider.auth.status(),
    ])
    const reviewerThreads = auth.login
      ? threads.filter((thread) => thread.comments[0]?.author.toLowerCase() === auth.login?.toLowerCase())
      : threads
    return computePrInterdiff({
      repoRoot: await repoRootOrScope(ctx),
      gitCwd: pr.worktreePath,
      prNumber: pr.number,
      currentHead: pr.headSha,
      currentBase: pr.baseSha,
      threads: reviewerThreads,
    })
  })

  server.register('prReplyThread', async (args, handlerCtx) => {
    const [ref, threadId, body] = args
    return writePullRequest({ principal: handlerCtx.principal, resources: deps.resources }, ref, ({ repo, provider }) =>
      provider.review.replyToThread(repo, threadId, body))
  })

  server.register('prResolveThread', async (args, handlerCtx) => {
    const [ref, threadId] = args
    await writePullRequest({ principal: handlerCtx.principal, resources: deps.resources }, ref, ({ repo, provider }) =>
      provider.review.resolveThread(repo, threadId))
  })

  server.register('prUnresolveThread', async (args, handlerCtx) => {
    const [ref, threadId] = args
    await writePullRequest({ principal: handlerCtx.principal, resources: deps.resources }, ref, ({ repo, provider }) =>
      provider.review.unresolveThread(repo, threadId))
  })

  server.register('prGenerateGuides', async (args, handlerCtx) => {
    const [ctx, numbers] = args
    const { repo } = await reviewTargetFor(ctx)
    void requestPrGuides({
      dispatcher: deps.dispatcher,
      seatFor: (agent) => deps.dispatcher.seatForTurn(handlerCtx.actor, agent),
      ctx,
      repo,
      guides: deps.guides,
    }, numbers)
  })
}

function clientKey(ctx: HandlerCtx): string {
  return ctx.clientId ?? ctx.deviceId ?? 'local'
}
