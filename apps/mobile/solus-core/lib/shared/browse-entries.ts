import { scoreQueryMatch } from './searchRanking'

const MATCH_OPTIONS = {
  exactBase: 0,
  prefixBase: 1000,
  boundaryBase: 2000,
  includesBase: 3000,
  fuzzyBase: 4000,
  boundaryMarkers: [' ', '-', '_', '.'],
}

export function visibleBrowseEntries<Entry extends { readonly name: string }>(
  entries: readonly Entry[],
  query: string,
): readonly Entry[] {
  const lowerQuery = query.toLowerCase()
  const lowerNormalizedQuery = query.normalize('NFC').toLowerCase()
  const showHidden = query.startsWith('.')
  const candidates = entries.filter((entry) => showHidden || !entry.name.startsWith('.'))
  if (lowerQuery.length === 0) return candidates
  return candidates
    .flatMap((entry) => {
      const rawScore = scoreQueryMatch({ ...MATCH_OPTIONS, value: entry.name.toLowerCase(), query: lowerQuery })
      const normalizedScore = scoreQueryMatch({
        ...MATCH_OPTIONS,
        value: entry.name.normalize('NFC').toLowerCase(),
        query: lowerNormalizedQuery,
      })
      const score = rawScore === null ? normalizedScore : normalizedScore === null ? rawScore : Math.min(rawScore, normalizedScore)
      return score === null ? [] : [{ entry, score }]
    })
    .sort((left, right) => left.score - right.score)
    .map((match) => match.entry)
}
