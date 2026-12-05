import { worktreeProjectRoot, type BranchRef, type GitCheckout } from '@solus/contracts/types'
import { searchWords } from './search-match'

export function homeGitDetails(
  currentDir: string,
  gitContext: GitCheckout | null | undefined,
  defaultGitContext: GitCheckout | null,
) {
  const currentGitContext = gitContext ?? defaultGitContext
  return {
    projectRoot: currentDir && currentDir !== '~' ? worktreeProjectRoot(currentDir) : null,
    baseBranch: currentGitContext?.targetBranch ?? 'main',
    canToggleWorktree: !!currentGitContext?.targetBranch,
  }
}

function capitalizeFirst(value: string): string {
  if (!value) return value
  return value.charAt(0).toUpperCase() + value.slice(1)
}

function removeSolusWorktreeSuffix(value: string): string {
  return value
    .replace(/-[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i, '')
    .replace(/-[a-z0-9]{5}$/i, '')
}

function formatFriendlyBranchName(branch: string): string {
  const words = branch
    .replace(/[^a-z0-9]+/gi, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()

  return capitalizeFirst(words || branch)
}

export function worktreeDisplayName(branch: string): string {
  const name = branch.startsWith('solus/') ? branch.slice('solus/'.length) : branch
  return name || branch
}

export function formatBranchDisplayName(branch: string, targetBranch: string, isWorktree: boolean): string {
  if (!isWorktree && branch === targetBranch) {
    return capitalizeFirst(branch)
  }

  if (isWorktree) {
    const worktreeBranch = removeSolusWorktreeSuffix(worktreeDisplayName(branch))
    return formatFriendlyBranchName(worktreeBranch)
  }

  return formatFriendlyBranchName(branch)
}

export function pickerBranches(branches: readonly BranchRef[], shownApart: ReadonlySet<string>): BranchRef[] {
  const listed = branches.filter((branch) => !shownApart.has(branch.name))
  const defaultIndex = listed.findIndex((branch) => branch.isDefault)
  if (defaultIndex > 0) listed.unshift(...listed.splice(defaultIndex, 1))
  return listed
}

export const BRANCH_ROWS_SHOWN = 100

export function branchesMatching(branches: readonly BranchRef[], search: string, limit: number): BranchRef[] {
  const words = searchWords(search)
  const matches: BranchRef[] = []
  for (const branch of branches) {
    if (matches.length === limit) break
    const name = branch.name.toLowerCase()
    if (words.every((word) => name.includes(word))) matches.push(branch)
  }
  return matches
}

export function newBranchFromSearch(search: string, existing: readonly string[]): string | null {
  const name = search.trim()
  if (!name || /\s/.test(name) || existing.includes(name)) return null
  return name
}
