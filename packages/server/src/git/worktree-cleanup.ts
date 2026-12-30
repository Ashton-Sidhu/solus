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
  hasLocalFiles: boolean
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

async function readLocalFiles(worktreePath: string): Promise<{ hasLocalFiles: boolean; lastModified: number }> {
  const status = await runAsync('git', ['status', '--porcelain', '-z', '--no-renames', '--untracked-files=all', '--ignored=matching', '--ignore-submodules=none'], worktreePath, { ...offline, raw: true })
  const entries = status.split('\0').filter(Boolean)
  let lastModified = 0
  for (const entry of entries) {
    const info = await lstat(join(worktreePath, entry.slice(3))).catch(() => null)
    if (info) lastModified = Math.max(lastModified, info.mtimeMs)
  }
  return { hasLocalFiles: entries.length > 0, lastModified }
}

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
  const [local, actualHead, actualBranch, projectGit, checkoutGit, gitDirectory, index] = await Promise.all([
    readLocalFiles(worktreePath),
    git(worktreePath, 'rev-parse', '--verify', 'HEAD'),
    git(worktreePath, 'symbolic-ref', '--quiet', 'HEAD'),
    commonDirectory(repositoryPath),
    commonDirectory(worktreePath),
    git(worktreePath, 'rev-parse', '--absolute-git-dir'),
    git(worktreePath, 'ls-files', '-v', '--stage'),
  ])
  if (local.lastModified >= olderThan || actualHead !== sha || actualBranch !== `refs/heads/${branch}` || projectGit !== checkoutGit) return null
  if (/^(?:S |[a-z] |. 160000 )/m.test(index)) return null
  if ((await readdir(gitOutputPath(worktreePath, gitDirectory))).some((entry) => gitOperationFiles.has(entry))) return null
  return { branch, sha, device: folder.dev, inode: folder.ino, hasLocalFiles: local.hasLocalFiles }
}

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
    && current.device === expected.device && current.inode === expected.inode && current.hasLocalFiles === expected.hasLocalFiles
}
