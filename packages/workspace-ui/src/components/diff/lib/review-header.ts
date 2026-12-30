import type { FileDiffMetadata } from '@pierre/diffs'
import type { DiffScope, TurnSnapshot } from '@solus/contracts/types'
import { diffFilePath, diffFileStats, toTreeDisplayPath } from '../../../lib/diffTreeAdapter'

export type ReviewScopeKind = 'branch' | 'session' | 'working-tree'

export const REVIEW_SCOPE_LABELS = {
  branch: 'Changes',
  session: 'Session',
  'working-tree': 'Uncommitted',
} satisfies { [kind in ReviewScopeKind]: string }

export function reviewScopeKind(scope: DiffScope | undefined): ReviewScopeKind | null {
  if (!scope || scope.kind === 'branch') return 'branch'
  if (scope.kind === 'session' || scope.kind === 'turn') return 'session'
  if (scope.kind === 'working-tree') return 'working-tree'
  return null
}

export function diffScopeForReviewScope(kind: ReviewScopeKind): DiffScope | undefined {
  if (kind === 'branch') return undefined
  return { kind }
}

export function reviewScopeLabel(
  kind: ReviewScopeKind,
  turns: TurnSnapshot[],
  selectedTurnIndex: number | null,
): string {
  const turnLabel = turnScrubberLabel(turns, selectedTurnIndex, 'wide')
  return turnLabel === 'All' ? REVIEW_SCOPE_LABELS[kind] : turnLabel
}

export interface GuideHeaderActions {
  present: boolean
  stale: boolean
  regenerating: boolean
  onRegenerate: () => void
}

export interface ChangedFileSummary {
  path: string
  dir: string
  name: string
  displayPath: string
  additions: number
  deletions: number
}

export function toChangedFileSummaries(files: FileDiffMetadata[]): ChangedFileSummary[] {
  return files.map((file) => {
    const path = diffFilePath(file)
    const displayPath = toTreeDisplayPath(path)
    // oxlint-disable-next-line solus/host-path-separators
    const cut = displayPath.lastIndexOf('/')
    const stats = diffFileStats(file)
    return {
      path,
      dir: cut === -1 ? '' : displayPath.slice(0, cut + 1),
      name: cut === -1 ? displayPath : displayPath.slice(cut + 1),
      displayPath,
      additions: stats.additions,
      deletions: stats.deletions,
    }
  })
}

export function changedFileCountText(shown: number, total: number): string {
  const files = total === 1 ? 'file' : 'files'
  const count = shown === total ? '' : `${shown.toLocaleString()} of `
  return `${count}${total.toLocaleString()} ${files}`
}

export function turnScrubberLabel(
  turns: TurnSnapshot[],
  selectedTurnIndex: number | null,
  form: 'wide' | 'narrow',
): string {
  if (selectedTurnIndex === null) return 'All'
  const position = turns.findIndex((turn) => turn.index === selectedTurnIndex) + 1
  if (position === 0) return 'All'
  const counter = `${position}/${turns.length}`
  return form === 'wide' ? `Turn ${counter}` : counter
}
