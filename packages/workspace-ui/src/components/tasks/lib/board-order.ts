
export type BoardRanks = Record<string, number>


const UNRANKED = Number.MAX_SAFE_INTEGER

export function orderColumn<T extends { id: string }>(tasks: readonly T[], ranks: BoardRanks): T[] {
  const rankOf = (task: T) => ranks[task.id] ?? UNRANKED
  return [...tasks].sort((a, b) => rankOf(a) - rankOf(b))
}
