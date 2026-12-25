


import { NEW_CHAT_DIRECTORY } from '@solus/contracts/chat'
import type { PrUnavailableReason, PullRequest, RepoRef } from '@solus/contracts/providers'
import { isAbsolute } from 'node:path'
import { PullRequestHead } from '@solus/contracts/repository-key'
import { isUnpublishedBranch, resolvePrimaryRepoRef, resolvePushHead, resolveRepoRoot, type UnpublishedCheck } from '../git/git-helpers'
import { providerForRepo } from '../providers/registry'
import type { Provider } from '../providers/types'

export interface CodeHost {
  repo: RepoRef
  provider: Provider
}

const LINK_SCOPE = /^([^/.][^/]*)\/([^/.][^/]*)\/([^/.][^/]*)$/

export async function repoForScope(projectScope: string): Promise<RepoRef | null> {
  if (!isFolderScope(projectScope)) return null
  const scope = LINK_SCOPE.exec(projectScope)
  return scope
    ? { host: scope[1], owner: scope[2], repo: scope[3] }
    : await resolvePrimaryRepoRef(projectScope)
}

export class PrUnavailableError extends Error {
  constructor(readonly reason: PrUnavailableReason, message: string) {
    super(message)
  }
}

export async function noRemoteError(projectScope: string): Promise<PrUnavailableError> {
  return isFolderScope(projectScope) && await resolveRepoRoot(projectScope)
    ? new PrUnavailableError('no-remote', 'This repository has no git remote to read pull requests from.')
    : new PrUnavailableError('not-a-repository', 'This folder is not a git repository.')
}

function isFolderScope(projectScope: string): boolean {
  return !!projectScope && projectScope !== NEW_CHAT_DIRECTORY
}

export async function codeHostFor(projectScope: string): Promise<CodeHost | null> {
  const repo = await repoForScope(projectScope)
  if (!repo) return null
  const provider = providerForRepo(repo)
  return provider ? { repo, provider } : null
}

export async function pushHeadFor(host: CodeHost, scope: string, branch: string, folderCheck?: Promise<UnpublishedCheck | null>): Promise<PullRequestHead | null> {
  if (!isAbsolute(scope)) return new PullRequestHead(host.repo, branch)
  const check = await folderCheck
  if (check ? check(branch) : await isUnpublishedBranch(scope, branch)) return null
  return await resolvePushHead(scope, branch) ?? new PullRequestHead(host.repo, branch)
}

export async function pullRequestForHead(host: CodeHost, head: PullRequestHead | null): Promise<PullRequest | undefined> {
  if (!head) return undefined
  const rows = (await host.provider.review.getPullRequestsByHead(host.repo, [head])).get(head.key) ?? []
  return rows.find(({ state }) => state === 'open') ?? rows[0]
}
