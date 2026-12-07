export function projectDestinationSearch(query: string) {
  const terms = query.normalize().toLowerCase().split(/\s+/).filter(Boolean)
  return (name: string, path: string): boolean => {
    const text = `${name} ${path}`.normalize().toLowerCase()
    return terms.every((term) => text.includes(term))
  }
}
