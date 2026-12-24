export type TreeKeyIntent =
  | { kind: 'focus'; index: number }
  | { kind: 'enterPane' }
  | { kind: 'close' }
  | { kind: 'setFolderOpen'; isOpen: boolean }
  | { kind: 'setNestedOpen'; isOpen: boolean }
  | null

export interface TreeRowState {
  index: number
  parentIndex: number | null
  folderOpen?: boolean
  nestedOpen?: boolean
  isFolderReveal?: boolean
}

export function treeKeyIntent(key: string, row: TreeRowState, rowCount: number): TreeKeyIntent {
  if (row.folderOpen !== undefined) return folderKeyIntent(key, row, rowCount)
  switch (key) {
    case 'ArrowDown':
      return { kind: 'focus', index: Math.min(row.index + 1, rowCount - 1) }
    case 'ArrowUp':
      return { kind: 'focus', index: Math.max(row.index - 1, 0) }
    case 'ArrowRight':
      if (row.isFolderReveal) return null
      if (row.nestedOpen === undefined) return { kind: 'enterPane' }
      return row.nestedOpen
        ? { kind: 'focus', index: Math.min(row.index + 1, rowCount - 1) }
        : { kind: 'setNestedOpen', isOpen: true }
    case 'ArrowLeft':
      if (row.nestedOpen === true) return { kind: 'setNestedOpen', isOpen: false }
      return row.parentIndex === null ? null : { kind: 'focus', index: row.parentIndex }
    case 'Backspace':
      return row.isFolderReveal ? null : { kind: 'close' }
    default:
      return null
  }
}

function folderKeyIntent(key: string, row: TreeRowState, rowCount: number): TreeKeyIntent {
  switch (key) {
    case 'ArrowRight':
      return row.folderOpen
        ? { kind: 'focus', index: Math.min(row.index + 1, rowCount - 1) }
        : { kind: 'setFolderOpen', isOpen: true }
    case 'ArrowLeft':
      return row.folderOpen ? { kind: 'setFolderOpen', isOpen: false } : null
    case 'Backspace':
      return null
    default:
      return treeKeyIntent(key, { index: row.index, parentIndex: row.parentIndex }, rowCount)
  }
}
