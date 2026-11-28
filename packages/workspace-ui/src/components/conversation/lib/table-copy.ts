/**
 * A rendered reply table as text. The table renderer receives only its
 * children, not the markdown source, so the copy is read back from the cells.
 */

/** The cell text of each row, header row first. */
export function tableRows(table: HTMLTableElement): string[][] {
  return [...table.rows].map((row) => [...row.cells].map((cell) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim()))
}

export function rowsToMarkdown(rows: string[][]): string {
  const [header = [], ...body] = rows
  const width = Math.max(header.length, ...body.map((row) => row.length))
  const line = (row: string[]) =>
    `| ${Array.from({ length: width }, (_, index) => (row[index] ?? '').replace(/\|/g, '\\|')).join(' | ')} |`
  return [line(header), `| ${Array.from({ length: width }, () => '---').join(' | ')} |`, ...body.map(line)].join('\n')
}

export function rowsToCsv(rows: string[][]): string {
  const field = (value: string) => (/[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value)
  return rows.map((row) => row.map(field).join(',')).join('\n')
}

// Count graphemes rather than code points so accents and joined emoji stay together.
const wideGrapheme = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3|[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe19\ufe30-\ufe6f\uff01-\uff60\uffe0-\uffe6\u{20000}-\u{3fffd}]/u
const invisibleGrapheme = /^[\p{M}\p{Cf}\p{Cc}]+$/u
let graphemes: Intl.Segmenter | undefined

function monospaceWidth(text: string): number {
  graphemes ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  let width = 0
  for (const { segment } of graphemes.segment(text)) {
    if (wideGrapheme.test(segment)) width += 2
    else if (!invisibleGrapheme.test(segment)) width += 1
  }
  return width
}

export function rowsToChatText(rows: string[][], alignments: string[]): string {
  if (rows.length === 0) return ''
  const widths: number[] = []
  const measuredRows = rows.map((row) => row.map((text, column) => {
    const width = monospaceWidth(text)
    widths[column] = Math.max(widths[column] ?? 1, width)
    return { text, width }
  }))
  const lines = measuredRows.map((row) => widths.map((width, column) => {
    const cell = row[column]
    const gap = width - (cell?.width ?? 0)
    const alignment = alignments[column]
    const left = alignment === 'right' ? gap : alignment === 'center' ? Math.floor(gap / 2) : 0
    return ' '.repeat(left) + (cell?.text ?? '') + ' '.repeat(gap - left)
  }).join('  ').trimEnd())
  lines.splice(1, 0, widths.map((width) => '-'.repeat(width)).join('  '))
  return lines.join('\n')
}
