export function exactNameMatchesFirst<T>(items: readonly T[], query: string, namesOf: (item: T) => readonly string[]): T[] {
  const needle = query.trim().normalize().toLowerCase()
  if (!needle) return [...items]
  const isExact = (item: T) => namesOf(item).some((name) => name.trim().normalize().toLowerCase() === needle)
  const exact: T[] = []
  const partial: T[] = []
  for (const item of items) (isExact(item) ? exact : partial).push(item)
  return [...exact, ...partial]
}
