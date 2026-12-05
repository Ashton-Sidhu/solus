import type { PrFilterChoice } from '@solus/contracts/providers'

export function mergeFilterChoices(lists: readonly (readonly PrFilterChoice[])[]): PrFilterChoice[] {
  const merged = new Map<string, PrFilterChoice>()
  for (const list of lists) {
    for (const choice of list) {
      const key = choice.value.toLowerCase()
      if (choice.value && !merged.has(key)) merged.set(key, choice)
    }
  }
  return [...merged.values()]
}
