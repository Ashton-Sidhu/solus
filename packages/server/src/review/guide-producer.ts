import { LOCAL_ORGANIZATION_ID } from '../host/machine-kind'
import type { IpcContext, AgentId } from '@solus/contracts/types'
import { reviewGuideKeyForTarget, type ReviewContext, type ReviewGuide, type ReviewGuideRequestOptions, type ReviewProgressStep, type ReviewGuideTarget } from '@solus/contracts/review'
import { getEpisodeDiff } from '../git/session-snapshots'
import { getHeadCommit } from '../git/worktree-manager'
import { createLogger } from '../logger'
import { resolveReviewContext, reviewCheckout } from './review-context'
import { runReviewAgent } from './review-agent'
import { actingPreferences } from '../execution/person-settings'
import { normalizeGuide } from './review-guide-tool'
import { fingerprintReviewPatch, reviewedSessionId } from './review-target'
import type { AgentDispatcher } from '../execution/agents/agent-runner'
import type { SeatResolver } from '../execution/seats/seat-manager'
import { runAsync } from '../git/exec'

const log = createLogger('review', 'guide-producer.ts')

const MAX_INLINE_DIFF_CHARS = 60_000

export interface GeneratedGuide {
  key: string
  guide: ReviewGuide
  persisted: boolean
  outdated?: boolean
  authored?: boolean
}

export type GenerateGuideOptions = ReviewGuideRequestOptions

export interface GuideTarget {
  guideKey: string
  scope: ReviewGuideTarget['kind']
  target: ReviewGuideTarget
  base: string
  head: string | null
  patch: string | null
  changeFingerprint: string
}

function branchGuideBase(ctx: Pick<IpcContext, 'session'>, review: ReviewContext, target: ReviewGuideTarget): string {
  const prReview = ctx.session.prReview
  if (target.kind === 'branch' && !target.targetBranch
    && prReview?.worktreePath === reviewCheckout(ctx) && prReview.headSha === review.headSha) {
    return prReview.baseSha
  }
  return review.baseSha && review.baseSha !== 'unknown' ? review.baseSha : 'HEAD'
}

export async function resolveTargetBase(ctx: Pick<IpcContext, 'session'>, review: ReviewContext, opts: GenerateGuideOptions): Promise<Omit<GuideTarget, 'patch' | 'changeFingerprint'>> {
  const target = opts.target ?? { kind: 'branch' }
  let branchBase = target.kind === 'working-tree'
    ? 'HEAD'
    : target.kind === 'pr' && target.baseSha
      ? target.baseSha
      : branchGuideBase(ctx, review, target)
  if (target.kind === 'branch' && target.targetBranch) {
    const workTree = reviewCheckout(ctx) ?? review.repoRoot
    try {
      branchBase = await runAsync('git', ['merge-base', '--end-of-options', target.targetBranch, 'HEAD'], workTree)
    } catch (error) {
      log.warn('review_merge_base_failed', { targetBranch: target.targetBranch, error: String(error) })
    }
  }
  const baseKey = reviewGuideKeyForTarget(target, review.branch)
  if (target.kind === 'pr') return { guideKey: baseKey, scope: 'pr', target, base: branchBase, head: target.headSha ?? null }
  return { guideKey: baseKey, scope: target.kind, target, base: branchBase, head: null }
}

export async function changeSnapshotFor(
  workTree: string,
  review: ReviewContext,
  target: Pick<GuideTarget, 'base' | 'guideKey' | 'scope' | 'head'>,
): Promise<{ patch: string | null; changeFingerprint: string }> {
  try {
    const diff = target.scope === 'pr' && target.head
      ? { patch: await runAsync('git', ['-c', 'core.quotepath=false', 'diff', '--no-ext-diff', '--end-of-options', target.base, target.head, '--'], workTree, { maxBuffer: 50 * 1024 * 1024, raw: true }) }
      : await getEpisodeDiff(workTree, review.repoRoot, target.base)
    const patch = diff.patch.trim() ? diff.patch : ''
    return { patch, changeFingerprint: fingerprintReviewPatch(patch) }
  } catch (error) {
    log.warn('episode_diff_failed', { guideKey: target.guideKey, error: String(error) })
    return {
      patch: null,
      changeFingerprint: fingerprintReviewPatch(`unresolved:${target.base}:${review.headSha}`),
    }
  }
}

