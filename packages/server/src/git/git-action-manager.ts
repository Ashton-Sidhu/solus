import type {
  GitAction,
  GitActionPhase,
  GitActionProgressEvent,
  GitActionRequest,
  GitActionResult,
  GitCheckout,
} from '@solus/contracts/types'
import type { PullRequest } from '@solus/contracts/providers'
import { runAsync } from './exec'
import { gitName } from './git-name'
import { currentIdentity } from '../connection-credentials/acting-scope'
import { toRootRelativePath } from '../paths'
import { authorPullRequest, type PullRequestWriter } from './pull-request-authoring'

export interface GitActionManagerOptions {
  writer: PullRequestWriter
  generateCommitSubject(cwd: string): Promise<string>
  findPullRequest?(branch: string): Promise<PullRequest | null>
  createPullRequest?(input: {
    baseRef: string
    headRef: string
    title: string
    body: string
  }): Promise<PullRequest>
  publish(event: GitActionProgressEvent): void
}

const activeActionCwds = new Set<string>()
const activeActions = new Map<string, AbortController>()

class GitActionCancelled extends Error {
  constructor() {
    super('The Git action was canceled.')
  }
}

export function cancelGitAction(actionId: string): boolean {
  const controller = activeActions.get(actionId)
  if (!controller) return false
  controller.abort()
  return true
}

function untilCancelled<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new GitActionCancelled())
  return new Promise<T>((resolve, reject) => {
    const cancel = () => reject(new GitActionCancelled())
    signal.addEventListener('abort', cancel, { once: true })
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel))
  })
}

function throwIfCancelled(signal: AbortSignal): void {
  if (signal.aborted) throw new GitActionCancelled()
}

async function pushAfterCancel(cwd: string, branch: string): Promise<GitActionResult['push']> {
  const head = await runAsync('git', ['rev-parse', 'HEAD'], cwd)
  const listed = await runAsync('git', ['ls-remote', 'origin', `refs/heads/${branch}`], cwd, { timeout: 15_000 })
    .catch(() => null)
  if (listed === null) return { status: 'unknown', branch }
  if (listed.split(/\s+/)[0] !== head) return { status: 'skipped' }
  await runAsync('git', ['update-ref', `refs/remotes/origin/${branch}`, head], cwd)
    .then(() => runAsync('git', ['branch', `--set-upstream-to=origin/${branch}`, branch], cwd))
    .catch(() => {})
  return { status: 'pushed', branch }
}

function wantsCommit(action: GitAction): boolean {
  return action === 'commit' || action === 'commit_push' || action === 'commit_push_pull_request'
}

function wantsPullRequest(action: GitAction): boolean {
  return action === 'create_pull_request' || action === 'commit_push_pull_request'
}

function normalizeSelectedFilePaths(workTree: string, paths: string[]): string[] {
  if (paths.length === 0) throw new Error('Select at least one file to commit.')
  const seen = new Set<string>()
  for (const raw of paths) {
    const normalized = toRootRelativePath(workTree, raw)
    if (seen.has(normalized)) throw new Error(`Duplicate file selected: ${normalized}`)
    seen.add(normalized)
  }
  return [...seen]
}

function validateCommitMessage(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) throw new Error('Commit message cannot be blank.')
  if (trimmed.length > 1000) throw new Error('Commit message is too long.')
  return trimmed
}

async function untrackedPathsAmong(cwd: string, paths: string[]): Promise<string[]> {
  const out = await runAsync('git', ['status', '--porcelain=v1', '-z', '--', ...paths], cwd, { raw: true })
  const untracked = new Set<string>()
  for (const entry of out.split('\0')) {
    if (entry.startsWith('?? ')) untracked.add(entry.slice(3))
  }
  return paths.filter((filePath) => untracked.has(filePath))
}

