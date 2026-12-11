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

export interface CheckoutBranches {
  listed: readonly BranchRef[]
  currentBranch: string | null
  isRepository: boolean
  hasPrimaryRemote: boolean
}

export interface BranchPageQuery {
  query?: string
  refKind?: 'all' | 'local' | 'remote'
  cursor?: number
  limit?: number
}

function branchOrder(ref: BranchRef): number {
  return ref.current ? 0 : ref.isDefault ? 1 : 2
}

export function pageOfBranches(checkout: CheckoutBranches, input: BranchPageQuery): GitBranchPage {
  const refs = checkout.listed.map((ref) => ({ ...ref, current: ref.current ?? (!ref.remoteOnly && ref.name === checkout.currentBranch) }))
  if (checkout.currentBranch && checkout.isRepository && !refs.some((ref) => ref.current)) {
    refs.unshift({ name: checkout.currentBranch, activeAt: 0, remoteOnly: false, isDefault: false, current: true })
  }
  refs.sort((a, b) => branchOrder(a) - branchOrder(b))
  const query = (input.query ?? '').trim().toLowerCase()
  const matching = refs.filter((ref) =>
    (input.refKind !== 'local' || !ref.remoteOnly) &&
    (input.refKind !== 'remote' || ref.remoteOnly) &&
    (!query || ref.name.toLowerCase().includes(query)),
  )
  const start = input.cursor ?? 0
  const page = matching.slice(start, start + (input.limit ?? BRANCH_PAGE_SIZE))
  const end = start + page.length
  return {
    refs: page,
    isRepo: checkout.isRepository,
    hasPrimaryRemote: checkout.hasPrimaryRemote,
    totalCount: matching.length,
    nextCursor: end < matching.length ? end : null,
  }
}
