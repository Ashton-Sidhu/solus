
export interface Box {
  left: number
  top: number
  width: number
  height: number
}

export interface GripRect {
  index: number
  start: number
  length: number
}

export interface TableGripGeometry {
  table: DOMRect
  rows: GripRect[]
  columns: GripRect[]
}

function rowsOf(table: HTMLTableElement): HTMLTableRowElement[] {
  return Array.from(table.rows)
}

export function measureTableGrips(table: HTMLTableElement | null): TableGripGeometry | null {
  if (!table) return null
  const rows = rowsOf(table)
  if (rows.length === 0) return null
  const tableRect = table.getBoundingClientRect()

  const rowGrips: GripRect[] = rows.map((row, index) => {
    const rect = row.getBoundingClientRect()
    return { index, start: rect.top, length: rect.height }
  })

  const columnGrips: GripRect[] = Array.from(rows[0].cells).map((cell, index) => {
    const rect = cell.getBoundingClientRect()
    return { index, start: rect.left, length: rect.width }
  })

  return { table: tableRect, rows: rowGrips, columns: columnGrips }
}

const GRIP_THICKNESS = 4
const COLUMN_GRIP_GAP = 26
const ROW_GRIP_GAP = 22
const INSERT_TAB_SIZE = 19
const INSERT_TAB_OVERHANG = 11

export type ChromeKind = 'row' | 'column' | 'insert-row' | 'insert-column'

export interface ChromeAffordance {
  key: string
  kind: ChromeKind
  index: number
  box: Box
}

export function tableChromeAffordances(
  geometry: TableGripGeometry,
): ChromeAffordance[] {
  const { table } = geometry
  const affordances: ChromeAffordance[] = []

  for (const column of geometry.columns) {
    affordances.push({
      key: `column:${column.index}`,
      kind: 'column',
      index: column.index,
      box: {
        left: column.start,
        top: table.top - COLUMN_GRIP_GAP,
        width: Math.max(8, column.length - 6),
        height: GRIP_THICKNESS,
      },
    })
  }
  for (const row of geometry.rows) {
    affordances.push({
      key: `row:${row.index}`,
      kind: 'row',
      index: row.index,
      box: {
        left: table.left - ROW_GRIP_GAP,
        top: row.start,
        width: GRIP_THICKNESS,
        height: Math.max(8, row.length - 4),
      },
    })
  }
  affordances.push({
    key: 'insert-column',
    kind: 'insert-column',
    index: -1,
    box: {
      left: table.right + INSERT_TAB_OVERHANG - INSERT_TAB_SIZE / 2,
      top: table.top + table.height / 2 - INSERT_TAB_SIZE / 2,
      width: INSERT_TAB_SIZE,
      height: INSERT_TAB_SIZE,
    },
  })
  affordances.push({
    key: 'insert-row',
    kind: 'insert-row',
    index: -1,
    box: {
      left: table.left + table.width / 2 - INSERT_TAB_SIZE / 2,
      top: table.bottom + INSERT_TAB_OVERHANG - INSERT_TAB_SIZE,
      width: INSERT_TAB_SIZE,
      height: INSERT_TAB_SIZE,
    },
  })
  return affordances
}

export function endCellsFor(
  table: HTMLTableElement,
  axis: 'row' | 'column',
  index: number,
): [HTMLTableCellElement, HTMLTableCellElement] | null {
  const rows = rowsOf(table)
  if (axis === 'row') {
    const cells = rows[index]?.cells
    if (!cells || cells.length === 0) return null
    return [cells[0], cells[cells.length - 1]]
  }
  const first = rows[0]?.cells[index]
  const last = rows[rows.length - 1]?.cells[index]
  if (!first || !last) return null
  return [first, last]
}
