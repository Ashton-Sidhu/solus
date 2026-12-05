import { z } from 'zod'

const HISTORY_LIMIT = 10

export function rememberSearchQuery(history: readonly string[], value: string): readonly string[] {
  const query = value.trim()
  return !query || query === history[0]
    ? history
    : [query, ...history.filter(previous => previous !== query)].slice(0, HISTORY_LIMIT)
}

export const readSearchQueryHistory = z.array(z.string().trim().catch('')).catch([])
  .transform(queries => [...new Set(queries.filter(Boolean))].slice(0, HISTORY_LIMIT)).parse
