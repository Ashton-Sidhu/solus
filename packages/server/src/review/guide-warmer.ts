import { DEFAULT_EXECUTION_PREFERENCES } from '@solus/contracts/settings'
import { getHostConfig } from '../host/settings'
import { actingPreferences } from '../execution/person-settings'
import type { CheckoutService } from '../git/checkout-service'
import path from 'path'
import type { PullRequest, RepoRef } from '@solus/contracts/providers'
import {
  type PrGuideMetadata,
  type PrGuideMetadataRequest,
  type ReviewGuideStatusEvent,
} from '@solus/contracts/review'
import { SOLUS_WORKTREE_DIR, type IpcContext } from '@solus/contracts/types'
import type { ReviewGuideRequestOptions } from '@solus/contracts/review'
import { listProjectWorktrees } from '../git/worktree-manager'
import { createLogger } from '../logger'
import type { Provider } from '../providers/types'
import { prIndex } from '../prs/pr-index'
import type { ReviewGuideJobs } from './guide-jobs'
import { readPrGuide } from './pr-guide-store'
import { currentPrGuideTarget } from './pr-guide-context'
import type { AgentDispatcher } from '../execution/agents/agent-runner'
import type { SeatResolver } from '../execution/seats/seat-manager'
import { requireActingScope, withActingScope, type ActingScope } from '../connection-credentials/acting-scope'

const log = createLogger('review', 'guide-warmer.ts')
const HEAD_STABLE_MS = 60_000
const PREFETCH_COUNT = 3

interface GuideWarmerInput {
  checkouts: CheckoutService
  dispatcher: AgentDispatcher
  /** The provider login of the person whose list started the warming. */
  seatFor: SeatResolver
  ctx: IpcContext
  repoRoot: string
  repo: RepoRef
  provider: Provider
  openPullRequests: PullRequest[]
  isWorktreeInUse: (path: string) => boolean
  guides: ReviewGuideJobs
}

interface HeadObservation {
  headSha: string
  timer: ReturnType<typeof setTimeout> | null
}

interface RepoWarmState {
  /** The latest list, with the scope of the person who read it: warming acts for them (plans/019). */
  latest: GuideWarmerInput & { scope: ActingScope }
  heads: Map<number, HeadObservation>
}

const repoStates = new Map<string, RepoWarmState>()
const queuedGuides = new Set<string>()
const queuedPrefetches = new Set<string>()
let prefetchTail = Promise.resolve()

export interface PrGuideRequest {
  dispatcher: AgentDispatcher
  /** The requester's own provider login for each backend. */
  seatFor: SeatResolver
  ctx: IpcContext
  repo: RepoRef
  guides: ReviewGuideJobs
  /** Review instructions for these runs, as text after `/review pr`. */
  instructions?: string
}

/** One pull request of an explicit request: its run, and whether the request joined a run that was already going; or why no run started. */
export type PrGuideStart =
  | { number: number; joined: boolean; instructionsDropped?: boolean; status: ReviewGuideStatusEvent }
  | { number: number; error: string }

/**
 * Explicit request (the `prGenerateGuides` RPC and the `pull_request_guide_write`
 * tool): generate guides for these PRs now, regardless of the background-warming
 * opt-in or an existing cached guide. A request for a PR whose guide is already
 * being written joins that run. Shares the warmer's serialized queue so only one
 * guide generates at a time. Resolves when each run is queued, not when it ends.
 */
export function requestPrGuides(request: PrGuideRequest, numbers: number[]): Promise<PrGuideStart[]> {
  return Promise.all([...new Set(numbers)].map(async (number): Promise<PrGuideStart> => {
    try {
      const opts: ReviewGuideRequestOptions = { target: { kind: 'pr', ...request.repo, number }, ...reviewChoices(request.ctx) }
      if (request.instructions) opts.instructions = request.instructions
      const job = await request.guides.request({ dispatcher: request.dispatcher, seatFor: request.seatFor, ctx: request.ctx, opts })
      if (!job) return { number, error: 'There is nothing to review.' }
      const start: PrGuideStart = { number, joined: job.joined, status: job.status }
      if (job.instructionsDropped) start.instructionsDropped = true
      return start
    } catch (error) {
      return { number, error: errorMessage(error) }
    }
  }))
}

