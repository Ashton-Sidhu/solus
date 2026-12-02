/** The rows a list toast shows; past this many, the last row counts the rest. */
export const LIST_ROWS = 5

/** The rows of a list toast's text, and how many lines it leaves out. */
export function listRows(text: string): { rows: string[]; hidden: number } {
  const lines = text.split('\n')
  if (lines.length <= LIST_ROWS) return { rows: lines, hidden: 0 }
  return { rows: lines.slice(0, LIST_ROWS - 1), hidden: lines.length - (LIST_ROWS - 1) }
}
