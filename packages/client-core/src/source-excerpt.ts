export interface SourceRange {
  startLine: number
  endLine: number
}

export function appendSourceQuote(draft: string, path: string, contents: string, range: SourceRange): string {
  const { startLine, endLine } = range
  const lines = contents.split(/\r\n?|\n/)
  if (!path || startLine < 1 || endLine < startLine || endLine > lines.length) return draft
  const excerpt = lines.slice(startLine - 1, endLine).join('\n')
  const location = startLine === endLine ? `L${startLine}` : `L${startLine}-L${endLine}`
  let fence = '```'
  for (const run of excerpt.matchAll(/`{3,}/g)) {
    if (run[0].length >= fence.length) fence = run[0] + '`'
  }
  const separator = draft && !draft.endsWith('\n') ? '\n' : ''
  return `${draft}${separator}${path}#${location}\n${fence}\n${excerpt}\n${fence}\n`
}
