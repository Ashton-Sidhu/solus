import type { BranchRef, GitBranchPage } from '@solus/contracts/git-types'

export const BRANCH_PAGE_SIZE = 100

function appendBranchRefs(shown: readonly BranchRef[], page: readonly BranchRef[]): BranchRef[] {
  const refs = new Map(shown.map((ref) => [ref.name, ref]))
  for (const ref of page) {
    const previous = refs.get(ref.name)
    if (!ref.remoteOnly || previous === undefined || previous.remoteOnly) refs.set(ref.name, ref)
  }
  return Array.from(refs.values())
}

export function appendBranchPage(shown: GitBranchPage, page: GitBranchPage): GitBranchPage {
  return {
    refs: appendBranchRefs(shown.refs, page.refs),
    isRepo: shown.isRepo,
    hasPrimaryRemote: shown.hasPrimaryRemote,
    totalCount: Math.max(shown.totalCount, page.totalCount),
    nextCursor: page.nextCursor,
  }
}
