
export function splitFilePath(path: string): { name: string; directory: string } {
  const separator = path.lastIndexOf('/')
  return separator === -1
    ? { name: path, directory: '' }
    : { name: path.slice(separator + 1), directory: path.slice(0, separator + 1) }
}

export function fuzzyIndices(text: string, query: string): number[] | null {
  const needle = query.trim().toLowerCase()
  if (!needle) return null
  const haystack = text.toLowerCase()

  const contiguous = haystack.lastIndexOf(needle)
  if (contiguous !== -1) {
    return Array.from({ length: needle.length }, (_, offset) => contiguous + offset)
  }

  const indices: number[] = []
  let cursor = text.length - 1
  for (let position = needle.length - 1; position >= 0; position -= 1) {
    const character = needle[position]
    while (cursor >= 0 && haystack[cursor] !== character) cursor -= 1
    if (cursor < 0) return null
    indices.push(cursor)
    cursor -= 1
  }
  return indices.reverse()
}

export interface PathSegment {
  text: string
  isMatch: boolean
}

export function highlightSegments(text: string, indices: readonly number[] | null): PathSegment[] {
  if (!indices || indices.length === 0) return [{ text, isMatch: false }]

  const marked = new Set(indices)
  const segments: PathSegment[] = []
  let start = 0
  let previousWasMatch = marked.has(0)
  for (let index = 1; index <= text.length; index += 1) {
    const isMatch = index < text.length && marked.has(index)
    if (isMatch === previousWasMatch && index < text.length) continue
    segments.push({ text: text.slice(start, index), isMatch: previousWasMatch })
    start = index
    previousWasMatch = isMatch
  }
  return segments
}
