import { stat } from 'node:fs/promises'
import type { IpcContext } from '@solus/contracts/types'
import { worktreeProjectRoot } from '@solus/contracts/types'
import type { ReviewContext, ReviewGuide } from '@solus/contracts/review'
import { createLogger } from '../logger'
import { gitCommitExists, runAsync } from '../git/exec'
import { resolveRepoRoot } from '../git/git-helpers'
import { getDefaultBranch, getHeadCommit, getWorkingBranch } from '../git/worktree-manager'
import { getSessionBaseSha } from '../git/session-snapshots'
import { readJson, reviewGuidePath, writeJsonAtomic } from './review-store'

const log = createLogger('review', 'review-context.ts')

export function sanitizeKey(branch: string): string {
  return branch.replace(/\//g, '__')
}

export function reviewCheckout(ctx: Pick<IpcContext, 'session'>): string | null {
  const dir = ctx.session.gitContext?.worktreePath || ctx.session.workingDirectory || ctx.session.projectPath
  return dir && dir !== '~' ? dir : null
}

export async function reviewRepoRoot(ctx: IpcContext): Promise<string | null> {
  const checkout = reviewCheckout(ctx)
  if (!checkout) return null
  const root = await resolveRepoRoot(checkout)
  return root ? worktreeProjectRoot(root) : null
}

interface CheckoutFacts {
  repoRoot: string
  branch: string
  targetBranch: string
  headSha: string | null
  branchBase: string | null
}

async function resolveCheckoutFacts(cwd: string): Promise<CheckoutFacts | null> {
  const checkoutRoot = await resolveRepoRoot(cwd)
  if (!checkoutRoot) return null
  const repoRoot = worktreeProjectRoot(checkoutRoot)
  const branch = await getWorkingBranch(cwd)
  if (!branch) return null
  const targetBranch = await getDefaultBranch(cwd)
  let branchBase: string | null = null
  if (branch !== targetBranch) {
    try {
      branchBase = (await runAsync('git', ['merge-base', targetBranch, 'HEAD'], cwd)).trim() || null
    } catch {
    }
  }
  return { repoRoot, branch, targetBranch, headSha: await getHeadCommit(cwd), branchBase }
}

async function resolveBaseSha(checkout: string, facts: CheckoutFacts, sessionId: string | null): Promise<string> {
  if (facts.branchBase) return facts.branchBase
  if (sessionId) {
    const sessionBase = getSessionBaseSha(facts.repoRoot, sessionId)
    if (sessionBase) {
      if (await gitCommitExists(checkout, sessionBase)) return sessionBase
      log.warn('review_session_base_unavailable', { sessionId, baseSha: sessionBase })
    }
  }
  return facts.headSha ?? 'unknown'
}

export async function resolveReviewContext(
  cwd: string | null | undefined,
  sessionId: string | null | undefined,
): Promise<ReviewContext | null> {
  if (!cwd || cwd === '~') return null
  const facts = await resolveCheckoutFacts(cwd)
  if (!facts) return null
  const { repoRoot, branch, targetBranch } = facts
  const baseSha = await resolveBaseSha(cwd, facts, sessionId ?? null)

  const key = branch === targetBranch ? `main-${baseSha}` : sanitizeKey(branch)

  return {
    key,
    branch,
    targetBranch,
    baseSha,
    headSha: facts.headSha ?? baseSha,
    repoRoot,
  }
}

export async function readGuideByKey(repoRoot: string, key: string): Promise<ReviewGuide | null> {
  const path = reviewGuidePath(repoRoot, key)
  const guide = await readJson<ReviewGuide>(path)
  if (!guide || guide.generatedAt) return guide
  try {
    return { ...guide, generatedAt: (await stat(path)).mtime.toISOString() }
  } catch {
    return guide
  }
}

export async function writeGuide(
  repoRoot: string,
  guide: ReviewGuide,
  canCommit?: () => boolean,
): Promise<boolean> {
  return writeJsonAtomic(reviewGuidePath(repoRoot, guide.key), guide, `guide ${guide.key}`, canCommit)
}
