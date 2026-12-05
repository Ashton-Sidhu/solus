export function fontSizeOptions(min: number, max: number, current: number): number[] {
  const sizes: number[] = []
  for (let size = min; size <= max; size += 1) sizes.push(size)
  if (Number.isInteger(current) && (current < min || current > max)) {
    sizes.push(current)
    sizes.sort((a, b) => a - b)
  }
  return sizes
}
