import { changeFilterOptions, changedFileKind, type ChangeKind } from '@solus/client-core/change-breakdown'
import type { OverviewChange } from '@solus/client-core/session-overview'

export interface ChangeKindShare {
  kind: ChangeKind
  label: string
  fileCount: number
  share: number
}

export function changeKindShares(changes: readonly OverviewChange[]): ChangeKindShare[] {
  const parts = changeFilterOptions(
    changes.map((change) => ({ path: change.path, additions: change.additions ?? 0, deletions: change.deletions ?? 0 })),
  )
  const lines = parts.reduce((sum, part) => sum + part.additions + part.deletions, 0)
  return parts.flatMap((part) => {
    const fileCount = changes.filter((change) => changedFileKind(change.path) === part.kind).length
    if (fileCount === 0) return []
    const share = lines > 0 ? (part.additions + part.deletions) / lines : fileCount / changes.length
    return [{ kind: part.kind, label: part.label, fileCount, share }]
  })
}

export function changesOfKind(changes: readonly OverviewChange[], kind: ChangeKind | null): readonly OverviewChange[] {
  return kind === null ? changes : changes.filter((change) => changedFileKind(change.path) === kind)
}
