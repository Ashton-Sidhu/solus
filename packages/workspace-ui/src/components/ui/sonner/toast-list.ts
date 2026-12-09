export const LIST_ROWS = 5

export function listRows<Row>(rows: Row[]) {
  if (rows.length <= LIST_ROWS) return { rows, hidden: 0 }
  return { rows: rows.slice(0, LIST_ROWS - 1), hidden: rows.length - (LIST_ROWS - 1) }
}
