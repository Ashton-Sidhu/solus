const CUT_LINE_NOTE = / …\[[\d,]+ more characters\]$/


export function cutLineNoteStart(line: string): number | null {
  if (!line.endsWith('more characters]')) return null
  const note = CUT_LINE_NOTE.exec(line)
  return note === null ? null : note.index + 1
}

