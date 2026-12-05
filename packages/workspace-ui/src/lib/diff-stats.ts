import type { ChangedFileStat } from '@solus/contracts/git-types'

export interface DiffStats {
  additions: number
  deletions: number
}

export function changedFileTotals(files: readonly ChangedFileStat[]): DiffStats {
  let additions = 0
  let deletions = 0
  for (const file of files) {
    additions += file.additions
    deletions += file.deletions
  }
  return { additions, deletions }
}
