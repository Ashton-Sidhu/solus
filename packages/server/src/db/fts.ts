export function sanitizeFtsQuery(query: string): string {
  return query
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => `"${token.replaceAll('"', '""')}"`)
    .join(' ')
}

export function ftsExactPhrase(words: readonly string[]): string {
  return `"${words.join(' ').replaceAll('"', '""')}"`
}
