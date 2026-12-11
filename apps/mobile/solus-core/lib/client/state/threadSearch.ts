export interface ShownOrder {
  readonly query: string
  readonly keys: ReadonlyArray<string>
  readonly shown: number
}

const LATE_ROOM = 3

export const THREAD_SEARCH_SETTLE_MS = 250

export function nextShownOrder(
  previous: ShownOrder | null,
  query: string,
  ranked: ReadonlyArray<string>,
  limit: number,
  options?: { readonly locked?: boolean },
): ShownOrder {
  if (previous?.query !== query || options?.locked === false) {
    const shown = Math.min(limit, ranked.length)
    if (previous?.query === query && shown === previous.shown &&
      ranked.length === previous.keys.length && ranked.every((key, index) => key === previous.keys[index])) {
      return previous
    }
    return { query, keys: ranked, shown }
  }
  const listed = new Set(ranked)
  const kept = previous.keys.slice(0, previous.shown).filter((key) => listed.has(key))
  const held = new Set(kept)
  const seen = new Set(previous.keys)
  const rest = ranked.filter((key) => !held.has(key))
  const arrived = rest.filter((key) => !seen.has(key)).length
  const keys = [...kept, ...rest]
  const shown = Math.min(
    keys.length,
    limit + LATE_ROOM,
    Math.max(limit, kept.length + Math.min(arrived, LATE_ROOM)),
  )
  const unchanged =
    shown === previous.shown &&
    keys.length === previous.keys.length &&
    keys.every((key, index) => key === previous.keys[index])
  return unchanged ? previous : { query, keys, shown }
}