/** Metadata reads use the same PR identity and both provider revisions as the
 * pane. No checkout is required to read an existing guide. */
export async function readPrGuideMetadata(
  repo: RepoRef,
  request: PrGuideMetadataRequest,
): Promise<PrGuideMetadata | null> {
  const target = { kind: 'pr' as const, ...repo, number: request.number }
  const current = await currentPrGuideTarget(target)
  const guide = await readPrGuide(current)
  if (!guide) return null
  return {
    number: request.number,
    headSha: guide.headSha,
    generatedAt: guide.generatedAt ?? null,
    current: guide.headSha === current.headSha && guide.baseSha === current.baseSha,
  }
}

/**
 * Observe the complete open-PR list. A head
 * must remain unchanged for a minute before it enters the serialized model
 * queue; `updatedAt` lets an already-settled PR warm immediately on first sight.
 */
export function scheduleGuideWarming(input: GuideWarmerInput): void {
  const enabled = warmsReviews(input.ctx)
  const eligible = input.openPullRequests.filter((pr) => pr.state === 'open' && !pr.draft)
  const latest = { ...input, scope: requireActingScope('review guide warming') }
  let state = repoStates.get(input.repoRoot)
  if (!state) {
    state = { latest, heads: new Map() }
    repoStates.set(input.repoRoot, state)
  } else {
    state.latest = latest
  }

  if (!enabled) {
    for (const observation of state.heads.values()) if (observation.timer) clearTimeout(observation.timer)
    state.heads.clear()
    return
  }

  const openNumbers = new Set(eligible.map((pr) => pr.number))
  for (const [number, observation] of state.heads) {
    if (openNumbers.has(number)) continue
    if (observation.timer) clearTimeout(observation.timer)
    state.heads.delete(number)
  }

  for (const pr of eligible) {
    const previous = state.heads.get(pr.number)
    if (previous?.headSha === pr.headSha) continue
    if (previous?.timer) clearTimeout(previous.timer)
    const delay = Math.max(0, HEAD_STABLE_MS - Math.max(0, Date.now() - Date.parse(pr.updatedAt)))
    const observation: HeadObservation = { headSha: pr.headSha, timer: null }
    observation.timer = setTimeout(() => {
      observation.timer = null
      enqueueGuide(input.repoRoot, pr.number, pr.headSha)
    }, Number.isFinite(delay) ? delay : HEAD_STABLE_MS)
    state.heads.set(pr.number, observation)
  }

  for (const pr of [...eligible].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, PREFETCH_COUNT)) {
    enqueuePrefetch(input.repoRoot, pr.number, pr.headSha)
  }
}

function enqueueGuide(repoRoot: string, number: number, headSha: string): void {
  const key = `${repoRoot}::${number}::${headSha}`
  if (queuedGuides.has(key)) return
  queuedGuides.add(key)
  void warmGuide(repoRoot, number, headSha)
    .catch((err) => {
      log.warn('guide_warm_failed', { prNumber: number, error: errorMessage(err) })
      scheduleRetry(repoRoot, number, headSha)
    })
    .finally(() => queuedGuides.delete(key))
}

function enqueuePrefetch(repoRoot: string, number: number, headSha: string): void {
  const key = `${repoRoot}::${number}::${headSha}`
  if (queuedPrefetches.has(key)) return
  queuedPrefetches.add(key)
  prefetchTail = prefetchTail
    .then(() => prefetchWorktree(repoRoot, number, headSha))
    .catch((err) => log.warn('worktree_prefetch_failed', { prNumber: number, error: errorMessage(err) }))
    .finally(() => queuedPrefetches.delete(key))
}

