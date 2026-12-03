import { lstat, readdir, readlink, realpath } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import { hostPathKey } from '@solus/contracts/host-path'
import { isInsideRoot } from '../paths'
import { gitOutputPath, runAsync } from './exec'
import type { Checkout } from './task-folders'

interface CleanupHead {
  branch: string
  sha: string
  device: number
  inode: number
}

const offline = { env: { GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' } }
const git = (cwd: string, ...args: string[]) => runAsync('git', args, cwd, offline)
const gitOperationFiles = new Set(['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_START', 'rebase-merge', 'rebase-apply', 'sequencer', 'index.lock'])

interface StandInLinks {
  source: string
  standIn: string
}

export async function isTaskFolderStandInLink(path: string, linksFrom: StandInLinks | null): Promise<boolean> {
  if (!linksFrom || !isInsideRoot(linksFrom.standIn, path)) return false
  const expected = join(linksFrom.source, relative(linksFrom.standIn, path))
  const actual = resolve(dirname(path), await readlink(path))
  return hostPathKey(actual) === hostPathKey(expected)
}

/** A task folder can also contain files outside its worktrees. Keep the whole folder if it does. */
export async function hasTaskFolderFiles(folder: string, checkouts: ReadonlySet<string>, linksFrom: StandInLinks | null): Promise<boolean> {
  if (!(await lstat(folder)).isDirectory()) return true
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name)
    if (checkouts.has(path)) continue
    if (entry.isSymbolicLink() && await isTaskFolderStandInLink(path, linksFrom)) continue
    if (entry.name === '.git' || !entry.isDirectory() || await hasTaskFolderFiles(path, checkouts, linksFrom)) return true
  }
  return false
}

/** Read only registered, unlocked linked worktrees with an attached branch. */
export async function readCleanupHead(checkout: Checkout, olderThan: number): Promise<CleanupHead | null> {
  const { repositoryPath, worktreePath } = checkout
  const [folder, gitFile, listing] = await Promise.all([
    lstat(worktreePath),
    lstat(join(worktreePath, '.git')),
    runAsync('git', ['worktree', 'list', '--porcelain', '-z'], repositoryPath, { ...offline, raw: true }),
  ])
  if (!folder.isDirectory() || !gitFile.isFile() || Math.max(folder.birthtimeMs, folder.mtimeMs) >= olderThan) return null
  const entry = listing.split('\0\0').map((block) => block.split('\0')).find(([line]) =>
    line.startsWith('worktree ') && hostPathKey(gitOutputPath(repositoryPath, line.slice(9))) === hostPathKey(resolve(worktreePath)))
  if (!entry || entry.some((line) => /^(bare|detached|locked|prunable)( |$)/.test(line))) return null
  const branch = entry.find((line) => line.startsWith('branch refs/heads/'))?.slice('branch refs/heads/'.length)
  const sha = entry.find((line) => line.startsWith('HEAD '))?.slice(5)
  if (!branch || !sha) return null
  const commonDirectory = async (cwd: string) => realpath(gitOutputPath(cwd, await git(cwd, 'rev-parse', '--git-common-dir')))
  const [status, actualHead, actualBranch, projectGit, checkoutGit, gitDirectory, index] = await Promise.all([
    git(worktreePath, 'status', '--porcelain', '--untracked-files=all', '--ignored=matching', '--ignore-submodules=none'),
    git(worktreePath, 'rev-parse', '--verify', 'HEAD'),
    git(worktreePath, 'symbolic-ref', '--quiet', 'HEAD'),
    commonDirectory(repositoryPath),
    commonDirectory(worktreePath),
    git(worktreePath, 'rev-parse', '--absolute-git-dir'),
    git(worktreePath, 'ls-files', '-v', '--stage'),
  ])
  if (status || actualHead !== sha || actualBranch !== `refs/heads/${branch}` || projectGit !== checkoutGit) return null
  // The index can hide local edits. Git may also require force to remove submodules.
  if (/^(?:S |[a-z] |. 160000 )/m.test(index)) return null
  if ((await readdir(gitOutputPath(worktreePath, gitDirectory))).some((entry) => gitOperationFiles.has(entry))) return null
  return { branch, sha, device: folder.dev, inode: folder.ino }
}

/** A primary checkout must be integrated. A sibling may also be fully pushed. */
export async function eligibleCleanupHead(checkout: Checkout, olderThan: number, allowPushed: boolean): Promise<CleanupHead | null> {
  const head = await readCleanupHead(checkout, olderThan)
  if (!head) return null
  const { repositoryPath } = checkout
  const [originHead, remotes, projectHead] = await Promise.all([
    git(repositoryPath, 'symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD').catch(() => ''),
    git(repositoryPath, 'remote'),
    git(repositoryPath, 'symbolic-ref', '--quiet', 'HEAD').catch(() => ''),
  ])
  const originExists = remotes.split('\n').includes('origin')
  if (remotes && (!originExists || !originHead.startsWith('refs/remotes/origin/'))) return null
  const defaultBranch = originHead.startsWith('refs/remotes/origin/')
    ? originHead.slice('refs/remotes/origin/'.length)
    : await git(repositoryPath, 'show-ref', '--verify', '--hash', 'refs/heads/main').then(() => 'main', () => 'master')
  if (head.branch === defaultBranch || head.branch === 'main' || head.branch === 'master' || `refs/heads/${head.branch}` === projectHead) return null
  const base = originExists ? `refs/remotes/origin/${defaultBranch}` : `refs/heads/${defaultBranch}`
  const contains = (ref: string) => git(repositoryPath, 'merge-base', '--is-ancestor', head.sha, ref).then(() => true, () => false)
  if (await contains(base)) return head
  const ahead = `${base}..${head.sha}`
  const [mergeCommits, patches] = await Promise.all([
    git(repositoryPath, 'rev-list', '--max-count=1', '--merges', ahead).catch(() => null),
    git(repositoryPath, 'cherry', base, head.sha).catch(() => null),
  ])
  if (mergeCommits === '' && patches && patches.split('\n').every((line) => line.startsWith('- '))) return head
  if (allowPushed && originExists && await contains(`refs/remotes/origin/${head.branch}`)) return head
  return null
}

export function sameCleanupHead(expected: CleanupHead, current: CleanupHead | null): boolean {
  return current !== null && current.sha === expected.sha && current.branch === expected.branch
    && current.device === expected.device && current.inode === expected.inode
}
