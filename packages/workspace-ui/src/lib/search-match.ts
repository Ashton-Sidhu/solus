
export function searchWords(search: string): string[] {
  return search.toLowerCase().split(/\s+/).filter(Boolean)
}

export function matchesSearch(label: string, search: string): boolean {
  const text = label.toLowerCase()
  return searchWords(search).every((word) => text.includes(word))
}
