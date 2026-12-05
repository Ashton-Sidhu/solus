export type ChangeBlock = 'added' | 'removed'

export function changeBlocks(
  additions: number,
  deletions: number,
  count = 5,
): ChangeBlock[] {
  const adds = Math.max(0, additions)
  const dels = Math.max(0, deletions)
  const total = adds + dels
  if (total === 0 || count <= 0) return []
  if (dels === 0) return Array<ChangeBlock>(count).fill('added')
  if (adds === 0) return Array<ChangeBlock>(count).fill('removed')

  const addBlocks = Math.min(
    count - 1,
    Math.max(1, Math.round((adds / total) * count)),
  )
  return [
    ...Array<ChangeBlock>(addBlocks).fill('added'),
    ...Array<ChangeBlock>(count - addBlocks).fill('removed'),
  ]
}
