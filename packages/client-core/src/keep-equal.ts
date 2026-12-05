export function keepEqual<T>(next: T, held: T): T {
  return next === held || JSON.stringify(next) === JSON.stringify(held) ? held : next
}

export function sameItems<T>(next: readonly T[], held: readonly T[]): boolean {
  return next.length === held.length && next.every((item, index) => item === held[index])
}

export function upsertById<T extends { readonly id: string }>(list: readonly T[], record: T, newAt: 'end' | 'start' = 'end'): T[] {
  const index = list.findIndex((entry) => entry.id === record.id)
  if (index !== -1) return list.with(index, record)
  return newAt === 'start' ? [record, ...list] : [...list, record]
}
