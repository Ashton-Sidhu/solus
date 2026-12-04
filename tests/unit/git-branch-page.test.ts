import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runAsync } from '@solus/server/git/exec'
import { actAsHostForTests } from '@solus/server/execution/seats/acting-identity'
import { readBranchPage } from '@solus/server/git/branch-page'

actAsHostForTests()

test('the host filters before paging and distinguishes a remote twin', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'solus-branch-page-'))
  try {
    const git = (...args: string[]) => runAsync('git', args, cwd)
    await git('init', '-b', 'feature-a')
    await git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--allow-empty', '-m', 'Initial')
    await git('branch', 'feature-b')
    await git('branch', 'unrelated')
    await git('update-ref', 'refs/remotes/origin/feature-a', 'HEAD')
    await git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/feature-a')

    const first = await readBranchPage({ cwd, query: 'FEATURE-', limit: 1 })
    expect(first).toMatchObject({ isRepo: true, totalCount: 2, nextCursor: 1, refs: [{ name: 'feature-a', current: true }] })
    expect(await readBranchPage({ cwd, query: 'FEATURE-', cursor: first.nextCursor!, limit: 1 }))
      .toMatchObject({ totalCount: 2, nextCursor: null, refs: [{ name: 'feature-b' }] })
    expect(await readBranchPage({ cwd, query: 'feature-a', refKind: 'remote' }))
      .toMatchObject({ totalCount: 1, refs: [{ name: 'feature-a', current: false, remoteOnly: true }] })
    expect(await readBranchPage({ cwd, query: 'feature-a', includeMatchingRemoteRefs: true }))
      .toMatchObject({ totalCount: 2, refs: [{ remoteOnly: false }, { remoteOnly: true }] })
  } finally {
    rmSync(cwd, { recursive: true })
  }
}, 30_000)
