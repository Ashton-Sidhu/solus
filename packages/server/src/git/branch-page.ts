import type { GitBranchPage, GitBranchPageInput } from '@solus/contracts/git-types'
import { createLogger } from '../logger'
import { runAsync } from './exec'
import { GitUnavailableError } from './git-availability'
import { computeGitRepositoryStatus } from './git-init'
import { listBranchRefs } from './worktree-manager'

const log = createLogger('main', 'branch-page')

export async function fetchBranchRefs(cwd: string): Promise<void> {
  await runAsync('git', ['fetch', '--all', '--prune'], cwd).catch((error) => {
    if (error instanceof GitUnavailableError) return
    log.warn('branch_fetch_before_list_failed', { error: error instanceof Error ? error.message : String(error) })
  })
}

export async function readBranchPage(input: GitBranchPageInput): Promise<GitBranchPage> {
  const { cwd, refKind, cursor = 0, limit = 100 } = input
  const repo = await computeGitRepositoryStatus(cwd)
  if (!repo.isRepository) return { refs: [], isRepo: false, hasPrimaryRemote: false, totalCount: 0, nextCursor: null }
  if (input.refresh && cursor === 0) await fetchBranchRefs(cwd)

  let refs = await listBranchRefs(cwd, { remoteOnly: refKind === 'remote' })
  if (input.includeMatchingRemoteRefs && refKind !== 'local' && refKind !== 'remote') {
    const remotes = await listBranchRefs(cwd, { remoteOnly: true })
    refs = [...refs.filter(ref => !ref.remoteOnly), ...remotes]
  }
  if (refKind !== 'remote' && repo.branch && !refs.some(ref => ref.current)) {
    refs.unshift({ name: repo.branch, current: true, isDefault: false, activeAt: 0, remoteOnly: false })
  }

  const query = (input.query ?? '').replace(/^[\t-\r ]+|[\t-\r ]+$/g, '').toLowerCase()
  const priority = (ref: (typeof refs)[number]) => ref.current ? 0 : ref.isDefault ? 1 : 2
  const matching = refs.filter(ref => (refKind !== 'local' || !ref.remoteOnly) && ref.name.toLowerCase().includes(query))
    .sort((a, b) => priority(a) - priority(b))
  const page = matching.slice(cursor, cursor + limit)
  const end = cursor + page.length
  return { refs: page, isRepo: true, hasPrimaryRemote: Boolean(repo.primaryRemoteName), totalCount: matching.length, nextCursor: end < matching.length ? end : null }
}
