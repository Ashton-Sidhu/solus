import { isAbsoluteHostPath } from '@solus/contracts/host-path'

// After a space, a picker query is either a name with spaces or ordinary prose
// that follows an unpicked `@word`. Fuzzy search matches almost any sentence, so
// from the first space on, only a name that contains the typed text counts.
// Follows https://github.com/pingdotgg/t3code/pull/64672.

function fold(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, ' ')
    .toLowerCase()
}

export function nameSearchFilter(query: string): (...names: readonly string[]) => boolean {
  if (!/\s/.test(query)) return () => true
  const typed = fold(query)
  return (...names) => names.some((name) => fold(name).includes(typed))
}

/** The part of a file query to compare with the results. The host lists the folder of a rooted or relative path itself. */
export function fileNameQuery(query: string): string {
  const listsFolder = isAbsoluteHostPath(query) || /^(?:~|\.\.?)\//.test(query)
  return listsFolder ? query.slice(Math.max(query.lastIndexOf('/'), query.lastIndexOf('\\')) + 1) : query
}

/**
 * Whether a query that matches no name is prose. Results are capped, so one more
 * finished word is searched first, and a typing error in the last word of a name
 * that did match (`lastFound`) can still be corrected.
 */
export function isProseQuery(query: string, lastFound: string): boolean {
  const finished = query.slice(0, query.search(/\S*$/))
  return /\S\s+\S/.test(finished) && !fold(lastFound).startsWith(fold(finished))
}
