import { afterEach, beforeAll, expect, mock, test } from 'bun:test'
import { DatabaseSync } from './helpers/bun-sqlite'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { actAsHostForTests } from '@solus/server/execution/seats/acting-identity'
import { SOLUS_WORKTREE_DIR, type GitCheckout } from '@solus/contracts/types'

mock.module('node:sqlite', () => ({ DatabaseSync }))

type WorktreeManager = typeof import('@solus/server/git/worktree-manager')
let recreateMissingWorktree: WorktreeManager['recreateMissingWorktree']
beforeAll(async () => {
  ;({ recreateMissingWorktree } = await import('@solus/server/git/worktree-manager'))
})

const directories: string[] = []
afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }) })

function git(cwd: string, args: string[]): string {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' })
  if (result.status !== 0) throw new Error(result.stderr || `git ${args.join(' ')} failed`)
  return result.stdout.trim()
}

actAsHostForTests()

async function projectWithWorktree(branch = 'solus/test-branch') {
  const directory = mkdtempSync(join(tmpdir(), 'solus-worktree-recreate-'))
  directories.push(directory)
  git(directory, ['init', '-b', 'main'])
  git(directory, ['config', 'user.name', 'Test'])
  git(directory, ['config', 'user.email', 'test@example.invalid'])
  git(directory, ['commit', '--allow-empty', '-m', 'Initial'])
  const worktreePath = join(directory, SOLUS_WORKTREE_DIR, 'test')
  git(directory, ['worktree', 'add', '-b', branch, worktreePath, 'main'])
  const checkout: GitCheckout = { repoRoot: directory, branch, targetBranch: 'main', worktreePath }
  return { directory, checkout, worktreePath, branch }
}

// A person who deletes a session's worktree folder must not lose the session:
// its next turn needs the folder back, with the work the branch still holds.
test('a deleted worktree comes back on its branch, with the branch commits', async () => {
  const { directory, checkout, worktreePath, branch } = await projectWithWorktree()
  addRemote(directory, 'publish')
  git(directory, ['config', 'remote.pushDefault', 'publish'])
  git(worktreePath, ['commit', '--allow-empty', '-m', 'Agent work'])
  const agentCommit = git(worktreePath, ['rev-parse', 'HEAD'])
  const published = git(directory, ['commit-tree', `${agentCommit}^{tree}`, '-p', agentCommit, '-m', 'Newer published work'])
  git(directory, ['push', 'publish', `${published}:refs/heads/${branch}`])
  rmSync(worktreePath, { recursive: true, force: true })

  await recreateMissingWorktree(checkout)

  expect(existsSync(worktreePath)).toBe(true)
  expect(git(worktreePath, ['rev-parse', '--abbrev-ref', 'HEAD'])).toBe(branch)
  expect(git(worktreePath, ['rev-parse', 'HEAD'])).toBe(agentCommit)
  expect(git(directory, ['worktree', 'list'])).toContain(worktreePath)
})

test('a deleted worktree and branch come back from the project folder branch', async () => {
  const { directory, checkout, worktreePath, branch } = await projectWithWorktree()
  rmSync(worktreePath, { recursive: true, force: true })
  git(directory, ['worktree', 'prune'])
  git(directory, ['branch', '-D', branch])
  git(directory, ['commit', '--allow-empty', '-m', 'Newer main'])

  await recreateMissingWorktree(checkout)

  expect(git(worktreePath, ['rev-parse', '--abbrev-ref', 'HEAD'])).toBe(branch)
  expect(git(worktreePath, ['rev-parse', 'HEAD'])).toBe(git(directory, ['rev-parse', 'main']))
})

function addRemote(directory: string, remote: string): void {
  const remotePath = mkdtempSync(join(tmpdir(), 'solus-worktree-recreate-remote-'))
  directories.push(remotePath)
  git(remotePath, ['init', '--bare', '-b', 'main'])
  git(directory, ['remote', 'add', remote, remotePath])
}

function addOrigin(directory: string): void {
  addRemote(directory, 'origin')
  git(directory, ['push', 'origin', 'main'])
  git(directory, ['remote', 'set-head', 'origin', 'main'])
}

// A branch the agent pushed holds the session's work even after the local
// branch is deleted; rebuilding from the project branch would lose it.
test('a deleted branch that was pushed comes back from its origin tip and tracks it', async () => {
  const { directory, checkout, worktreePath, branch } = await projectWithWorktree()
  addOrigin(directory)
  git(worktreePath, ['commit', '--allow-empty', '-m', 'Pushed agent work'])
  const pushedCommit = git(worktreePath, ['rev-parse', 'HEAD'])
  git(worktreePath, ['push', 'origin', branch])
  rmSync(worktreePath, { recursive: true, force: true })
  git(directory, ['worktree', 'prune'])
  git(directory, ['branch', '-D', branch])
  git(directory, ['commit', '--allow-empty', '-m', 'Newer main'])
  // A tag with the remote ref's short name must not be chosen instead.
  git(directory, ['tag', `origin/${branch}`, 'main'])

  await recreateMissingWorktree(checkout)

  expect(git(worktreePath, ['rev-parse', '--abbrev-ref', 'HEAD'])).toBe(branch)
  expect(git(worktreePath, ['rev-parse', 'HEAD'])).toBe(pushedCommit)
  expect(git(worktreePath, ['rev-parse', '--symbolic-full-name', '@{upstream}'])).toBe(`refs/remotes/origin/${branch}`)
})