async function commitSelectedFiles(
  cwd: string,
  filePaths: string[],
  subject: string,
): Promise<GitActionResult['commit']> {
  const untracked = await untrackedPathsAmong(cwd, filePaths)
  if (untracked.length > 0) {
    await runAsync('git', ['add', '--', ...untracked], cwd)
  }
  try {
    await runAsync('git', ['commit', '-m', subject, '--', ...filePaths], cwd)
  } catch (error) {
    if (untracked.length > 0) {
      await runAsync('git', ['reset', '--', ...untracked], cwd).catch(() => {})
    }
    throw error
  }
  const sha = await runAsync('git', ['rev-parse', 'HEAD'], cwd)
  return { status: 'created', sha, subject }
}

function sanitizeCommitSubject(raw: string): string {
  const line = raw
    .split(/\r?\n/)
    .map((value) => value.trim().replace(/^commit message:\s*/i, '').replace(/^['"`]+|['"`]+$/g, ''))
    .find(Boolean)
  return (line || 'chore: apply agent changes').replace(/[.]+$/, '').slice(0, 200).trimEnd()
}

function branchSlug(subject: string): string {
  const withoutConvention = subject.replace(/^[a-z]+(?:\([^)]+\))?!?:\s*/i, '')
  const slug = withoutConvention
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '')
  return `feature/${slug || 'update'}`
}

async function uniqueBranchName(cwd: string, preferred: string): Promise<string> {
  const branches = (await runAsync('git', ['for-each-ref', '--format=%(refname:short)', 'refs/heads'], cwd))
    .split(/\r?\n/)
    .map((branch) => branch.trim())
    .filter(Boolean)
  if (!branches.includes(preferred)) return preferred
  let suffix = 2
  while (branches.includes(`${preferred}-${suffix}`)) suffix++
  return `${preferred}-${suffix}`
}

async function workingTreeIsDirty(cwd: string): Promise<boolean> {
  return !!(await runAsync('git', ['status', '--porcelain'], cwd))
}

async function hasUnmergedChanges(cwd: string): Promise<boolean> {
  return !!(await runAsync('git', ['diff', '--name-only', '--diff-filter=U'], cwd))
}

async function upstreamState(cwd: string): Promise<{ upstreamRef: string | null; aheadCount: number }> {
  const upstreamRef = await runAsync(
    'git',
    ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'],
    cwd,
  ).catch(() => '')
  if (!upstreamRef) return { upstreamRef: null, aheadCount: 0 }
  const aheadCount = await runAsync('git', ['rev-list', '--count', `${upstreamRef}..HEAD`], cwd)
    .then((value) => Number(value) || 0)
    .catch(() => 0)
  return { upstreamRef, aheadCount }
}

async function branchHasPullRequestChanges(cwd: string, baseBranch: string): Promise<boolean> {
  const baseRef = await runAsync('git', ['rev-parse', '--verify', `origin/${baseBranch}`], cwd)
    .then(() => `origin/${baseBranch}`)
    .catch(() => baseBranch)
  const count = await runAsync('git', ['rev-list', '--count', `${baseRef}..HEAD`], cwd)
  return (Number(count) || 0) > 0
}

async function runGitActionUnlocked(
  request: GitActionRequest,
  gitContext: GitCheckout,
  workingDirectory: string,
  options: GitActionManagerOptions,
  signal: AbortSignal,
): Promise<GitActionResult> {
  const cwd = gitContext.worktreePath || workingDirectory
  const initialBranch = gitContext.branch
  if (!initialBranch) throw new Error('Cannot run a Git action from detached HEAD.')
  gitName(initialBranch)
  gitName(gitContext.targetBranch)

  const commitRequested = wantsCommit(request.action)
  const pullRequestRequested = wantsPullRequest(request.action)
  if ((request.commitMessage !== undefined || request.filePaths !== undefined) && !commitRequested) {
    throw new Error('A commit message or file selection is only valid for a commit action.')
  }
  const selectedFilePaths = request.filePaths !== undefined ? normalizeSelectedFilePaths(cwd, request.filePaths) : undefined
  const manualCommitMessage = request.commitMessage?.trim() ? validateCommitMessage(request.commitMessage) : undefined
  const initialDirty = await workingTreeIsDirty(cwd)
  if (commitRequested && !initialDirty) {
    throw new Error('There are no local changes to commit.')
  }
  if (commitRequested && await hasUnmergedChanges(cwd)) {
    throw new Error('Resolve merge conflicts before committing.')
  }
  if (request.action === 'push' && initialDirty) {
    throw new Error('Commit or discard local changes before pushing.')
  }
  if (request.action === 'create_pull_request' && initialDirty) {
    throw new Error('Commit local changes before creating a pull request.')
  }
  if (request.createFeatureBranch && !commitRequested) {
    throw new Error('A feature branch can only be created by an action that commits changes.')
  }
  if (request.createFeatureBranch && initialBranch !== gitContext.targetBranch) {
    throw new Error('A feature branch can only be created from the target branch.')
  }
  if (request.createFeatureBranch && !initialDirty) {
    throw new Error('There are no local changes to move to a feature branch.')
  }

  const initialUpstream = await upstreamState(cwd)
  const pushRequested = request.action === 'push'
    || request.action === 'commit_push'
    || request.action === 'commit_push_pull_request'
    || (request.action === 'create_pull_request'
      && (!initialUpstream.upstreamRef || initialUpstream.aheadCount > 0))
  const unavailable = commitRequested || pushRequested ? await currentIdentity('a commit or push').gitUnavailableReason() : null
  if (unavailable) throw new Error(unavailable)
  const phases: GitActionPhase[] = [
    ...(request.createFeatureBranch ? ['branch' as const] : []),
    ...(commitRequested ? ['commit' as const] : []),
    ...(pushRequested ? ['push' as const] : []),
    ...(pullRequestRequested ? ['author_pull_request' as const, 'create_pull_request' as const] : []),
  ]
  const baseEvent = { actionId: request.actionId, cwd, action: request.action }
  options.publish({ ...baseEvent, kind: 'started', phases })

  let currentPhase: GitActionPhase | null = null
  let branch = initialBranch
  let branchStep: GitActionResult['branch'] = { status: 'skipped' }
  let commitStep: GitActionResult['commit'] = { status: 'skipped' }
  let pushStep: GitActionResult['push'] = { status: 'skipped' }
  let pullRequestStep: GitActionResult['pullRequest'] = { status: 'skipped' }
  const resultOf = (cancelled: boolean): GitActionResult => ({
    action: request.action,
    branch: branchStep,
    commit: commitStep,
    push: pushStep,
    pullRequest: pullRequestStep,
    cancelled,
  })
  try {
    let generatedSubject: string | null = null
    if (request.createFeatureBranch) {
      throwIfCancelled(signal)
      currentPhase = 'branch'
      options.publish({ ...baseEvent, kind: 'phase_started', phase: currentPhase, label: 'Preparing feature branch…' })
      generatedSubject = sanitizeCommitSubject(await untilCancelled(options.generateCommitSubject(cwd), signal))
      branch = await uniqueBranchName(cwd, branchSlug(generatedSubject))
      await runAsync('git', ['checkout', '-b', branch], cwd)
      branchStep = { status: 'created', name: branch }
    }

    if (commitRequested) {
      throwIfCancelled(signal)
      currentPhase = 'commit'
      const commitSubject = async (): Promise<string> => {
        const known = manualCommitMessage ?? generatedSubject
        if (known) return known
        options.publish({ ...baseEvent, kind: 'phase_started', phase: 'commit', label: 'Generating commit message…' })
        return sanitizeCommitSubject(await untilCancelled(options.generateCommitSubject(cwd), signal))
      }
      if (selectedFilePaths) {
        const subject = await commitSubject()
        options.publish({ ...baseEvent, kind: 'phase_started', phase: currentPhase, label: 'Committing…' })
        commitStep = await commitSelectedFiles(cwd, selectedFilePaths, subject)
      } else if (await workingTreeIsDirty(cwd)) {
        const subject = await commitSubject()
        options.publish({ ...baseEvent, kind: 'phase_started', phase: currentPhase, label: 'Committing…' })
        await runAsync('git', ['add', '-A'], cwd)
        await runAsync('git', ['commit', '-m', subject], cwd)
        const sha = await runAsync('git', ['rev-parse', 'HEAD'], cwd)
        commitStep = { status: 'created', sha, subject }
      } else {
        commitStep = { status: 'skipped_no_changes' }
      }
    }

    if (pushRequested) {
      throwIfCancelled(signal)
      currentPhase = 'push'
      options.publish({ ...baseEvent, kind: 'phase_started', phase: currentPhase, label: 'Pushing…' })
      await runAsync('git', ['push', '-u', 'origin', branch], cwd, { signal })
      pushStep = { status: 'pushed', branch }
    }

    if (pullRequestRequested) {
      throwIfCancelled(signal)
      currentPhase = 'author_pull_request'
      options.publish({ ...baseEvent, kind: 'phase_started', phase: currentPhase, label: 'Writing pull request…' })
      const existing = await options.findPullRequest?.(branch) ?? null
      if (existing) {
        pullRequestStep = {
          status: 'existing',
          url: existing.url,
          number: existing.number,
          title: existing.title,
          pullRequest: existing,
        }
      } else {
        if (!(await branchHasPullRequestChanges(cwd, gitContext.targetBranch))) {
          throw new Error(`The ${branch} branch has no changes to open against ${gitContext.targetBranch}.`)
        }
        const draft = await untilCancelled(authorPullRequest(cwd, gitContext.targetBranch, branch, options.writer), signal)
        throwIfCancelled(signal)
        currentPhase = 'create_pull_request'
        options.publish({ ...baseEvent, kind: 'phase_started', phase: currentPhase, label: 'Creating pull request…' })
        if (!options.createPullRequest) throw new Error('GitHub is not connected')
        const created = await options.createPullRequest({
          baseRef: gitContext.targetBranch,
          headRef: branch,
          title: draft.title,
          body: draft.body,
        })
        pullRequestStep = {
          status: 'created',
          url: created.url,
          number: created.number,
          title: created.title,
          pullRequest: created,
        }
      }
    }

    const result = resultOf(false)
    options.publish({ ...baseEvent, kind: 'finished', result })
    return result
  } catch (error) {
    if (error instanceof GitActionCancelled || (currentPhase === 'push' && signal.aborted)) {
      if (currentPhase === 'push') pushStep = await pushAfterCancel(cwd, branch).catch(() => ({ status: 'unknown', branch }))
      const result = resultOf(true)
      options.publish({ ...baseEvent, kind: 'finished', result })
      return result
    }
    const message = error instanceof Error ? error.message : String(error)
    options.publish({ ...baseEvent, kind: 'failed', phase: currentPhase, message })
    throw error
  }
}

export async function runGitAction(
  request: GitActionRequest,
  gitContext: GitCheckout,
  workingDirectory: string,
  options: GitActionManagerOptions,
): Promise<GitActionResult> {
  const cwd = gitContext.worktreePath || workingDirectory
  if (activeActionCwds.has(cwd)) {
    throw new Error('Another Git action is already running for this working tree.')
  }
  if (activeActions.has(request.actionId)) {
    throw new Error('A Git action with this id is already running.')
  }
  const controller = new AbortController()
  activeActionCwds.add(cwd)
  activeActions.set(request.actionId, controller)
  try {
    return await runGitActionUnlocked(request, gitContext, workingDirectory, options, controller.signal)
  } finally {
    activeActionCwds.delete(cwd)
    activeActions.delete(request.actionId)
  }
}
