





export interface CellContext {
  columnId: string | null
  columnLabel: string | null
  cellText: string
  rowText: string
}

export function hasTextSelection(): boolean {
  const selection = window.getSelection()
  return selection != null && !selection.isCollapsed && selection.toString().trim().length > 0
}

function readableText(element: Element): string {
  return (element.textContent ?? '').replace(/\s+/g, ' ').trim()
}

export function cellContextFrom(event: MouseEvent): CellContext {
  const target = event.target instanceof Element ? event.target : null
  const cell = target?.closest('td') ?? null
  const row = cell?.closest('tr') ?? null
  const cells = row ? Array.from(row.querySelectorAll('td')) : []
  return {
    columnId: cell?.dataset.columnId ?? null,
    columnLabel: cell?.dataset.columnLabel ?? null,
    cellText: cell ? readableText(cell) : '',
    rowText: cells.map(readableText).join('\t'),
  }
}
