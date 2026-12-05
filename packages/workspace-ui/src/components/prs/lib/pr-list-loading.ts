
export type ScopeSwitchPhase = 'idle' | 'starting' | 'reading'

export function showsPrPageSkeleton(
  phase: ScopeSwitchPhase,
  loading: boolean,
  loadedRows: number,
  searching: boolean,
): boolean {
  if (phase !== 'idle') return true
  return loading && loadedRows === 0 && !searching
}

export interface PrScopeRead {
  loading: boolean
  error: { kind: string } | null
  filter: { query?: string }
}

export function prHostAnswered(scopes: readonly PrScopeRead[], hostQuery: string): boolean {
  return scopes.every(
    (scope) => scope.error?.kind === 'unavailable' || (!scope.loading && (scope.filter.query ?? '') === hostQuery),
  )
}

export function showsPrDetailPanel(
  hasPullRequest: boolean,
  hasTarget: boolean,
): boolean {
  return hasPullRequest && hasTarget
}
