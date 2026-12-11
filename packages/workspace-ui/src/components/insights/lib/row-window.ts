export interface RowWindow {
  start: number
  end: number
}

const OVERSCAN_ROWS = 12

export function rowWindow(
  scrollTop: number,
  viewportHeight: number,
  listTop: number,
  rowHeight: number,
  count: number,
): RowWindow {
  const first = Math.floor((scrollTop - listTop) / rowHeight) - OVERSCAN_ROWS
  const last = Math.ceil((scrollTop + viewportHeight - listTop) / rowHeight) + OVERSCAN_ROWS
  const start = Math.max(0, Math.min(first, count))
  return { start, end: Math.max(start, Math.min(last, count)) }
}