async function warmGuide(repoRoot: string, number: number, headSha: string): Promise<void> {
  const state = repoStates.get(repoRoot)
  const input = state?.latest
  const pr = input?.openPullRequests.find((candidate) => candidate.number === number)
  if (!input || !warmsReviews(input.ctx) || pr?.headSha !== headSha || pr.draft) return
  await withActingScope(input.scope, () => warmGuideAs(input, number, headSha, repoRoot))
}

async function warmGuideAs(input: GuideWarmerInput, number: number, headSha: string, repoRoot: string): Promise<void> {
  const target = { kind: 'pr' as const, ...input.repo, number }
  const status = await input.guides.status(input.ctx, { target })
  if (status && ['queued', 'generating', 'ready'].includes(status.status)) return
  const job = await input.guides.request({
    dispatcher: input.dispatcher,
    seatFor: input.seatFor,
    ctx: input.ctx,
    opts: {
      target,
      ...reviewChoices(input.ctx),
    },
  })
  const result = await job?.completion
  if (!result?.persisted) scheduleRetry(repoRoot, number, headSha)
}

async function prefetchWorktree(repoRoot: string, number: number, headSha: string): Promise<void> {
  const input = repoStates.get(repoRoot)?.latest
  const pr = input?.openPullRequests.find((candidate) => candidate.number === number)
  if (!input || !warmsReviews(input.ctx) || pr?.headSha !== headSha || pr.draft) return
  await withActingScope(input.scope, () => prefetchWorktreeAs(input, repoRoot, number, headSha))
}

async function prefetchWorktreeAs(input: GuideWarmerInput, repoRoot: string, number: number, headSha: string): Promise<void> {
  // Prefetch is creation-only. An existing worktree may back a live review or
  // agent session, so leave all existing checkouts to their foreground owner.
  const detail = await prIndex.pullRequest(input.repo, input.provider, number).read()
  if (detail.state !== 'open' || detail.draft || detail.headSha !== headSha) return
  if (findPrWorktree(repoRoot, detail)) return
  await input.checkouts.preparePullRequest(repoRoot, number, detail.baseRef, {
    headRef: detail.headRef,
    isFork: detail.headRepo.isFork,
  })
}

function findPrWorktree(repoRoot: string, detail: PullRequest) {
  const branch = detail.headRepo.isFork ? `solus/pr-${detail.number}` : detail.headRef
  const worktreePath = path.join(repoRoot, SOLUS_WORKTREE_DIR, `pr-${detail.number}`)
  return listProjectWorktrees(repoRoot).find(
    (worktree) => worktree.branch === branch || worktree.path === worktreePath,
  )
}

function scheduleRetry(repoRoot: string, number: number, headSha: string): void {
  const observation = repoStates.get(repoRoot)?.heads.get(number)
  if (!observation || observation.headSha !== headSha || observation.timer) return
  observation.timer = setTimeout(() => {
    observation.timer = null
    enqueueGuide(repoRoot, number, headSha)
  }, HEAD_STABLE_MS)
}

function errorMessage(err: Parameters<typeof String>[0]): string {
  return err instanceof Error ? err.message : String(err)
}

/** The review agent, model, and reasoning of the person the current call acts for (plans/030 §6.6 locks included). */
function reviewChoices(ctx: IpcContext) {
  const preferences = actingPreferences(ctx.session.organizationId)
  return {
    agent: preferences.reviewAgent ?? DEFAULT_EXECUTION_PREFERENCES.reviewAgent,
    model: preferences.reviewModel ?? DEFAULT_EXECUTION_PREFERENCES.reviewModel,
    reasoningEffort: preferences.reviewReasoning ?? DEFAULT_EXECUTION_PREFERENCES.reviewReasoning,
  }
}

/** Whether this host warms review guides for the project: its own setting, by project path. */
function warmsReviews(ctx: IpcContext): boolean {
  return getHostConfig().config.reviewWarmingByProject[ctx.session.projectPath] === true
}
