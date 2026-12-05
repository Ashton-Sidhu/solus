export function startOffset(
  remembered: number,
  count: number,
  sizeOf: (index: number) => number,
  viewportHeight: number,
): number {
  if (remembered <= 0) return 0
  let total = 0
  for (let index = 0; index < count; index++) total += sizeOf(index)
  return Math.min(remembered, Math.max(0, total - viewportHeight))
}
