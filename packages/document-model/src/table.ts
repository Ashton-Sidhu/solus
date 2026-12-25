import type { JSONContent, MarkdownRendererHelpers } from '@tiptap/core'
import { Table } from '@tiptap/extension-table'

type CellAlign = 'left' | 'center' | 'right'

interface RenderedCell {
  text: string
  isHeader: boolean
  align: CellAlign | null
}

function cellAlign(attrs: JSONContent['attrs']): CellAlign | null {
  const align = attrs?.align
  return align === 'left' || align === 'center' || align === 'right' ? align : null
}

// The parser reads a pipe after an even number of backslashes as a column break, in code spans too.
function escapePipes(text: string): string {
  return text.replace(/(\\*)\|/g, (match, slashes: string) => (slashes.length % 2 ? match : `${slashes}\\|`))
}

function renderCell(cell: JSONContent, h: MarkdownRendererHelpers): RenderedCell {
  const content = cell.content ?? []
  const raw = content.length > 1
    ? content.map((child) => h.renderChildren(child)).join('\n')
    : h.renderChildren(content)
  const text = escapePipes(raw.replace(/[ \t]*\r?\n[ \t]*/g, '<br>').replace(/\s+/g, ' ').trim())
  return { text, isHeader: cell.type === 'tableHeader', align: cellAlign(cell.attrs) }
}

function delimiter(width: number, align: CellAlign | null): string {
  if (align === 'left') return `:${'-'.repeat(width - 1)}`
  if (align === 'right') return `${'-'.repeat(width - 1)}:`
  if (align === 'center') return `:${'-'.repeat(width - 2)}:`
  return '-'.repeat(width)
}

export function renderDocumentTable(node: JSONContent, h: MarkdownRendererHelpers): string {
  const rows = (node.content ?? []).map((row) => (row.content ?? []).map((cell) => renderCell(cell, h)))
  const columnCount = Math.max(0, ...rows.map((row) => row.length))
  if (columnCount === 0) return ''

  const columns = Array.from({ length: columnCount }, (_, index) => index)
  const widths = columns.map((index) => Math.max(3, ...rows.map((row) => row[index]?.text.length ?? 0)))
  const aligns = columns.map((index) => rows.find((row) => row[index]?.align)?.[index]?.align ?? null)
  const line = (cells: string[]) => `| ${cells.join(' | ')} |`
  const textRow = (row: RenderedCell[]) => line(columns.map((index) => (row[index]?.text ?? '').padEnd(widths[index])))

  const hasHeader = rows[0].some((cell) => cell.isHeader)
  const header = hasHeader ? rows[0] : []
  const body = hasHeader ? rows.slice(1) : rows
  return [
    textRow(header),
    line(columns.map((index) => delimiter(widths[index], aligns[index]))),
    ...body.map(textRow),
  ].join('\n')
}

export const DocumentTable = Table.extend({
  renderMarkdown: renderDocumentTable,
})
