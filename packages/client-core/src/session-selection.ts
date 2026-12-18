export function nextAfterWrapping<T>(
  items: readonly T[],
  current: T,
  isEligible: (item: T) => boolean,
): T | null {
  const index = items.indexOf(current)
  const ordered = index === -1 ? items : [...items.slice(index + 1), ...items.slice(0, index)]
  return ordered.find(isEligible) ?? null
}
