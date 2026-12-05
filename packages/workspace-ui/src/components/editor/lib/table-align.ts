
import type { Editor } from '@tiptap/core'

export type CellAlign = 'left' | 'center' | 'right'

function columnCells(editor: Editor): HTMLTableCellElement[] {
  const node = editor.view.domAtPos(editor.state.selection.from).node
  const element = node instanceof Element ? node : node.parentElement
  const cell = element?.closest<HTMLTableCellElement>('td, th')
  const table = cell?.closest('table')
  if (!cell || !table) return []
  const index = cell.cellIndex
  return Array.from(table.rows)
    .map((row) => row.cells[index])
    .filter((each): each is HTMLTableCellElement => !!each)
}

function cellPos(editor: Editor, cell: HTMLTableCellElement): number | null {
  try {
    return editor.view.posAtDOM(cell, 0) - 1
  } catch {
    return null
  }
}

export function alignColumn(editor: Editor, align: CellAlign): void {
  const cells = columnCells(editor)
  if (cells.length === 0) return

  const { tr } = editor.state
  for (const cell of cells) {
    const pos = cellPos(editor, cell)
    const node = pos === null ? null : editor.state.doc.nodeAt(pos)
    if (pos === null || !node) continue
    tr.setNodeMarkup(pos, undefined, { ...node.attrs, align })
  }
  if (tr.docChanged) editor.view.dispatch(tr)
}
