import type { GitInitRepositoryResult, GitRepositoryStatus } from '@solus/contracts/types'
import { runAsync } from './exec'
import { resolveRepoRoot } from './git-helpers'

export async function resolveInitDefaultBranch(cwd: string): Promise<string> {
  const configured = await runAsync('git', ['config', '--global', '--get', 'init.defaultBranch'], cwd).catch(() => '')
  const trimmed = configured.trim()
  if (!trimmed) return 'main'
  const valid = await runAsync('git', ['check-ref-format', '--branch', trimmed], cwd)
    .then(() => true)
    .catch(() => false)
  return valid ? trimmed : 'main'
}

export async function initRepository(cwd: string): Promise<GitInitRepositoryResult> {
  const defaultBranch = await resolveInitDefaultBranch(cwd)
  await runAsync('git', ['init', '-b', defaultBranch], cwd)
  return { defaultBranch }
}

export async function hasAnyCommit(cwd: string): Promise<boolean> {
  return runAsync('git', ['rev-parse', '--verify', 'HEAD'], cwd).then(() => true).catch(() => false)
}

async function primaryRemote(cwd: string) {
  const output = await runAsync('git', ['remote', '-v'], cwd)
  const remotes = [...output.matchAll(/^([^\t\n]+)\t(.+) \(fetch\)/gm)]
  const remote = remotes.find((match) => match[1] === 'origin') ?? remotes[0]
  return { primaryRemoteName: remote?.[1] ?? null, primaryRemoteUrl: remote?.[2] ?? null }
}

export async function computeGitRepositoryStatus(cwd: string): Promise<GitRepositoryStatus> {
  const repoRoot = await resolveRepoRoot(cwd)
  if (!repoRoot) {
    return { isRepository: false, hasCommits: false, branch: null, primaryRemoteName: null, primaryRemoteUrl: null }
  }
  const [hasCommits, branch, remote] = await Promise.all([
    hasAnyCommit(cwd),
    runAsync('git', ['symbolic-ref', '--short', 'HEAD'], cwd).catch(() => null),
    primaryRemote(cwd),
  ])
  return {
    isRepository: true,
    hasCommits,
    branch,
    ...remote,
  }
}
