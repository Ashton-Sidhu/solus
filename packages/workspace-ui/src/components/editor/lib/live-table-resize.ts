import type { Editor } from '@tiptap/core'
import { columnResizingPluginKey, TableMap } from '@tiptap/pm/tables'
import { DRAG_SETTLE_MS } from './table-drag'
import { columnSnapCandidates, snappedClientX } from './table-resize-snap'


function grabbedColumnIndex(cell: HTMLTableCellElement, clientX: number): number {
  const rect = cell.getBoundingClientRect()
  const grabbedRight = Math.abs(rect.right - clientX) <= Math.abs(clientX - rect.left)
  return grabbedRight ? cell.cellIndex : cell.cellIndex - 1
}

export function naturalColumnWidth(
  table: HTMLTableElement,
  columnIndex: number,
): number | null {
  const cells = Array.from(table.rows)
    .map((row) => row.cells[columnIndex])
    .filter((cell): cell is HTMLTableCellElement => !!cell)
  if (cells.length === 0) return null

  const previous = cells.map((cell) => cell.style.whiteSpace)
  for (const cell of cells) cell.style.whiteSpace = 'nowrap'
  const width = Math.max(...cells.map((cell) => cell.scrollWidth))
  cells.forEach((cell, i) => {
    if (previous[i]) cell.style.whiteSpace = previous[i]
    else cell.style.removeProperty('white-space')
  })
  return width
}

function reserveBlockHeight(table: HTMLTableElement): () => void {
  const wrapper = table.closest('.tableWrapper')
  const block = wrapper instanceof HTMLElement ? wrapper : table
  const start = block.getBoundingClientRect().height
  block.style.minHeight = `${start}px`

  return () => {
    block.style.removeProperty('min-height')
    const natural = block.getBoundingClientRect().height
    const settles =
      Math.abs(natural - start) >= 1 &&
      !block.ownerDocument.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (!settles) {
      block.style.removeProperty('transition')
      return
    }
    block.style.minHeight = `${start}px`
    void block.offsetHeight
    block.style.transition = `min-height ${DRAG_SETTLE_MS}ms var(--ease-premium)`
    block.style.minHeight = `${natural}px`
    setTimeout(() => {
      block.style.removeProperty('min-height')
      block.style.removeProperty('transition')
    }, DRAG_SETTLE_MS)
  }
}

function setColumnWidth(editor: Editor, cellPos: number, width: number): void {
  const view = editor.view
  const $cell = view.state.doc.resolve(cellPos)
  const table = $cell.node(-1)
  const cellNode = $cell.nodeAfter
  if (!cellNode) return
  const map = TableMap.get(table)
  const start = $cell.start(-1)
  const col = map.colCount($cell.pos - start) + cellNode.attrs.colspan - 1
  const tr = view.state.tr

  for (let row = 0; row < map.height; row++) {
    const mapIndex = row * map.width + col
    if (row && map.map[mapIndex] === map.map[mapIndex - map.width]) continue
    const pos = map.map[mapIndex]
    const node = table.nodeAt(pos)
    if (!node) continue
    const index = node.attrs.colspan === 1 ? 0 : col - map.colCount(pos)
    if (node.attrs.colwidth?.[index] === width) continue
    const colwidth: number[] = node.attrs.colwidth
      ? [...node.attrs.colwidth]
      : Array.from({ length: node.attrs.colspan }, () => 0)
    colwidth[index] = width
    tr.setNodeMarkup(start + pos, null, { ...node.attrs, colwidth })
  }
  if (tr.docChanged) view.dispatch(tr)
}

export function installLiveTableResize(editor: Editor): () => void {
  const editorElement = editor.view.dom
  const ownerWindow = editorElement.ownerDocument.defaultView ?? window
  let candidates: number[] = []
  let releaseBlockHeight: (() => void) | null = null

  const begin = (event: MouseEvent) => {
    const target = event.target instanceof Element ? event.target : null
    const cell = target?.closest('td, th')
    const table = cell?.closest('table')
    if (!(cell instanceof HTMLTableCellElement) || !(table instanceof HTMLTableElement)) return

    queueMicrotask(() => {
      if (!columnResizingPluginKey.getState(editor.state)?.dragging) return
      releaseBlockHeight?.()
      releaseBlockHeight = reserveBlockHeight(table)
      const columnIndex = grabbedColumnIndex(cell, event.clientX)
      const columnCount = table.rows[0]?.cells.length ?? 0
      candidates = columnSnapCandidates(
        table.getBoundingClientRect().width,
        columnCount,
        columnIndex >= 0 ? naturalColumnWidth(table, columnIndex) : null,
      )
    })
  }

  const snap = (event: MouseEvent) => {
    const dragging = columnResizingPluginKey.getState(editor.state)?.dragging
    if (!dragging || candidates.length === 0) return
    const x = snappedClientX(dragging, event.clientX, candidates)
    if (x === event.clientX) return
    Object.defineProperty(event, 'clientX', { value: x, configurable: true })
  }

  const endDrag = () => {
    candidates = []
    releaseBlockHeight?.()
    releaseBlockHeight = null
  }

  const fitToContent = (event: MouseEvent) => {
    const activeHandle = columnResizingPluginKey.getState(editor.state)?.activeHandle ?? -1
    if (activeHandle === -1) return
    const target = event.target instanceof Element ? event.target : null
    const cell = target?.closest('td, th')
    const table = cell?.closest('table')
    if (!(cell instanceof HTMLTableCellElement) || !(table instanceof HTMLTableElement)) return
    const columnIndex = grabbedColumnIndex(cell, event.clientX)
    if (columnIndex < 0) return
    const width = naturalColumnWidth(table, columnIndex)
    if (width === null) return
    event.preventDefault()
    setColumnWidth(editor, activeHandle, Math.round(width))
  }

  editorElement.addEventListener('mousedown', begin)
  editorElement.addEventListener('dblclick', fitToContent)
  ownerWindow.addEventListener('mousemove', snap, true)
  ownerWindow.addEventListener('mouseup', endDrag)
  ownerWindow.addEventListener('blur', endDrag)

  return () => {
    editorElement.removeEventListener('mousedown', begin)
    editorElement.removeEventListener('dblclick', fitToContent)
    ownerWindow.removeEventListener('mousemove', snap, true)
    ownerWindow.removeEventListener('mouseup', endDrag)
    ownerWindow.removeEventListener('blur', endDrag)
    endDrag()
  }
}
