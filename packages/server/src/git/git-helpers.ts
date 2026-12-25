import path from 'path'
import type { BranchChanges, GitIdentity, GitState, GitStateOptions, UncommittedFile } from '@solus/contracts/types'
import type { RepoRef } from '@solus/contracts/providers'
import { createLogger } from '../logger'
import { gitOutputPath, runAsync } from './exec'
import { GitUnavailableError } from './git-availability'
import { getEpisodeNumstats } from './session-snapshots'
import { getCheckoutComparisonBase, getDefaultBranchLocal, getExistingPR } from './worktree-manager'
import { isGitOperationInProgress } from './git-operation-state'
import { z } from 'zod'
import { PullRequestHead, USERLESS_SCP_REMOTE, isForkCheckoutRemotes, parseRemoteUrls, primaryRemoteUrl, repositoryKeyFromRemoteUrl } from '@solus/contracts/repository-key'

const gitCommandErrorSchema = z.object({
  message: z.string().optional(),
  stderr: z.string().optional(),
  code: z.union([z.string(), z.number()]).optional(),
  signal: z.string().nullable().optional(),
})

const log = createLogger('main', 'git-helpers')

export interface ParsedGitStatus {
  branch: string | null
  upstreamRef: string | null
  aheadCount: number
  behindCount: number
  files: UncommittedFile[]
  hasMoreFiles: boolean
  fileCount: number
}

