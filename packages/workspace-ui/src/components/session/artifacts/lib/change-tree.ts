import type { ChangedFileStat } from '@solus/contracts/git-types'
import type { OverviewChange } from '@solus/client-core/session-overview'
import type { SummaryRepository } from '../../../conversation/lib/change-repositories'
import { buildDiffSummaryTree, type DiffFolderNode, type DiffTree } from '../../../conversation/lib/diff-summary-tree'

export function changeTree(changes: readonly OverviewChange[], repositories: readonly SummaryRepository[] = []): DiffTree {
  const stats = changes.flatMap((change): ChangedFileStat[] =>
    change.additions === null || change.deletions === null || change.status === null
      ? []
      : [{ path: change.path, additions: change.additions, deletions: change.deletions, status: change.status }],
  )
  const paths = changes.map((change) => change.path).sort((a, b) => a.localeCompare(b))
  return buildDiffSummaryTree(paths, stats, repositories)
}

export function folderPaths(tree: DiffTree): string[] {
  const paths: string[] = []
  const walk = (folder: DiffFolderNode): void => {
    for (const child of folder.folders) {
      paths.push(child.path)
      walk(child)
    }
  }
  walk(tree.root)
  return paths
}

export const OPEN_TREE_FILE_LIMIT = 8
