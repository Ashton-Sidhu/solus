export const LIST_PAGE_SIZE = 8

export interface ListPage<T> {
  rows: readonly T[]
  hiddenCount: number
}

export function pageOf<T>(items: readonly T[], expanded: boolean): ListPage<T> {
  if (expanded || items.length <= LIST_PAGE_SIZE) return { rows: items, hiddenCount: 0 }
  return { rows: items.slice(0, LIST_PAGE_SIZE), hiddenCount: items.length - LIST_PAGE_SIZE }
}