export function parseStatus(raw: string): ParsedGitStatus {
  let branch: string | null = null
  let upstreamRef: string | null = null
  let aheadCount = 0
  let behindCount = 0
  const files: UncommittedFile[] = []
  let hasMoreFiles = false
  let fileCount = 0

  for (const line of raw.split('\n')) {
    if (!line) continue
    if (line.startsWith('# branch.head ')) {
      const value = line.slice('# branch.head '.length).trim()
      branch = value === '(detached)' ? null : value
      continue
    }
    if (line.startsWith('# branch.upstream ')) {
      upstreamRef = line.slice('# branch.upstream '.length).trim() || null
      continue
    }
    if (line.startsWith('# branch.ab ')) {
      const match = line.match(/^# branch\.ab \+(\d+) -(\d+)$/)
      if (match) {
        aheadCount = Number(match[1])
        behindCount = Number(match[2])
      }
      continue
    }
    if (line.startsWith('#')) continue
    fileCount += 1
    if (files.length >= 200) {
      hasMoreFiles = true
      continue
    }

    const kind = line[0]
    let filePath = ''
    let conflicted = false

    if (kind === '?') {
      filePath = line.slice(2)
    } else if (kind === 'u') {
      filePath = line.split(' ').slice(10).join(' ')
      conflicted = true
    } else if (kind === '1' || kind === '2') {
      filePath = line.split(' ').slice(kind === '2' ? 9 : 8).join(' ')
      if (kind === '2' && filePath.includes('\t')) filePath = filePath.split('\t').pop() ?? filePath
    }

    if (!filePath) continue
    files.push({ path: filePath, conflicted })
  }

  return { branch, upstreamRef, aheadCount, behindCount, files, hasMoreFiles, fileCount }
}

const statusInflight = new Map<string, Promise<GitState | null>>()
const checkoutInflight = new Map<string, Promise<CheckoutRead | null>>()

export interface CheckoutRead {
  status: GitState
  checkoutRoot: string | null
}

export function computeGitState(
  cwd: string,
  options: GitStateOptions | null = {},
): Promise<GitState | null> {
  if (!cwd || cwd === '~') return Promise.resolve(null)
  options ??= {}
  if (!options.includeDetails) return readCheckout(cwd).then((read) => read?.status ?? null)

  const existing = statusInflight.get(cwd)
  if (existing) return existing

  const pending = computeGitStateDetails(cwd, options)
    .finally(() => {
      if (statusInflight.get(cwd) === pending) statusInflight.delete(cwd)
    })
  statusInflight.set(cwd, pending)
  return pending
}

export function readCheckout(cwd: string): Promise<CheckoutRead | null> {
  if (!cwd || cwd === '~') return Promise.resolve(null)
  const existing = checkoutInflight.get(cwd)
  if (existing) return existing

  const pending = readCheckoutUncached(cwd)
    .finally(() => {
      if (checkoutInflight.get(cwd) === pending) checkoutInflight.delete(cwd)
    })
  checkoutInflight.set(cwd, pending)
  return pending
}

export function isCheckoutReadInFlight(cwd: string): boolean {
  return checkoutInflight.has(cwd) || identityInflight.has(cwd)
}

async function computeGitStateDetails(
  cwd: string,
  options: GitStateOptions,
): Promise<GitState | null> {
  const status = await computeGitState(cwd)
  if (!status) return null
  const [changeTotals, prUrl, targetAheadCount] = await Promise.all([
    getChangeTotals(cwd, status).catch(() => undefined),
    status.branch && status.branch !== status.targetBranch
      ? getExistingPR(status.branch, cwd, options.bypassCache === true)
      : Promise.resolve(null),
    status.branch && status.branch !== status.targetBranch
      ? runAsync('git', ['rev-list', '--count', `${status.targetBranch}..HEAD`], cwd)
        .then((value) => Number(value) || 0)
        .catch(() => 0)
      : Promise.resolve(0),
  ])
  return {
    ...status,
    branchChanges: changeTotals?.branch,
    uncommittedTotals: changeTotals?.uncommitted,
    targetAheadCount,
    prUrl: prUrl ?? undefined,
  }
}

async function readCheckoutUncached(cwd: string): Promise<CheckoutRead | null> {
  const [identityRead, statusRaw, mergeInProgress] = await Promise.all([
    readGitIdentity(cwd),
    runAsync('git', ['status', '--porcelain=v2', '--branch', '--untracked-files=normal'], cwd, { raw: true }).catch(() => null),
    isGitOperationInProgress(cwd),
  ])
  if (!identityRead) return null
  if (statusRaw === null) {
    log.warn('git_status_failed', { cwd })
    return null
  }

  const status = parseStatus(statusRaw)
  return { checkoutRoot: identityRead.checkoutRoot, status: {
    ...identityRead.identity,
    branch: status.branch,
    upstreamRef: status.upstreamRef,
    aheadCount: status.aheadCount,
    behindCount: status.behindCount,
    uncommittedChanges: {
      files: status.files,
      hasMoreFiles: status.hasMoreFiles,
      fileCount: status.fileCount,
      mergeInProgress,
    },
  } }
}

async function getChangeTotals(cwd: string, status: GitState): Promise<{ branch: BranchChanges; uncommitted: BranchChanges }> {
  const base = status.headSha ? getCheckoutComparisonBase(cwd, status) : 'HEAD'
  const [branchFiles, uncommittedFiles] = await getEpisodeNumstats(
    cwd,
    status.repoRoot,
    [base, 'HEAD'],
  )
  return { branch: totalOf(branchFiles), uncommitted: totalOf(uncommittedFiles) }
}

function totalOf(files: Array<{ additions: number; deletions: number }>): BranchChanges {
  let insertions = 0
  let deletions = 0
  for (const file of files) {
    insertions += file.additions
    deletions += file.deletions
  }
  return { fileCount: files.length, insertions, deletions }
}

interface IdentityRead {
  identity: GitIdentity
  checkoutRoot: string | null
}

const identityInflight = new Map<string, Promise<IdentityRead | null>>()

export function computeGitIdentity(cwd: string): Promise<GitIdentity | null> {
  return readGitIdentity(cwd).then((read) => read?.identity ?? null)
}

function readGitIdentity(cwd: string): Promise<IdentityRead | null> {
  if (!cwd || cwd === '~') return Promise.resolve(null)

  const existing = identityInflight.get(cwd)
  if (existing) return existing

  const pending = readGitIdentityUncached(cwd)
    .finally(() => {
      if (identityInflight.get(cwd) === pending) identityInflight.delete(cwd)
    })
  identityInflight.set(cwd, pending)
  return pending
}

async function readGitIdentityUncached(cwd: string): Promise<IdentityRead | null> {
  const [revParse, targetBranch] = await Promise.all([
    runAsync('git', ['rev-parse', '--git-common-dir', '--show-toplevel', 'HEAD', '--abbrev-ref', 'HEAD'], cwd).catch(() => null),
    getDefaultBranchLocal(cwd),
  ])
  const lines = revParse?.split('\n').map((line) => line.trim())
  if (lines?.length === 4) {
    const [commonDir, topLevel, headSha, headRef] = lines
    return {
      identity: { repoRoot: path.dirname(gitOutputPath(cwd, commonDir)), headSha, branch: branchOfHeadRef(headRef), targetBranch },
      checkoutRoot: gitOutputPath(cwd, topLevel),
    }
  }

  const repoRoot = await resolveRepoRoot(cwd)
  if (!repoRoot) return null
  const [headRaw, topLevel] = await Promise.all([
    runAsync('git', ['rev-parse', 'HEAD', '--abbrev-ref', 'HEAD'], cwd).catch(() => null),
    runAsync('git', ['rev-parse', '--show-toplevel'], cwd).catch(() => null),
  ])
  const checkoutRoot = topLevel ? gitOutputPath(cwd, topLevel) : null
  if (headRaw === null) {
    const unbornBranch = await runAsync('git', ['symbolic-ref', '--short', '-q', 'HEAD'], cwd).catch(() => null)
    return unbornBranch ? { identity: { repoRoot, headSha: null, branch: unbornBranch, targetBranch: unbornBranch }, checkoutRoot } : null
  }

  const [headSha, headRef] = headRaw.split('\n').map((line) => line.trim())
  if (!headSha) return null
  return { identity: { repoRoot, headSha, branch: branchOfHeadRef(headRef), targetBranch }, checkoutRoot }
}

function branchOfHeadRef(headRef: string): string | null {
  return headRef === 'HEAD' ? null : headRef
}

const REPO_ROOT_CACHE_SIZE = 512
const repoRootCache = new Map<string, string>()

export function forgetRepoRoots(): void {
  repoRootCache.clear()
}

export async function resolveRepoRoot(workTree: string): Promise<string | null> {
  const cached = repoRootCache.get(workTree)
  if (cached !== undefined) return cached
  try {
    const commonDir = await runAsync('git', ['rev-parse', '--git-common-dir'], workTree)
    const root = path.dirname(gitOutputPath(workTree, commonDir))
    if (repoRootCache.size >= REPO_ROOT_CACHE_SIZE) {
      const oldest = repoRootCache.keys().next().value
      if (oldest !== undefined) repoRootCache.delete(oldest)
    }
    repoRootCache.set(workTree, root)
    return root
  } catch (err: any) {
    if (err instanceof GitUnavailableError) return null
    const parsedError = gitCommandErrorSchema.safeParse(err)
    const commandError = parsedError.success ? parsedError.data : {}
    log.warn('resolve_repo_root_failed', {
      cwd: workTree,
      error: commandError.message ?? String(err),
      stderr: commandError.stderr?.trim(),
      code: commandError.code,
      signal: commandError.signal,
    })
    return null
  }
}

export function parseRemoteUrl(remote: string): RepoRef | null {
  const url = remote.trim()
  if (!url) return null

  let host: string
  let pathname: string

  const scp = url.match(/^[^@]+@(\[[^\]\s]+\]|[^:]+):(.+)$/) ?? url.match(USERLESS_SCP_REMOTE)
  if (scp) {
    host = scp[1]
    pathname = scp[2]
  } else {
    try {
      const parsed = new URL(url)
      host = parsed.host
      pathname = parsed.pathname
    } catch {
      return null
    }
  }

  const segments = pathname.replace(/^\/+/, '').replace(/\.git$/, '').split('/').filter(Boolean)
  if (segments.length < 2) return null
  const repo = segments[segments.length - 1]
  const owner = segments[segments.length - 2]
  if (!host || !owner || !repo) return null
  return { host, owner, repo }
}