test.each(['default', 'branch', 'deleted branch config'])('recovers a diverged published branch with %s push remote configuration', async (configuration) => {
  const { directory, checkout, worktreePath, branch } = await projectWithWorktree('publish/test-branch')
  addOrigin(directory)
  addRemote(directory, 'publish')
  git(directory, ['commit', '--allow-empty', '-m', 'Other work'])
  if (configuration !== 'deleted branch config') {
    git(directory, ['push', 'origin', `main:refs/heads/${branch}`])
    git(directory, ['config', 'remote.pushDefault', configuration === 'branch' ? 'origin' : 'publish'])
  }
  if (configuration !== 'default') git(directory, ['config', `branch.${branch}.pushRemote`, 'publish'])
  git(worktreePath, ['commit', '--allow-empty', '-m', 'Published work'])
  const published = git(worktreePath, ['rev-parse', 'HEAD'])
  git(worktreePath, ['push', 'publish', 'HEAD:refs/heads/test-branch'])
  git(directory, ['worktree', 'remove', worktreePath])
  git(directory, ['branch', '-D', branch])
  if (configuration === 'branch') git(directory, ['config', `branch.${branch}.pushRemote`, 'publish'])

  await recreateMissingWorktree(checkout)

  expect(git(worktreePath, ['branch', '--show-current'])).toBe(branch)
  expect(git(worktreePath, ['rev-parse', 'HEAD'])).toBe(published)
  expect(git(worktreePath, ['rev-parse', '--symbolic-full-name', '@{upstream}'])).toBe('refs/remotes/publish/test-branch')
})

test('recovers a descendant on origin ahead of the configured push remote', async () => {
  const { directory, checkout, worktreePath, branch } = await projectWithWorktree()
  addOrigin(directory)
  addRemote(directory, 'publish')
  git(directory, ['config', 'remote.pushDefault', 'publish'])
  git(worktreePath, ['commit', '--allow-empty', '-m', 'First published work'])
  git(worktreePath, ['push', 'publish', branch])
  git(worktreePath, ['commit', '--allow-empty', '-m', 'More published work'])
  const descendant = git(worktreePath, ['rev-parse', 'HEAD'])
  git(worktreePath, ['push', 'origin', branch])
  git(directory, ['worktree', 'remove', worktreePath])
  git(directory, ['branch', '-D', branch])

  await recreateMissingWorktree(checkout)

  expect(git(worktreePath, ['rev-parse', 'HEAD'])).toBe(descendant)
  expect(git(worktreePath, ['rev-parse', '--symbolic-full-name', '@{upstream}'])).toBe(`refs/remotes/origin/${branch}`)
})

test('prefers the full branch name when it diverges from the stripped name on the same remote', async () => {
  const { directory, checkout, worktreePath, branch } = await projectWithWorktree('origin/main')
  addOrigin(directory)
  git(directory, ['commit', '--allow-empty', '-m', 'New main'])
  git(directory, ['push', 'origin', 'main'])
  git(worktreePath, ['commit', '--allow-empty', '-m', 'Published work'])
  const published = git(worktreePath, ['rev-parse', 'HEAD'])
  git(worktreePath, ['push', 'origin', 'HEAD:refs/heads/origin/main'])
  git(directory, ['worktree', 'remove', worktreePath])
  git(directory, ['branch', '-D', branch])

  await recreateMissingWorktree(checkout)

  expect(git(worktreePath, ['rev-parse', 'HEAD'])).toBe(published)
  expect(git(worktreePath, ['rev-parse', '--symbolic-full-name', '@{upstream}'])).toBe('refs/remotes/origin/origin/main')
})

test('on a detached project folder, a deleted branch comes back from the remote default branch', async () => {
  const { directory, checkout, worktreePath, branch } = await projectWithWorktree()
  addOrigin(directory)
  const remoteDefault = git(directory, ['rev-parse', 'origin/main'])
  rmSync(worktreePath, { recursive: true, force: true })
  git(directory, ['worktree', 'prune'])
  git(directory, ['branch', '-D', branch])
  git(directory, ['commit', '--allow-empty', '-m', 'Unpushed main'])
  git(directory, ['checkout', '--detach'])

  await recreateMissingWorktree(checkout)

  expect(git(worktreePath, ['rev-parse', '--abbrev-ref', 'HEAD'])).toBe(branch)
  expect(git(worktreePath, ['rev-parse', 'HEAD'])).toBe(remoteDefault)
  expect(spawnSync('git', ['rev-parse', '--abbrev-ref', '@{upstream}'], { cwd: worktreePath }).status).not.toBe(0)
})

test('on a detached project folder with no remote, a deleted branch comes back from HEAD', async () => {
  const { directory, checkout, worktreePath, branch } = await projectWithWorktree()
  rmSync(worktreePath, { recursive: true, force: true })
  git(directory, ['worktree', 'prune'])
  git(directory, ['branch', '-D', branch])
  git(directory, ['commit', '--allow-empty', '-m', 'Newer main'])
  git(directory, ['checkout', '--detach'])

  await recreateMissingWorktree(checkout)

  expect(git(worktreePath, ['rev-parse', '--abbrev-ref', 'HEAD'])).toBe(branch)
  expect(git(worktreePath, ['rev-parse', 'HEAD'])).toBe(git(directory, ['rev-parse', 'HEAD']))
})

test('a folder outside Solus worktrees is never made again', async () => {
  const { directory, branch } = await projectWithWorktree()
  const elsewhere = join(directory, 'not-a-solus-worktree')

  await expect(recreateMissingWorktree({ repoRoot: directory, branch, targetBranch: 'main', worktreePath: elsewhere }))
    .rejects.toThrow('start a new session')
  expect(existsSync(elsewhere)).toBe(false)
})
