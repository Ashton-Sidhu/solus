import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { PrCheckoutContext } from '@solus/contracts/types'
import type { RepoRef } from '@solus/contracts/providers'
import type { ReviewTarget } from '@solus/contracts/review'
import { runAsync } from '../git/exec'
import { gitCommandAuth } from '../git/git-auth-env'
import { currentIdentity } from '../connection-credentials/acting-scope'
import { PARTIAL_CLONE_ARGS } from '../git/partial-clone'
import { createLogger } from '../logger'
import { dataDir } from '../platform/paths'
import { githubCredentials } from '../providers/github/credentials'
import { memberUsers } from '../host/member-users'

const log = createLogger('review', 'managed-pr-checkout.ts')

function reviewCheckoutsRoot(): string {
  return memberUsers()?.layout()?.reviews ?? join(dataDir(), 'review-checkouts')
}

type PrTarget = Extract<ReviewTarget, { kind: 'pr' }> & { baseSha: string; headSha: string }

export interface ManagedPrCheckoutOptions {
  root?: string
  cloneUrl?: string
}

export function managedPrCheckoutPath(
  repo: RepoRef,
  target: PrTarget,
  root = reviewCheckoutsRoot(),
): string {
  const acting = currentIdentity('a review checkout')
  const revision = `${repo.host.toLowerCase()}/${repo.owner.toLowerCase()}/${repo.repo.toLowerCase()}/${target.number}/${target.baseSha}/${target.headSha}`
  const identity = acting.isHost ? revision : `${revision}\0${acting.cacheKey}`
  return join(root, createHash('sha256').update(identity).digest('hex'))
}

function githubCloneUrl(repo: RepoRef): string {
  return `https://${repo.host}/${repo.owner}/${repo.repo}.git`
}

async function reusableCheckout(
  checkoutPath: string,
  target: PrTarget,
): Promise<PrCheckoutContext | null> {
  if (!existsSync(join(checkoutPath, '.git'))) return null
  const [headSha, baseSha, shallow] = await Promise.all([
    runAsync('git', ['rev-parse', 'HEAD'], checkoutPath).catch(() => ''),
    runAsync('git', ['rev-parse', 'refs/solus/review/base'], checkoutPath).catch(() => ''),
    runAsync('git', ['rev-parse', '--is-shallow-repository'], checkoutPath).catch(() => ''),
  ])
  if (headSha !== target.headSha || baseSha !== target.baseSha || shallow !== 'false') return null
  return {
    worktreePath: checkoutPath,
    branch: `solus/review/pr-${target.number}`,
    baseSha,
    headSha,
  }
}

async function materializeManagedPrCheckout(
  repo: RepoRef,
  target: PrTarget,
  options: ManagedPrCheckoutOptions = {},
): Promise<PrCheckoutContext> {
  const checkoutPath = managedPrCheckoutPath(repo, target, options.root)
  const existing = await reusableCheckout(checkoutPath, target)
  if (existing) {
    log.info('managed_pr_checkout_reused', {
      host: repo.host,
      owner: repo.owner,
      repo: repo.repo,
      prNumber: target.number,
      headSha: target.headSha,
      checkoutPath,
    })
    return existing
  }

  await rm(checkoutPath, { recursive: true, force: true })
  await mkdir(dirname(checkoutPath), { recursive: true })

  const cloneUrl = options.cloneUrl ?? githubCloneUrl(repo)
  const isHttps = cloneUrl.startsWith('https://')
  const credentials = isHttps ? await githubCredentials().chain(repo.host, undefined, `${repo.owner}/${repo.repo}`) : []
  for (let attempt = 0; ; attempt++) {
    const credential = credentials[attempt]
    const { args: authArgs, env } = gitCommandAuth({ isHttps, token: credential?.token ?? null })
    try {
      await runAsync(
        'git',
        [...authArgs, 'clone', '--no-checkout', ...PARTIAL_CLONE_ARGS, '--', cloneUrl, checkoutPath],
        dirname(checkoutPath),
        { env, timeout: 120_000 },
      )
      await runAsync(
        'git',
        [...authArgs, 'fetch', ...PARTIAL_CLONE_ARGS, '--force', 'origin', `${target.baseSha}:refs/solus/review/base`],
        checkoutPath,
        { env, timeout: 120_000 },
      )
      await runAsync(
        'git',
        [...authArgs, 'fetch', ...PARTIAL_CLONE_ARGS, '--force', 'origin', `${target.headSha}:refs/solus/review/head`],
        checkoutPath,
        { env, timeout: 120_000 },
      )
      const branch = `solus/review/pr-${target.number}`
      await runAsync('git', [...authArgs, 'checkout', '-B', branch, 'refs/solus/review/head'], checkoutPath, { env })
      await runAsync('git', [...authArgs, 'diff', '--numstat', 'refs/solus/review/base', 'refs/solus/review/head'], checkoutPath, { env, timeout: 120_000 })

      const prepared = await reusableCheckout(checkoutPath, target)
      if (!prepared) throw new Error('The managed checkout did not match the requested pull request revision.')
      log.info('managed_pr_checkout_created', {
        host: repo.host,
        owner: repo.owner,
        repo: repo.repo,
        prNumber: target.number,
        headSha: target.headSha,
        checkoutPath,
      })
      return prepared
    } catch (error) {
      await rm(checkoutPath, { recursive: true, force: true }).catch(() => {})
      const next = credentials[attempt + 1]
      const message = error instanceof Error ? error.message : String(error)
      const accessDenied = /authentication failed|repository not found|repository .+ not found|requested URL returned error: (401|403|404)|could not read (Username|Password)|invalid username or (password|token)/i.test(message)
      if (!next || !accessDenied) throw error
      log.info('managed_pr_checkout_credential_fallback_started', {
        host: repo.host,
        owner: repo.owner,
        repo: repo.repo,
        prNumber: target.number,
        failedSource: credential?.source,
        nextSource: next.source,
      })
    }
  }
}

const preparations = new Map<string, Promise<PrCheckoutContext>>()

const COMMIT = /^[a-f0-9]{40,64}$/i

export async function ensureManagedPrCheckout(
  repo: RepoRef,
  target: PrTarget,
  options: ManagedPrCheckoutOptions = {},
): Promise<PrCheckoutContext> {
  if (!COMMIT.test(target.baseSha) || !COMMIT.test(target.headSha)) {
    throw new Error('The guide does not have a valid commit comparison. Regenerate it.')
  }
  const key = managedPrCheckoutPath(repo, target, options.root)
  const current = preparations.get(key)
  if (current) return current
  const pending = materializeManagedPrCheckout(repo, target, options)
    .finally(() => { if (preparations.get(key) === pending) preparations.delete(key) })
  preparations.set(key, pending)
  return pending
}