const repositoryKeyCache = new Map<string, Promise<string | null>>()

export function forgetRepositoryKey(cwd: string): void {
  repositoryKeyCache.delete(cwd)
}

export function resolveRepositoryKey(cwd: string): Promise<string | null> {
  const cached = repositoryKeyCache.get(cwd)
  if (cached) return cached
  const pending = (async () => {
    const remoteUrl = await primaryRemoteUrlOf(cwd)
    const repositoryKey = remoteUrl ? repositoryKeyFromRemoteUrl(remoteUrl) : null
    if (!repositoryKey) repositoryKeyCache.delete(cwd)
    return repositoryKey
  })()
  repositoryKeyCache.set(cwd, pending)
  return pending
}

export async function isForkCheckout(cwd: string): Promise<boolean> {
  return isForkCheckoutRemotes(await remoteUrlsOf(cwd))
}

async function remoteUrlsOf(cwd: string): Promise<Map<string, string>> {
  try {
    const output = await runAsync('git', ['-c', 'safe.directory=*', 'config', '--get-regexp', '^remote\\..*\\.url$'], cwd)
    return parseRemoteUrls(output)
  } catch {
    return new Map()
  }
}

export async function primaryRemoteUrlOf(cwd: string): Promise<string | null> {
  return primaryRemoteUrl(await remoteUrlsOf(cwd))
}



