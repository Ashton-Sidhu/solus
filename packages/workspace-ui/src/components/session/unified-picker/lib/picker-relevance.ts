import type { SearchQuery } from '@solus/contracts/search-query'
import { searchActivityScore } from '@solus/contracts/session-search'

export type MatchTier = 'id' | 'name' | 'evidence'

export const MATCH_TIER_ORDER = { id: 3, name: 2, evidence: 1 } satisfies Record<MatchTier, number>

export interface Relevance {
  tier: MatchTier
  score: number
}

export function nameScore(name: string, search: SearchQuery): number {
  return search.matchName(name)?.score ?? 0
}

export function activityScore(lastActiveAt: number, now: number, isClosed = false): number {
  return searchActivityScore(lastActiveAt, now) - (isClosed ? 1 : 0)
}

export function compareRelevance(a: Relevance, b: Relevance): number {
  return MATCH_TIER_ORDER[b.tier] - MATCH_TIER_ORDER[a.tier] || b.score - a.score
}

export const TOP_HIT_COUNT = 3

interface Ranked {
  relevance: Relevance
}

export interface TopHits<R> {
  order: R[]
  lifted: Set<R>
}

export function topHits<R extends Ranked>(
  sections: readonly (readonly R[])[],
  repeats: (row: R, lifted: readonly R[]) => boolean = () => false,
): TopHits<R> {
  const cursors = sections.map(() => 0)
  const order: R[] = []
  let isBuried = false
  while (order.length < TOP_HIT_COUNT) {
    let best = -1
    for (let index = 0; index < sections.length; index++) {
      const row = sections[index]![cursors[index]!]
      if (row && (best < 0 || compareRelevance(row.relevance, sections[best]![cursors[best]!]!.relevance) < 0)) best = index
    }
    if (best < 0) break
    const row = sections[best]![cursors[best]!]!
    cursors[best]! += 1
    if (repeats(row, order)) continue
    order.push(row)
    const rowsAbove = sections.slice(0, best).reduce((sum, section) => sum + section.length, 0)
    if (rowsAbove > 0 && rowsAbove + cursors[best]! > TOP_HIT_COUNT) isBuried = true
  }
  return isBuried ? { order, lifted: new Set(order) } : { order: [], lifted: new Set() }
}
