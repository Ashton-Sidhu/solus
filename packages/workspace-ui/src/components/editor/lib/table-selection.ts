
import type { Box } from './table-grips'

export const RING_FLOAT_PX = 3

function ringedCells(table: HTMLTableElement): Element[] {
  const ranged = table.querySelectorAll('td.selectedCell, th.selectedCell')
  if (ranged.length > 0) return Array.from(ranged)
  return Array.from(table.querySelectorAll('td.doc-cell-focus, th.doc-cell-focus'))
}

export interface SelectedBand {
  axis: 'row' | 'column'
  index: number
}

export function selectedBandOf(table: HTMLTableElement | null): SelectedBand | null {
  if (!table) return null
  const cells = Array.from(table.querySelectorAll<HTMLTableCellElement>(
    'td.selectedCell, th.selectedCell',
  ))
  if (cells.length === 0) return null

  const selected = new Set<Element>(cells)
  const rows = Array.from(table.rows)

  for (const [index, row] of rows.entries()) {
    const band = Array.from(row.cells)
    if (band.length === cells.length && band.every((cell) => selected.has(cell))) {
      return { axis: 'row', index }
    }
  }
  for (let index = 0; index < (rows[0]?.cells.length ?? 0); index++) {
    const band = rows.map((row) => row.cells[index])
    if (band.length === cells.length && band.every((cell) => cell && selected.has(cell))) {
      return { axis: 'column', index }
    }
  }
  return null
}

export function measureSelectionRing(table: HTMLTableElement | null): Box | null {
  if (!table) return null
  const cells = ringedCells(table)
  if (cells.length === 0) return null

  let left = Infinity
  let top = Infinity
  let right = -Infinity
  let bottom = -Infinity
  for (const cell of cells) {
    const rect = cell.getBoundingClientRect()
    left = Math.min(left, rect.left)
    top = Math.min(top, rect.top)
    right = Math.max(right, rect.right)
    bottom = Math.max(bottom, rect.bottom)
  }
  if (!Number.isFinite(left)) return null

  const bounds = table.getBoundingClientRect()
  const floatedTop = Math.max(top - RING_FLOAT_PX, bounds.top)
  const floatedBottom = Math.min(bottom + RING_FLOAT_PX, bounds.bottom)
  return {
    left: left - RING_FLOAT_PX,
    top: floatedTop,
    width: right + RING_FLOAT_PX - (left - RING_FLOAT_PX),
    height: floatedBottom - floatedTop,
  }
}
