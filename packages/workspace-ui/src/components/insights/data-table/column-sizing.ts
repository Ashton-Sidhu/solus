import type { RowData, SvelteTable } from '@tanstack/svelte-table'
import type { InsightsTableFeatures } from './data-table-features'







type InsightsTable<TData extends RowData> = SvelteTable<InsightsTableFeatures, TData>

const FALLBACK_MIN_PX = 48

export function nudgeColumnSize<TData extends RowData>(
  table: InsightsTable<TData>,
  columnId: string,
  deltaPx: number,
): void {
  const column = table.getColumn(columnId)
  if (!column) return
  const minimum = column.columnDef.minSize ?? FALLBACK_MIN_PX
  const next = Math.max(minimum, column.getSize() + deltaPx)
  table.setColumnSizing((sizing) => ({ ...sizing, [columnId]: next }))
}

export function seedColumnSize<TData extends RowData>(
  table: InsightsTable<TData>,
  columnId: string,
  renderedWidthPx: number,
): void {
  if (!(renderedWidthPx > 0) || isColumnResized(table, columnId)) return
  const column = table.getColumn(columnId)
  if (!column) return
  const minimum = column.columnDef.minSize ?? FALLBACK_MIN_PX
  const seeded = Math.max(minimum, Math.round(renderedWidthPx))
  table.setColumnSizing((sizing) => ({ ...sizing, [columnId]: seeded }))
}

export function resetColumnSize<TData extends RowData>(
  table: InsightsTable<TData>,
  columnId: string,
): void {
  table.setColumnSizing((sizing) => {
    const next = { ...sizing }
    delete next[columnId]
    return next
  })
}

export function isColumnResized<TData extends RowData>(
  table: InsightsTable<TData>,
  columnId: string,
): boolean {
  return table.atoms.columnSizing.get()[columnId] !== undefined
}