export async function isUnpublishedBranch(cwd: string, branch: string): Promise<boolean> {
  if (!branch) return false
  const git = (args: string[]) => runAsync('git', ['-c', 'safe.directory=*', ...args], cwd).then((out) => out.trim(), () => null)
  const upstream = await git(['for-each-ref', '--format=%(upstream)', `refs/heads/${branch}`])
  if (upstream === null || upstream.startsWith('refs/remotes/')) return false
  const [anyRemoteBranch, sameName] = await Promise.all([
    git(['for-each-ref', '--count=1', '--format=%(refname)', 'refs/remotes']),
    git(['for-each-ref', '--count=1', '--format=%(refname)', `refs/remotes/*/${branch}`]),
  ])
  return !!anyRemoteBranch && sameName === ''
}

export type UnpublishedCheck = (branch: string) => boolean

/**
 * Answers `isUnpublishedBranch` for every branch of a folder from one listing. A single branch is cheaper to ask
 * alone in a repository with very many remote refs, because this reads all of them.
 */
export async function readUnpublishedCheck(cwd: string): Promise<UnpublishedCheck | null> {
  const out = await runAsync('git', ['-c', 'safe.directory=*', 'for-each-ref', '--format=%(refname)%00%(upstream)', 'refs/heads', 'refs/remotes'], cwd).catch(() => null)
  if (out === null) return null
  const tracking = new Set<string>()
  const remoteBranches = new Set<string>()
  let hasRemoteRefs = false
  for (const line of out.split('\n')) {
    const [ref, upstream] = line.split('\0')
    if (ref.startsWith('refs/heads/')) {
      if (upstream.startsWith('refs/remotes/')) tracking.add(ref.slice('refs/heads/'.length))
    } else if (ref.startsWith('refs/remotes/')) {
      hasRemoteRefs = true
      const branchAt = ref.indexOf('/', 'refs/remotes/'.length) + 1
      if (branchAt) remoteBranches.add(ref.slice(branchAt))
    }
  }
  return (branch) => hasRemoteRefs && !tracking.has(branch) && !remoteBranches.has(branch)
}

export async function resolvePushHead(cwd: string, branch: string): Promise<PullRequestHead | null> {
  return (await resolvePushDestination(cwd, branch))?.head ?? null
}

export async function resolvePushDestination(cwd: string, branch: string): Promise<{ remote: string; head: PullRequestHead } | null> {
  const remotes = await remoteUrlsOf(cwd)
  if (!remotes.size) return null
  const git = (args: string[]) => runAsync('git', ['-c', 'safe.directory=*', ...args], cwd).then((out) => out.trim() || null, () => null)
  const pushRef = await git(['rev-parse', '--abbrev-ref', '--symbolic-full-name', `${branch}@{push}`])
  if (pushRef) {
    const remote = [...remotes.keys()]
      .filter((name) => pushRef.startsWith(`${name}/`))
      .sort((a, b) => b.length - a.length)[0]
    const repository = remote ? parseRemoteUrl(remotes.get(remote) ?? '') : null
    if (remote && repository) return { remote, head: new PullRequestHead(repository, pushRef.slice(remote.length + 1)) }
  }
  const remote = await git(['config', '--get', `branch.${branch}.pushRemote`])
    ?? await git(['config', '--get', 'remote.pushDefault'])
    ?? await git(['config', '--get', `branch.${branch}.remote`])
    ?? (remotes.has('origin') ? 'origin' : remotes.size === 1 ? [...remotes.keys()][0]! : null)
  const repository = remote ? parseRemoteUrl(remotes.get(remote) ?? '') : null
  return remote && repository ? { remote, head: new PullRequestHead(repository, branch) } : null
}

const primaryRepoRefCache = new Map<string, Promise<RepoRef | null>>()

export function resolvePrimaryRepoRef(cwd: string): Promise<RepoRef | null> {
  const cached = primaryRepoRefCache.get(cwd)
  if (cached) return cached
  const pending = (async () => {
    const remoteUrl = await primaryRemoteUrlOf(cwd)
    const repo = remoteUrl ? parseRemoteUrl(remoteUrl) : null
    if (!repo) primaryRepoRefCache.delete(cwd)
    return repo
  })()
  primaryRepoRefCache.set(cwd, pending)
  return pending
}



const repoRefCache = new Map<string, Promise<RepoRef | null>>()

export function resolveRepoRef(cwd: string): Promise<RepoRef | null> {
  const cached = repoRefCache.get(cwd)
  if (cached) return cached
  const pending = (async () => {
    try {
      const remote = await runAsync('git', ['remote', 'get-url', 'origin'], cwd)
      return parseRemoteUrl(remote)
    } catch {
      repoRefCache.delete(cwd)
      return null
    }
  })()
  repoRefCache.set(cwd, pending)
  return pending
}