export async function resolveTarget(ctx: Pick<IpcContext, 'session'>, review: ReviewContext, opts: GenerateGuideOptions): Promise<GuideTarget> {
  const target = await resolveTargetBase(ctx, review, opts)
  const workTree = reviewCheckout(ctx) ?? review.repoRoot
  return { ...target, ...await changeSnapshotFor(workTree, review, target) }
}

export type EmitProgress = (step: ReviewProgressStep) => void

export async function authorGuide(
  dispatcher: AgentDispatcher,
  ctx: IpcContext,
  opts: GenerateGuideOptions,
  signal: AbortSignal,
  emit: EmitProgress,
  seatFor?: SeatResolver,
  onRead?: (target: GuideTarget, review: ReviewContext) => void,
): Promise<GeneratedGuide | null> {
  const review = await resolveReviewContext(reviewCheckout(ctx), reviewedSessionId(ctx))
  if (!review || signal.aborted) return null
  const target = await resolveTarget(ctx, review, opts)
  if (signal.aborted) return null
  onRead?.(target, review)
  return produceGuide(dispatcher, ctx, opts, review, target, signal, seatFor, emit)
}

async function produceGuide(
  dispatcher: AgentDispatcher,
  ctx: IpcContext,
  opts: GenerateGuideOptions,
  review: ReviewContext,
  target: GuideTarget,
  abortSignal: AbortSignal,
  seatFor: SeatResolver | undefined,
  emit: EmitProgress,
): Promise<GeneratedGuide | null> {
  emit('preparing')
  const workTree = reviewCheckout(ctx) ?? review.repoRoot
  const base = target.base
  const headSha = await resolvedGuideHead(target, workTree, review)

  if (target.patch === null) {
    return { key: target.guideKey, guide: fallbackGuide(target.guideKey, headSha, base, DIFF_FAILED, target.changeFingerprint), persisted: false }
  }
  const patch = target.patch

  const agent: AgentId = opts.agent ?? 'claude-code'

  const inlineDiff = patch.length <= MAX_INLINE_DIFF_CHARS ? patch : null

  if (patch) emit('analyzing')
  const preferences = actingPreferences(ctx.session.organizationId)
  const draft = patch
    ? await runReviewAgent(dispatcher, {
      organizationId: ctx.session.organizationId ?? LOCAL_ORGANIZATION_ID,
      workTree,
      base,
      head: target.head,
      context: review,
      agent,
      model: opts.model ?? null,
      seat: await seatFor?.(agent) ?? undefined,
      reasoningEffort: opts.reasoningEffort ?? null,
      reviewGuideInstructions: preferences.reviewGuideInstructions ?? '',
      executionPreferences: preferences,
      requestInstructions: opts.instructions,
      inlineDiff,
      onProgress: emit,
      abortSignal,
    })
    : null

  if (abortSignal.aborted) return null

  if (!draft) {
    return {
      key: target.guideKey,
      guide: fallbackGuide(target.guideKey, headSha, base, patch ? AGENT_FAILED : NOTHING_TO_REVIEW, target.changeFingerprint),
      persisted: false,
    }
  }

  const guide: ReviewGuide = {
    version: 1,
    key: target.guideKey,
    target: target.target,
    headSha,
    baseSha: base,
    changeFingerprint: target.changeFingerprint,
    generatedAt: new Date().toISOString(),
    ...normalizeGuide(draft, { patch }),
  }

  return { key: target.guideKey, guide, persisted: false, authored: true }
}

export async function resolvedGuideHead(target: GuideTarget, workTree: string, review: ReviewContext): Promise<string> {
  if (target.head) return target.head
  return await getHeadCommit(workTree) ?? review.baseSha
}

const NOTHING_TO_REVIEW = 'No changes to review on this branch yet.'
const AGENT_FAILED = "The review agent didn't return a guide. Regenerate to retry."
const DIFF_FAILED = "Couldn't compute the diff for this change. Regenerate to retry."

function fallbackGuide(key: string, headSha: string, baseSha: string, message: string, changeFingerprint?: string): ReviewGuide {
  return {
    version: 1,
    key,
    headSha,
    baseSha,
    changeFingerprint,
    generatedAt: new Date().toISOString(),
    title: 'Review guide',
    summary: message,
    sections: [],
  }
}
