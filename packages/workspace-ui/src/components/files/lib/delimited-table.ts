export interface CellPosition {
  row: number;
  column: number;
}

export interface CellRange {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

const COMMA_FILE_DELIMITERS = [",", ";", "\t"] as const;

/** Spreadsheets in many locales save `.csv` with semicolons, so the first record decides. */
export function tableDelimiter(path: string, contents: string): string {
  if (/\.tsv$/i.test(path)) return "\t";
  let delimiter = ",";
  let columns = 1;
  for (const candidate of COMMA_FILE_DELIMITERS) {
    const count = parseDelimitedRows(contents, candidate, 1)[0]?.length ?? 0;
    if (count > columns) [delimiter, columns] = [candidate, count];
  }
  return delimiter;
}

export function parseDelimitedRows(contents: string, delimiter: string, limit = Infinity): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let index = contents.charCodeAt(0) === 0xfeff ? 1 : 0;
  if (index >= contents.length) return rows;
  const cellEnd = new RegExp(`[${delimiter}\\r\\n]`, "g");
  while (rows.length < limit) {
    let cell = "";
    if (contents[index] === '"') {
      let start = index + 1;
      let quote = contents.indexOf('"', start);
      while (quote !== -1 && contents[quote + 1] === '"') {
        cell += contents.slice(start, quote + 1);
        start = quote + 2;
        quote = contents.indexOf('"', start);
      }
      cell += contents.slice(start, quote === -1 ? undefined : quote);
      index = quote === -1 ? contents.length : quote + 1;
    }
    cellEnd.lastIndex = index;
    const end = cellEnd.exec(contents)?.index ?? contents.length;
    row.push(cell + contents.slice(index, end));
    index = end + 1;
    if (contents[end] === delimiter) continue;
    rows.push(row);
    row = [];
    if (contents[end] === "\r" && contents[index] === "\n") index += 1;
    if (index >= contents.length) break;
  }
  return rows;
}

export function cellRange(from: CellPosition, to: CellPosition): CellRange {
  return {
    top: Math.min(from.row, to.row),
    bottom: Math.max(from.row, to.row),
    left: Math.min(from.column, to.column),
    right: Math.max(from.column, to.column),
  };
}

export function cellCount(range: CellRange): number {
  return (range.bottom - range.top + 1) * (range.right - range.left + 1);
}

/** One signed number with an optional currency or percent sign, a time, or a fraction: "-5", "-1:30", "-1 1/2". */
const SIGNED_NUMBER = /^[-+]\p{Zs}?\p{Sc}?\p{Zs}?[.,٫]?\d+(?:[.,:'’٬٫\p{Zs}]\d+)*(?:\p{Zs}\d+\/\d+|[.,])?(?:e[-+]?\d+)?\p{Zs}?[%\p{Sc}]?\p{Zs}*$/iu;
const FORMULA_START = /^\s*[=+\-@＝＋－＠]/;

function spreadsheetField(value: string): string {
  const text = value.replace(/\r\n?/g, "\n");
  // The file chooses this text, and a paste must not run it.
  const literal = FORMULA_START.test(text) && !SIGNED_NUMBER.test(text) ? `'${text}` : text;
  return /["\t\n]/.test(literal) ? `"${literal.replace(/"/g, '""')}"` : literal;
}

/** One cell copies as its own text. A block copies as tab-separated text that a spreadsheet keeps as cells. */
export function copiedCells(rows: readonly string[][], range: CellRange): string {
  if (cellCount(range) === 1) return rows[range.top]?.[range.left] ?? "";
  const lines: string[] = [];
  for (let row = range.top; row <= range.bottom; row += 1) {
    const fields: string[] = [];
    for (let column = range.left; column <= range.right; column += 1) {
      fields.push(spreadsheetField(rows[row]?.[column] ?? ""));
    }
    lines.push(fields.join("\t"));
  }
  return lines.join("\r\n");
}

export function columnName(column: number): string {
  let name = "";
  for (let rest = column + 1; rest > 0; rest = Math.floor((rest - 1) / 26)) {
    name = String.fromCharCode(65 + ((rest - 1) % 26)) + name;
  }
  return name;
}

export function rangeName(range: CellRange, rowNumbers?: readonly number[]): string {
  const start = `${columnName(range.left)}${rowNumbers?.[range.top] ?? range.top + 1}`;
  return cellCount(range) === 1 ? start : `${start}:${columnName(range.right)}${rowNumbers?.[range.bottom] ?? range.bottom + 1}`;
}

const MEASURED_ROWS = 200;
const CHARACTER_WIDTH = 7;
const CELL_PADDING = 20;
const MIN_COLUMN_WIDTH = 88;
export const MAX_COLUMN_WIDTH = 320;

/** The left edge of each column, then the right edge of the last one. */
export function columnEdges(rows: readonly string[][], columns: number): number[] {
  const characters = Array.from({ length: columns }, () => 0);
  for (const row of rows.slice(0, MEASURED_ROWS)) {
    row.forEach((value, column) => { characters[column] = Math.max(characters[column], value.length); });
  }
  const edges = [0];
  for (const [column, count] of characters.entries()) {
    const width = Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, count * CHARACTER_WIDTH + CELL_PADDING));
    edges.push(edges[column] + width);
  }
  return edges;
}

export function columnAt(edges: readonly number[], x: number): number {
  let low = 0;
  let high = edges.length - 2;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (edges[middle] <= x) low = middle;
    else high = middle - 1;
  }
  return Math.max(0, low);
}
